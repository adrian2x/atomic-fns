import assert from "node:assert/strict";

const UINT32 = 2 ** 32;
const LAST_DRAW = 1 - 1 / UINT32;
const VARIANTS = 4;
const CAUGHT = Symbol("caught error");

export const cases = [];

function add(api, kind, length, { n, present, scenario } = {}) {
	const shape =
		scenario ?? `${kind}-${length}${n === undefined ? "" : `-n${n}`}`;
	for (const random of scenario ? ["scripted"] : ["seeded", "default"]) {
		cases.push({
			id: `sampling/${api}/${shape}-${random}`,
			api,
			kind,
			length,
			random,
			...(n === undefined ? {} : { n }),
			...(present === undefined ? {} : { present }),
			...(scenario === undefined ? {} : { scenario }),
		});
	}
}

function addCollection(kind, length, requests, present) {
	add("sample", kind, length, { present });
	add("shuffle", kind, length, { present });
	for (const n of requests) add("sampleSize", kind, length, { n, present });
}

for (const length of [10, 100, 1_000, 100_000]) {
	addCollection("array", length, new Set([1, 5, length / 2, length]));
}

addCollection("array", 0, [0, 1]);
addCollection("array", 1, [1]);
addCollection("duplicates", 3, [0, 2, 5]);
addCollection("typed-array", 128, [5, 128]);
addCollection("record", 8, [2, 8]);
addCollection("null-record", 128, [5, 128]);
addCollection("map", 128, [5, 128]);
addCollection("set", 8, [2, 8]);
addCollection("null", 0, [1]);
addCollection("undefined", 0, [1]);
addCollection("string", 8, [2, 8]);
addCollection("stream", 128, [5, 128]);
for (const length of [1_000, 100_000]) {
	for (const n of [1, length / 100, length / 10, length / 2, length]) {
		add("sampleSize", "stream", length, { n });
	}
}
add("sample", "stream", 100_000);
addCollection("sparse", 128, [2, 128], 32);
addCollection("sparse", 100_000, [5, 8], 8);

add("sampleSize", "array", 6, { n: 5, scenario: "partial-getters" });
add("sampleSize", "array", 4, { n: 2, scenario: "partial-deleted-index" });
add("sampleSize", "duplicates", 3, { n: 0, scenario: "zero-reads" });

const optionErrors = {
	"option-null": { error: TypeError, option: null },
	"option-noncallable": { error: TypeError, option: 1 },
	"draw-nonnumber": { error: TypeError, draw: "0.5" },
	"draw-below-zero": { error: RangeError, draw: -0.5 },
	"draw-at-one": { error: RangeError, draw: 1 },
	"draw-nan": { error: RangeError, draw: Number.NaN },
	"draw-exhaustion": { error: RangeError },
	"size-nonnumber": { error: TypeError },
	"size-negative": { error: RangeError },
	"size-fractional": { error: RangeError },
	"size-unsafe": { error: RangeError },
};

for (const api of ["sample", "sampleSize", "shuffle"]) {
	const n = api === "sampleSize" ? 2 : undefined;
	add(api, "array", 3, { n, scenario: "option-undefined" });
	for (const scenario of Object.keys(optionErrors)) {
		if (!scenario.startsWith("size-")) add(api, "array", 3, { n, scenario });
	}
	add(api, "array", 3, { n, scenario: "draw-last-attempt" });
}

for (const [scenario, n] of [
	["size-nonnumber", "2"],
	["size-negative", -1],
	["size-fractional", 1.5],
	["size-unsafe", Number.MAX_SAFE_INTEGER + 1],
]) {
	add("sampleSize", "array", 3, { n, scenario });
}

function mix(word) {
	word = Math.imul(word ^ (word >>> 16), 0x7feb352d);
	word = Math.imul(word ^ (word >>> 15), 0x846ca68b);
	return (word ^ (word >>> 16)) >>> 0;
}

function words(seed) {
	let state = seed;
	return () => {
		state = (state + 0x9e3779b9) >>> 0;
		return mix(state);
	};
}

function population({ kind, length, present = length }, base) {
	return Array.from({ length: present }, (_, i) => {
		if (kind === "string")
			return String.fromCodePoint(
				i % 2 === 0 ? 65 + i : 0x1f300 + (base % 64) + i,
			);
		if (kind === "duplicates") return base + Math.max(0, i - 1);
		if (kind === "sparse" && i === 0) return undefined;
		return base + i;
	});
}

function sparsePosition({ length, present }, i) {
	return Math.floor(((i + 1) * length) / (present + 1));
}

function collectionOf(entry, base) {
	const values = population(entry, base);
	switch (entry.kind) {
		case "array":
		case "duplicates":
			return values;
		case "typed-array":
			return Int32Array.from(values);
		case "record":
		case "null-record": {
			const record = entry.kind === "record" ? {} : Object.create(null);
			for (let i = 0; i < values.length; i++) record[`key-${i}`] = values[i];
			return record;
		}
		case "map":
			return new Map(values.map((value, i) => [`key-${i}`, value]));
		case "set":
			return new Set(values);
		case "null":
			return null;
		case "undefined":
			return undefined;
		case "string":
			return values.join("");
		case "sparse": {
			const sparse = new Array(entry.length);
			for (let i = 0; i < values.length; i++)
				sparse[sparsePosition(entry, i)] = values[i];
			return sparse;
		}
		default:
			throw new RangeError(`Unknown sampling fixture: ${entry.kind}`);
	}
}

