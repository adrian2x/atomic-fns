import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { assertPredicate } from "../predicate-state.mjs";

const sizes = Object.entries({ empty: 0, small: 8, medium: 128, large: 4096 });
const POOL_SIZE = 32;

function row(api, shape, fields = {}) {
	return {
		id: `shortcuts/${api}/${shape}`,
		api,
		shape,
		...fields,
		...(fields.options && { options: Object.freeze({ ...fields.options }) }),
	};
}

function codecRows(shape, length) {
	const rows = [row("fromHex", shape, { length })];
	for (const [encoding, options] of [
		["standard", undefined],
		["standard-unpadded", { alphabet: "base64", omitPadding: true }],
		["url", { alphabet: "base64url", omitPadding: false }],
		["url-unpadded", { alphabet: "base64url", omitPadding: true }],
	]) {
		const alphabet = options?.alphabet ?? "base64";
		rows.push(
			row("fromBase64", `${shape}-${encoding}`, {
				length,
				alphabet,
				padded: !options?.omitPadding,
				...(options && {
					options: { alphabet },
				}),
			}),
		);
		for (const byteOffset of [0, 7]) {
			rows.push(
				row("toBase64", `${shape}-${encoding}-offset-${byteOffset}`, {
					length,
					byteOffset,
					...(options && { options }),
				}),
			);
		}
	}
	for (const byteOffset of [0, 7]) {
		rows.push(
			row("toHex", `${shape}-offset-${byteOffset}`, { length, byteOffset }),
		);
	}
	return rows;
}

export const cases = [
	...sizes.flatMap(([shape, length]) => codecRows(shape, length)),
	row("fromHex", "mixed-case", { length: 8 }),
	row("toBase64", "complete", { length: 3, byteOffset: 0 }),
	row("isNil", "mixed"),
	row("isError", "dom-exception"),
	row("isError", "aggregate-error"),
	row("isError", "mixed-caught"),
];

function wordAt(seed, index) {
	let word = seed + Math.imul(index, 0x9e3779b9);
	word = Math.imul(word ^ (word >>> 16), 0x7feb352d);
	word = Math.imul(word ^ (word >>> 15), 0x846ca68b);
	return (word ^ (word >>> 16)) >>> 0;
}

function pooled({ seed, offset, count }, make) {
	const pool = new Array(POOL_SIZE);
	return Array.from({ length: count }, (_, i) => {
		const slot = (offset + i) % POOL_SIZE;
		if (!(slot in pool)) pool[slot] = make(wordAt(seed, slot));
		return pool[slot];
	});
}

function validationBatch(seed, count = 8) {
	return { seed, offset: 13, count };
}

function windowSize(bytesPerCall) {
	return Math.min(4096, Math.floor(2 ** 23 / bytesPerCall));
}

function byteView(length, byteOffset, word) {
	const storage = new Uint8Array(byteOffset + length + (byteOffset ? 5 : 0));
	for (let i = 0; i < storage.length; i++) storage[i] = wordAt(word, i) >>> 24;
	const view = new Uint8Array(storage.buffer, byteOffset, length);
	if (length >= 2) view.set([0xfb, 0xff], 0);
	return view;
}

function base64(bytes, alphabet, padded) {
	const text = Buffer.from(bytes).toString("base64");
	const encoded =
		alphabet === "base64url"
			? text.replaceAll("+", "-").replaceAll("/", "_")
			: text;
	return padded ? encoded : encoded.replace(/=+$/, "");
}

