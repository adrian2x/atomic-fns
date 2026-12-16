import assert from "node:assert/strict";

const UINT32 = 2 ** 32;
const VARIANTS = 4;

function sampleCase(api, kind, length, n) {
	const size = n === undefined ? "" : `-n${n}`;
	return {
		id: `sampling/${api}/${kind}-${length}${size}`,
		api,
		kind,
		length,
		n,
	};
}

export const cases = [
	sampleCase("sample", "array", 1_000),
	sampleCase("sample", "typed-array", 4_096),
	sampleCase("sampleSize", "array", 1_000, 5),
	sampleCase("sampleSize", "array", 1_000, 500),
	sampleCase("sampleSize", "array", 100_000, 10),
	sampleCase("sampleSize", "map", 128, 5),
	sampleCase("shuffle", "array", 100),
	sampleCase("shuffle", "array", 10_000),
];

function mix(word) {
	word = Math.imul(word ^ (word >>> 16), 0x7feb352d);
	word = Math.imul(word ^ (word >>> 15), 0x846ca68b);
	return (word ^ (word >>> 16)) >>> 0;
}

function seededRandom(seed) {
	let state = seed;
	return () => {
		state = (state + 0x9e3779b9) >>> 0;
		return mix(state) / UINT32;
	};
}

function population({ length }, base) {
	return Array.from({ length }, (_, i) => base + i);
}

function collectionOf(entry, base) {
	const values = population(entry, base);
	if (entry.kind === "array") return values;
	if (entry.kind === "typed-array") return Int32Array.from(values);
	if (entry.kind === "map")
		return new Map(values.map((value, i) => [`key-${i}`, value]));
	throw new RangeError(`Unknown sampling fixture: ${entry.kind}`);
}

function collectionState(collection) {
	const descriptors = Object.getOwnPropertyDescriptors(collection);
	if (collection instanceof Map)
		return { descriptors, entries: [...collection] };
	return descriptors;
}

function outputLength(entry) {
	if (entry.api === "sample") return 1;
	if (entry.api === "shuffle") return entry.length;
	return Math.min(entry.length, entry.n);
}

function assertDraw(entry, collection, values, output) {
	if (entry.api === "sample") {
		assert.ok(values.includes(output), "Sample is outside the population");
		return;
	}
	assert.ok(Array.isArray(output));
	assert.notEqual(output, collection, "Expected a new array");
	assert.equal(output.length, outputLength(entry));
	const remaining = new Set(values);
	for (let i = 0; i < output.length; i++) {
		assert.ok(Object.hasOwn(output, i), "Output contains a hole");
		assert.ok(remaining.delete(output[i]), "Output repeats or invents a value");
	}
}

export function makeCase(entry, apiObject) {
	if (!entry) throw new RangeError("Unknown sampling case");
	const operation = apiObject[entry.api];
	if (typeof operation !== "function")
		throw new TypeError(`Missing ${entry.api}`);
	const run =
		entry.api === "sampleSize"
			? (input) => operation(input.collection, entry.n, input.options)
			: (input) => operation(input.collection, input.options);
	let cachedSeed;
	let variants = [];
	return {
		maxBatchSize: Math.min(
			4096,
			Math.floor(2 ** 19 / Math.max(16, outputLength(entry))),
		),
		prepare({ seed, offset, count }) {
			if (cachedSeed !== seed) {
				cachedSeed = seed;
				variants = [];
			}
			return Array.from({ length: count }, (_, i) => {
				const index = offset + i;
				const variant = index % VARIANTS;
				const base = mix((seed + variant) >>> 0) % 500_000;
				return {
					base,
					collection: (variants[variant] ??= collectionOf(entry, base)),
					options: { random: seededRandom(mix((seed ^ index) >>> 0)) },
				};
			});
		},
		run,
		validate(seed) {
			const batch = { seed, offset: 7, count: 3 };
			const inputs = this.prepare(batch);
			const replay = this.prepare(batch);
			for (const [i, input] of inputs.entries()) {
				const { collection, base } = input;
				const before = collectionState(collection);
				const { random } = input.options;
				let draws = 0;
				input.options.random = () => {
					draws++;
					return random();
				};
				const output = this.run(input);
				assert.ok(draws > 0, "Seeded source was ignored");
				assertDraw(entry, collection, population(entry, base), output);
				assert.deepEqual(
					collectionState(collection),
					before,
					"Collection changed",
				);
				const expected = Array.isArray(output) ? output.slice() : output;
				assert.deepEqual(
					this.run(replay[i]),
					expected,
					"Seeded result changed when replayed",
				);
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	return makeCase(
		cases.find(({ id }) => id === caseId),
		await import(implementationUrl),
	);
}