function* stream(length, input) {
	const { base } = input;
	for (let i = 0; i < length; i++) yield base + i;
	input.complete = true;
}

function scriptedOptions(entry, input) {
	const { scenario } = entry;
	const { collection } = input;
	const errorCase = optionErrors[scenario];
	if (scenario === "option-undefined") return { random: undefined };
	if (errorCase && Object.hasOwn(errorCase, "option"))
		return { random: errorCase.option };
	if (errorCase && Object.hasOwn(errorCase, "draw"))
		return { random: () => errorCase.draw };
	if (scenario === "draw-exhaustion" || scenario === "draw-last-attempt") {
		const rejected = scenario === "draw-exhaustion" ? 64 : 63;
		return { random: () => (input.draws++ < rejected ? LAST_DRAW : 0) };
	}
	if (scenario === "partial-getters" || scenario === "zero-reads") {
		for (let i = 0; i < collection.length; i++) {
			const value = collection[i];
			Object.defineProperty(collection, i, {
				get() {
					input.reads.push([i, input.draws]);
					return value;
				},
			});
		}
	}
	if (scenario === "partial-deleted-index") {
		Object.defineProperty(collection, 0, {
			get() {
				input.reads.push(0);
				delete collection[1];
				return input.base;
			},
		});
	}
	return {
		random() {
			input.draws++;
			return 0;
		},
	};
}

function operationRun(entry, operation) {
	if (entry.api === "sampleSize") {
		const { n } = entry;
		if (entry.random === "default")
			return (input) => operation(input.collection, n);
		return (input) => operation(input.collection, n, input.options);
	}
	if (entry.random === "default") return (input) => operation(input.collection);
	return (input) => operation(input.collection, input.options);
}

function catching(run, ExpectedError) {
	return (input) => {
		try {
			return run(input);
		} catch (error) {
			if (Object.getPrototypeOf(error ?? {}) !== ExpectedError.prototype)
				throw error;
			return { [CAUGHT]: error };
		}
	};
}

function outputLength(entry, length) {
	if (entry.api === "sample") return Math.min(length, 1);
	if (entry.api === "shuffle") return length;
	return Math.min(length, entry.n);
}

function assertDraw(entry, collection, values, output) {
	const size = outputLength(entry, values.length);
	if (entry.api === "sample") {
		if (size === 0) assert.equal(output, undefined);
		else assert.ok(values.includes(output), "Sample is outside the population");
		return;
	}
	assert.ok(Array.isArray(output));
	assert.notEqual(output, collection, "Expected a new array");
	assert.equal(output.length, size);
	const available = new Map();
	for (const value of values)
		available.set(value, (available.get(value) ?? 0) + 1);
	for (let i = 0; i < output.length; i++) {
		assert.ok(Object.hasOwn(output, i), "Output contains a hole");
		const value = output[i];
		const remaining = available.get(value) ?? 0;
		assert.ok(remaining > 0, "Output exceeds a value's population count");
		available.set(value, remaining - 1);
	}
}

function collectionState(collection) {
	if (collection == null) return collection;
	const descriptors = Object.getOwnPropertyDescriptors(collection);
	if (collection instanceof Map || collection instanceof Set)
		return { descriptors, entries: [...collection] };
	return descriptors;
}

function runCheckingSource(entry, run, input) {
	let draws = 0;
	if (entry.random === "seeded") {
		const { random } = input.options;
		input.options.random = () => {
			draws++;
			return random();
		};
		const output = run(input);
		if ((entry.present ?? entry.length) > 1 && entry.n !== 0)
			assert.ok(draws > 0, "Seeded source was ignored");
		return output;
	}
	if (entry.scenario === "option-undefined") {
		const { random } = Math;
		try {
			Math.random = () => {
				draws++;
				return 0;
			};
			const output = run(input);
			assert.ok(draws > 0, "Default source was ignored");
			return output;
		} finally {
			Math.random = random;
		}
	}
	return run(input);
}

function assertPositions(entry, run, seed) {
	const collection = Array.from({ length: entry.length }, (_, i) => i);
	const before = collectionState(collection);
	const positions = outputLength(entry, entry.length);
	const counts = Array.from({ length: positions }, () => Array(10).fill(0));
	const next = words(seed);
	const random = () => next() / UINT32;
	const original = Math.random;
	try {
		if (entry.random === "default") Math.random = random;
		for (let i = 0; i < 384; i++) {
			const output = run({ collection, options: { random } });
			const values = entry.api === "sample" ? [output] : output;
			assert.equal(values.length, positions);
			for (let j = 0; j < positions; j++) {
				const value = values[j];
				assert.ok(
					Number.isInteger(value) && value >= 0 && value < entry.length,
				);
				counts[j][value % 10]++;
			}
		}
	} finally {
		Math.random = original;
	}
	assert.ok(Object.isExtensible(collection));
	assert.deepEqual(collectionState(collection), before);
	for (const bins of counts) {
		assert.ok(
			bins.every((count) => count > 0 && count <= 104),
			`Counts are inconsistent with uniform sampling: ${bins}`,
		);
	}
}