function codecCase(entry, operation) {
	const { api, length, byteOffset, options } = entry;
	const decode = api === "fromHex" || api === "fromBase64";
	const hex = api === "toHex" || api === "fromHex";
	const encode = hex
		? (bytes) => Buffer.from(bytes).toString("hex")
		: (bytes) =>
				base64(
					bytes,
					entry.alphabet ?? options?.alphabet ?? "base64",
					entry.padded ?? !options?.omitPadding,
				);
	return {
		maxBatchSize: windowSize(128 + length * 6),
		...(decode && { minBatchNs: 15_000_000 }),
		prepare(batch) {
			return pooled(batch, (word) => {
				const bytes = byteView(length, byteOffset ?? 0, word);
				if (entry.shape === "mixed-case")
					return encode(bytes).replace("fb", "Fb");
				return decode ? encode(bytes) : bytes;
			});
		},
		run: options ? (input) => operation(input, options) : operation,
		validate(seed) {
			const batch = validationBatch(seed);
			const originalOptions = structuredClone(options);
			for (const [i, input] of this.prepare(batch).entries()) {
				if (decode) {
					const expected = byteView(
						length,
						0,
						wordAt(seed, (batch.offset + i) % POOL_SIZE),
					);
					const result = this.run(input);
					assert.equal(Object.getPrototypeOf(result), Uint8Array.prototype);
					assert.deepEqual(result, expected);
				} else {
					const storage = new Uint8Array(input.buffer);
					const original = storage.slice();
					assert.equal(this.run(input), encode(input));
					assert.deepEqual(storage, original);
				}
				assert.deepEqual(options, originalOptions);
			}
		},
	};
}

function caught(raise) {
	try {
		raise();
	} catch (error) {
		return error;
	}
	assert.fail("Expected fixture to throw");
}

const errorSamples = [
	[() => caught(() => JSON.parse("{")), true],
	[() => caught(() => new Array(-1)), true],
	[() => caught(() => Object.keys(null)), true],
	[() => caught(() => AbortSignal.abort().throwIfAborted()), true],
	[
		(word) =>
			caught(() => AbortSignal.abort({ status: word }).throwIfAborted()),
		false,
	],
	[
		(word) =>
			caught(() => AbortSignal.abort(`request-${word}`).throwIfAborted()),
		false,
	],
];

const nilSamples = [
	[() => null, true],
	[() => undefined, true],
	[() => false, false],
	[() => 0, false],
	[() => -0, false],
	[() => NaN, false],
	[(word) => word, false],
	[() => "", false],
	[(word) => `request-${word}`, false],
	[() => 0n, false],
	[() => Symbol.for("request"), false],
	[() => ({}), false],
	[() => [], false],
	[(word) => () => word, false],
];

function predicateCase(operation, samples) {
	const variants = Math.max(8, samples.length);
	const sampleAt = (seed, slot) =>
		samples[(wordAt(seed, 0) + slot) % samples.length];
	return {
		prepare({ seed, offset, count }) {
			const pool = Array.from({ length: variants }, (_, slot) => {
				const [make] = sampleAt(seed, slot);
				return make(wordAt(seed, slot));
			});
			return Array.from(
				{ length: count },
				(_, i) => pool[(offset + i) % variants],
			);
		},
		run: operation,
		validate(seed) {
			const batch = validationBatch(seed, variants);
			for (const [i, input] of this.prepare(batch).entries()) {
				const sample = sampleAt(seed, (batch.offset + i) % variants);
				const message = `seed ${seed}, index ${i}`;
				assertPredicate(this, input, sample[1], message, undefined, 2);
			}
		},
	};
}

function errorCase({ shape }, isError) {
	if (shape === "mixed-caught") return predicateCase(isError, errorSamples);
	const make =
		shape === "dom-exception"
			? (word) => new DOMException(`Request ${word} aborted`, "AbortError")
			: (word) => new AggregateError([new Error(`Request ${word} failed`)]);
	return predicateCase(isError, [[make, true]]);
}

export function makeCase(entry, apiObject) {
	const operation = apiObject[entry.api];
	if (typeof operation !== "function")
		throw new TypeError(`Missing benchmark API ${entry.api}`);
	switch (entry.api) {
		case "isNil":
			return predicateCase(operation, nilSamples);
		case "isError":
			return errorCase(entry, operation);
		case "fromHex":
		case "toHex":
		case "fromBase64":
		case "toBase64":
			return codecCase(entry, operation);
		default:
			throw new RangeError(`Unknown shortcut benchmark API ${entry.api}`);
	}
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find((candidate) => candidate.id === caseId);
	if (!entry) throw new RangeError(`Unknown shortcut benchmark case ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
