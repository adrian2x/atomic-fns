import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { isPromise } from "node:util/types";

function digestRow(algorithm, kind, length) {
	const shape = `${algorithm.toLowerCase()}-${kind}-${length}`;
	return {
		id: `legacy/digest/${shape}`,
		api: "digest",
		shape,
		algorithm,
		kind,
		length,
	};
}

export const cases = [
	...[8, 128, 4096].flatMap((length) =>
		["offset-bytes", "data-view", "array-buffer"].map((kind) =>
			digestRow("SHA-256", kind, length),
		),
	),
	...["SHA-1", "SHA-384", "SHA-512"].map((algorithm) =>
		digestRow(algorithm, "data-view", 128),
	),
	...["SHA-1", "SHA-256", "SHA-384", "SHA-512"].flatMap((algorithm) =>
		[
			"ascii",
			"utf8",
			"shared-array-buffer",
			"shared-offset-bytes",
			"shared-data-view",
			"uint16array",
		].map((kind) => digestRow(algorithm, kind, 128)),
	),
];

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find((candidate) => candidate.id === caseId);
	if (!entry) throw new RangeError(`Unknown legacy benchmark case ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}

function wordAt(seed, index) {
	let word = seed + Math.imul(index, 0x9e3779b9);
	word = Math.imul(word ^ (word >>> 16), 0x7feb352d);
	word = Math.imul(word ^ (word >>> 15), 0x846ca68b);
	return (word ^ (word >>> 16)) >>> 0;
}

function digestInput(kind, length, word) {
	if (kind === "ascii" || kind === "utf8") {
		// Each prefix occupies eight UTF-8 bytes.
		const prefix = kind === "ascii" ? "invoice-" : "café界";
		return (prefix + word.toString(16).padStart(8, "0")).repeat(length / 16);
	}
	const whole = kind === "array-buffer" || kind === "shared-array-buffer";
	const offset = whole ? 0 : kind === "uint16array" ? 6 : 7;
	const backingLength = whole ? length : offset + length + 11;
	const buffer = kind.startsWith("shared-")
		? new SharedArrayBuffer(backingLength)
		: new ArrayBuffer(backingLength);
	const backing = new Uint8Array(buffer);
	for (let i = 0; i < backing.length; i++) backing[i] = wordAt(word, i) >>> 24;
	if (whole) return buffer;
	if (kind === "data-view" || kind === "shared-data-view")
		return new DataView(buffer, offset, length);
	if (kind === "uint16array")
		return new Uint16Array(buffer, offset, length / 2);
	return new Uint8Array(buffer, offset, length);
}

export function makeCase({ api, algorithm, kind, length }, { digest }) {
	if (api !== "digest")
		throw new RangeError(`Unknown legacy benchmark API ${api}`);
	assert.equal(typeof digest, "function", "Missing digest export");
	// Allow for view padding and the pending digest in each window.
	const bytesPerCall = length + 18 + 512;
	return {
		async: true,
		maxBatchSize: Math.min(4096, Math.floor(2 ** 22 / bytesPerCall)),
		prepare({ seed, offset, count }) {
			return Array.from({ length: count }, (_, i) =>
				digestInput(kind, length, wordAt(seed, offset + i)),
			);
		},
		run: (data) => digest(algorithm, data),
		async validate(seed) {
			const check = async (data, expectedInput) => {
				const expected = createHash(algorithm)
					.update(expectedInput)
					.digest("hex");
				const pending = this.run(data);
				assert.ok(isPromise(pending), "digest must return a Promise");
				assert.equal(await pending, expected);
			};
			for (const data of this.prepare({ seed, offset: 15, count: 3 })) {
				if (typeof data === "string") {
					await check(data, data);
					continue;
				}
				const backing = new Uint8Array(data.buffer ?? data);
				const offset = data.byteOffset ?? 0;
				for (let pass = 0; pass < 2; pass++) {
					if (pass === 1) backing[offset] ^= 0xff;
					const original = backing.slice();
					await check(data, original.subarray(offset, offset + length));
					assert.deepEqual(backing, original);
				}
			}
		},
	};
}