export function makeCase(entry, apiObject) {
	if (!entry) throw new RangeError("Unknown sampling case");
	const operation = apiObject[entry.api];
	if (typeof operation !== "function")
		throw new TypeError(`Missing ${entry.api}`);

	const error = optionErrors[entry.scenario]?.error;
	const run = operationRun(entry, operation);
	const retained = error
		? 0
		: outputLength(entry, entry.present ?? entry.length);
	let cachedSeed;
	let variants = [];
	return {
		// Cap retained results separately from the four reusable read-only fixtures.
		maxBatchSize: Math.min(4096, Math.floor(2 ** 19 / Math.max(16, retained))),
		prepare({ seed, offset, count }) {
			if (cachedSeed !== seed) {
				cachedSeed = seed;
				variants = [];
			}
			return Array.from({ length: count }, (_, i) => {
				const index = offset + i;
				const variant = index % VARIANTS;
				const base = mix((seed + variant) >>> 0) % 500_000;
				const rngSeed = mix((seed ^ index) >>> 0);
				const input = { base, rngSeed };
				if (entry.kind === "stream")
					input.collection = stream(entry.length, input);
				else if (entry.random === "scripted")
					input.collection = collectionOf(entry, base);
				else input.collection = variants[variant] ??= collectionOf(entry, base);
				if (entry.random === "seeded") {
					const next = words(rngSeed);
					input.options = { random: () => next() / UINT32 };
				} else if (entry.random === "scripted") {
					input.draws = 0;
					input.reads = [];
					input.options = scriptedOptions(entry, input);
				}
				return input;
			});
		},
		run: error ? catching(run, error) : run,
		validate(seed) {
			const batch = { seed, offset: 7, count: 3 };
			const inputs = this.prepare(batch);
			const replay = entry.random === "seeded" ? this.prepare(batch) : [];
			for (const [i, input] of inputs.entries()) {
				const { collection, base } = input;
				const prototype =
					collection == null ? null : Object.getPrototypeOf(collection);
				const before = collectionState(collection);
				const values = population(entry, base);
				const output = runCheckingSource(entry, this.run, input);
				if (error) {
					assert.equal(
						Object.getPrototypeOf(output?.[CAUGHT] ?? {}),
						error.prototype,
						`Expected ${error.name}`,
					);
					if (entry.scenario === "draw-exhaustion")
						assert.equal(input.draws, 64);
				} else if (entry.scenario === "partial-getters") {
					assertDraw(entry, collection, values, output);
					assert.deepEqual(output, values.slice(0, 5));
					assert.deepEqual(input.reads, [
						[0, 5],
						[1, 5],
						[2, 5],
						[3, 5],
						[4, 5],
					]);
				} else if (entry.scenario === "partial-deleted-index") {
					const remaining = [values[0], ...values.slice(2)];
					assertDraw(entry, collection, remaining, output);
					assert.deepEqual(output, remaining.slice(0, 2));
					assert.deepEqual(input.reads, [0, 0]);
					delete before[1];
				} else {
					assertDraw(entry, collection, values, output);
					if (entry.scenario === "zero-reads")
						assert.deepEqual(input.reads, []);
					if (entry.scenario === "draw-last-attempt") {
						assert.deepEqual(
							output,
							entry.api === "sample" ? values[0] : values.slice(0, retained),
						);
						assert.equal(input.draws, entry.api === "sample" ? 64 : 65);
					}
				}
				if (entry.kind === "stream")
					assert.ok(input.complete, "Stream was not exhausted");
				if (collection != null)
					assert.equal(Object.getPrototypeOf(collection), prototype);
				assert.deepEqual(
					collectionState(collection),
					before,
					"Collection changed",
				);
				if (replay[i]) {
					const repeated = replay[i];
					const expected = Array.isArray(output) ? output.slice() : output;
					assert.deepEqual(
						runCheckingSource(entry, this.run, repeated),
						expected,
						"Seeded result changed when replayed",
					);
					if (entry.kind === "stream")
						assert.ok(repeated.complete, "Replayed stream was not exhausted");
					if (collection != null)
						assert.equal(Object.getPrototypeOf(repeated.collection), prototype);
					assert.deepEqual(
						collectionState(repeated.collection),
						before,
						"Collection changed on replay",
					);
				}
			}
			if (entry.kind === "array" && [10, 100].includes(entry.length))
				assertPositions(entry, this.run, seed);
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	return makeCase(
		cases.find((entry) => entry.id === caseId),
		await import(implementationUrl),
	);
}
