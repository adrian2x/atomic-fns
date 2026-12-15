import assert from "node:assert/strict";

const region = Symbol("region");
const internal = Symbol("internal");
const inherited = Object.freeze({ inherited: "parent" });

const shapes = {
	pickBy: "predicate-keys",
	omitBy: "predicate-keys",
	invert: "colliding-values",
	mapKeys: "colliding-keys",
	mapValues: "callback-keys",
};

export const cases = Object.entries(shapes).flatMap(([api, special]) =>
	[
		{ shape: "small-record", size: 6 },
		{ shape: "medium-record", size: 32 },
		{ shape: "wide-record", size: 128 },
		{ shape: special, size: 7 },
	].map(({ shape, size }) => ({
		id: `reshape/${api}/${shape}`,
		api,
		shape,
		size,
	})),
);

const stockCallbacks = {
	pickBy: (units) => units >= 3,
	omitBy: (units) => units === 0,
	mapKeys: (_units, sku) => sku.toUpperCase(),
	mapValues: (packs) => packs * 12,
};

function stock({ api, size }, n) {
	const source = {};
	for (let i = 0; i < size; i++) {
		source[`sku_${i}`] = api === "invert" ? `item_${n + i}` : (n + i) % 6;
	}
	return [source, stockCallbacks[api]];
}

function expectedStock({ api, size }, n) {
	const expected = {};
	for (let i = 0; i < size; i++) {
		const key = `sku_${i}`;
		const units = (n + i) % 6;
		switch (api) {
			case "pickBy":
				if (units > 2) expected[key] = units;
				break;
			case "omitBy":
				if (units > 0) expected[key] = units;
				break;
			case "invert":
				expected[`item_${n + i}`] = key;
				break;
			case "mapKeys":
				expected[`SKU_${i}`] = units;
				break;
			case "mapValues":
				expected[key] = 12 * units;
				break;
		}
	}
	return expected;
}

const specialCallbacks = {
	pickBy: (value, key, all) =>
		key !== "draft" && value !== all.fallback && value,
	omitBy: (value, key, all) =>
		key === "draft" || value === all.fallback ? "skip" : 0,
	mapKeys: (item) => item.code,
	mapValues: (value, key, all) =>
		key === "draft" || value === all.fallback ? null : value,
};

function special({ api }, n) {
	let source;
	if (api === "invert" || api === "mapKeys") {
		source = {
			legacy: "pending",
			12: "1",
			2: 1,
			zone: region,
			reserved: "__proto__",
			store: `store_${n}`,
			current: "pending",
		};
		if (api === "mapKeys") {
			for (const key of Object.keys(source))
				source[key] = { code: source[key], id: key };
		}
	} else {
		source = {
			stock: n + 4,
			12: n + 2,
			2: 0,
			["__proto__"]: { id: n },
			fallback: n + 1,
			units: n + 1,
			draft: n + 3,
		};
	}
	Object.setPrototypeOf(source, inherited);
	Object.defineProperty(source, "hidden", { value: "private" });
	source[internal] = "internal";
	return [source, specialCallbacks[api]];
}

function expectedSpecial({ api }, n, source) {
	if (api === "invert" || api === "mapKeys") {
		// Index 12 follows index 2. Overwriting pending keeps its first position.
		const winner = (key) => (api === "invert" ? key : source[key]);
		return {
			1: winner("12"),
			pending: winner("current"),
			["__proto__"]: winner("reserved"),
			[`store_${n}`]: winner("store"),
			[region]: winner("zone"),
		};
	}
	const selected = {
		12: n + 2,
		stock: n + 4,
		["__proto__"]: source.__proto__,
	};
	if (api === "pickBy") return selected;
	if (api === "omitBy") return { 2: 0, ...selected };
	return { 2: 0, ...selected, fallback: null, units: null, draft: null };
}

function checkRecord(actual, expected) {
	assert.equal(Object.getPrototypeOf(actual), Object.getPrototypeOf(expected));
	assert.equal(Object.isExtensible(actual), Object.isExtensible(expected));
	assert.deepEqual(Reflect.ownKeys(actual), Reflect.ownKeys(expected));
	assert.deepEqual(
		Object.getOwnPropertyDescriptors(actual),
		Object.getOwnPropertyDescriptors(expected),
	);
}

function checkValues(actual, expected) {
	for (const key of Reflect.ownKeys(expected))
		assert.equal(actual[key], expected[key]);
}

export function makeCase(entry, apiObject) {
	if (
		!cases.some(
			({ api, shape, size }) =>
				api === entry?.api && shape === entry.shape && size === entry.size,
		)
	)
		throw new RangeError("Unknown reshape case");
	const fn = apiObject[entry.api];
	if (typeof fn !== "function")
		throw new TypeError(`Missing export: ${entry.api}`);
	const isSpecial = entry.shape === shapes[entry.api];
	const build = isSpecial ? special : stock;
	const expected = isSpecial ? expectedSpecial : expectedStock;
	const run =
		entry.api === "invert"
			? (args) => fn(args[0])
			: (args) => fn(args[0], args[1]);

	return {
		maxBatchSize: entry.size >= 128 ? 128 : 1024,
		prepare({ seed, offset, count }) {
			return Array.from({ length: count }, (_, i) =>
				build(entry, (seed + offset + i) >>> 0),
			);
		},
		run,
		validate(seed) {
			const offset = 7;
			const inputs = this.prepare({ seed, offset, count: 2 });
			const samples = inputs.map(([source, callback], i) => {
				const n = (seed + offset + i) >>> 0;
				const [original] = build(entry, n);
				const references = { ...source };
				const output = expected(entry, n, source);
				const keys = Object.keys(original);
				const calls = [];
				const traced = (...args) => {
					calls.push(args);
					return callback(...args);
				};
				return {
					args: [source, traced],
					verifyCalls() {
						if (!callback) return;
						assert.equal(calls.length, keys.length);
						for (const [j, key] of keys.entries()) {
							assert.equal(calls[j].length, 3);
							assert.equal(calls[j][0], references[key]);
							assert.equal(calls[j][1], key);
							assert.equal(calls[j][2], source);
						}
						calls.length = 0;
					},
					verify(result) {
						checkRecord(source, original);
						checkValues(source, references);
						checkRecord(result, output);
						checkValues(result, output);
					},
				};
			});

			// Keep earlier results alive across calls on both the same and other inputs.
			const results = new Map();
			for (const trace of [false, true]) {
				for (const i of [0, 1, 0, 1]) {
					const sample = samples[i];
					const result = run(trace ? sample.args : inputs[i]);
					if (trace) sample.verifyCalls();
					assert.notEqual(result, inputs[i][0]);
					assert.ok(!results.has(result));
					results.set(result, sample);
					sample.verify(result);
				}
			}
			for (const [result, sample] of results) sample.verify(result);

			// Probe the single read separately so timed records stay data-only.
			if (entry.api === "mapKeys" && isSpecial) {
				const [source, callback] = special(entry, seed >>> 0);
				const value = source.reserved;
				let reads = 0;
				Object.defineProperty(source, "reserved", {
					get() {
						reads++;
						return value;
					},
				});
				const result = run([source, callback]);
				assert.equal(reads, 1);
				assert.equal(result.__proto__, value);
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find((candidate) => candidate.id === caseId);
	if (!entry) throw new RangeError(`Unknown reshape case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
