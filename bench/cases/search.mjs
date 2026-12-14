import assert from "node:assert/strict";

const MAX_INDEX = Number.MAX_SAFE_INTEGER;
const POOL_SIZE = 4;
const descending = (a, b) => b.key - a.key;
const descendingNumber = (a, b) => b - a;
const ascendingKey = (a, b) => a.key - b.key;
const undefinedLast = (a, b) =>
	a === b ? 0 : a === undefined ? 1 : b === undefined ? -1 : a - b;
const undefinedFirst = (a, b) => undefinedLast(b, a);
const nanLast = (a, b) =>
	Number.isNaN(a) ? Number(!Number.isNaN(b)) : Number.isNaN(b) ? -1 : a - b;

function mix(value) {
	value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
	value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
	return (value ^ (value >>> 16)) >>> 0;
}

const layouts = [
	...[8, 128, 4096].flatMap((size) => [
		{ representation: "array", size },
		{ representation: "float64", size },
	]),
	{ representation: "array", size: 128, duplicateRun: 8 },
	{ representation: "array", size: 4096, duplicateRun: 8 },
	{ representation: "int32", size: 128, duplicateRun: 8 },
	{ representation: "records", size: 128 },
	{
		representation: "array",
		size: 128,
		duplicateRun: 8,
		window: "inside-duplicate-run",
	},
];

const generated = [
	...layouts.flatMap((layout) =>
		["hit", "gap"].map((probe) => ({
			...layout,
			probe,
			shape: [
				layout.representation,
				layout.size,
				layout.duplicateRun && "duplicates",
				layout.window && "window",
				probe,
			]
				.filter(Boolean)
				.join("-"),
			arity: layout.window ? 5 : layout.representation === "records" ? 3 : 2,
		})),
	),
	...["before-first", "after-last"].map((probe) => ({
		shape: `array-128-${probe}`,
		representation: "array",
		size: 128,
		probe,
		arity: 2,
	})),
];

const edges = {
	empty: { input: (n) => [[], n] },
	singleton: { input: (n) => [[n], n] },
	"mixed-signed-zero": { input: (n) => [[-n, 0n, n], -0] },
	"mixed-wide-integer": {
		input: (n) => {
			const key = 2 ** 53 + n * 2;
			const target = BigInt(key) + 1n;
			return [[key, target, key + 2], target];
		},
	},
	"infinite-keys": {
		input: (n) => [[-Infinity, n, Infinity], n % 2 ? Infinity : -Infinity],
	},
	"utf16-strings": {
		input: (n) => {
			const values = ["", "Z", "a", "😀", "\uE000"];
			return [values, values[n % values.length]];
		},
	},
	"string-gap": { input: () => [["a", "b", "d"], "c"] },
	"descending-number-duplicates": {
		arity: 3,
		input: (n) => [[n + 6, n + 4, n + 4, n], n + 4, descendingNumber],
	},
	"ascending-record-gap": {
		arity: 3,
		input: (n) => [[{ key: n }, { key: n + 4 }], { key: n + 2 }, ascendingKey],
	},
	"holes-undefined-last": {
		arity: 3,
		input: (n) => {
			const array = [n, n + 4];
			array.length = 3;
			return [array, undefined, undefinedLast];
		},
	},
	"nan-custom-order": {
		arity: 3,
		input: (n) => [[n, n + 4, NaN, NaN], NaN, nanLast],
	},
	"hi-clamped": {
		arity: 5,
		input: (n) => [[n, n + 4], n + 4, undefined, 0, n + 2],
	},
	"infinite-hi": {
		arity: 5,
		input: (n) => [[n, n + 4], n + 4, undefined, 0, Infinity],
	},
	"negative-infinite-hi": {
		arity: 5,
		input: (n) => [[n, n + 4], n + 4, undefined, 1, -Infinity],
	},
	"empty-window": {
		arity: 5,
		input: (n) => [[n, n + 4], n + 4, undefined, 1, 1],
	},
	"hit-before-window": {
		arity: 5,
		input: (n) => [[n, n + 4, n + 8], n, undefined, 1, 2],
	},
	"hit-at-exclusive-hi": {
		arity: 5,
		input: (n) => [[n, n + 4, n + 8], n + 8, undefined, 1, 2],
	},
	"safe-lo-past-end": {
		arity: 5,
		input: (n) => [[], n, undefined, MAX_INDEX - (n % 2)],
	},
	"safe-length-narrow-window": {
		arity: 5,
		input: (n) => [
			{ length: MAX_INDEX, [MAX_INDEX - 2]: n, [MAX_INDEX - 1]: n + 4 },
			n + 4,
			undefined,
			MAX_INDEX - 2,
		],
	},
	"safe-length-all-holes": {
		arity: 3,
		input: (n) => [{ length: MAX_INDEX }, n, undefinedFirst],
		insertionAtEnd: true,
	},
	"nan-probe": {
		input: (n) => [[n, n + 4], NaN],
		error: "RangeError",
	},
	"nan-empty": { input: () => [[], NaN], error: "RangeError" },
	"nan-element": { input: (n) => [[NaN], n], error: "RangeError" },
	"nan-among-strings": {
		input: (n) => [[String(n)], NaN],
		error: "RangeError",
	},
	"unsupported-key": {
		input: (n) => [[{ key: n }], { key: n }],
		error: "TypeError",
	},
	"mixed-number-string": {
		input: (n) => [[n], String(n)],
		error: "TypeError",
	},
	"hole-default-order": {
		input: (n) => [new Array(1), n],
		error: "TypeError",
	},
	"fractional-lo": {
		arity: 5,
		input: (n) => [[n], n, undefined, 0.5],
		error: "TypeError",
	},
	"negative-lo-before-invalid-hi": {
		arity: 5,
		input: (n) => [[n], n, undefined, -1, NaN],
		error: "RangeError",
	},
	"unsafe-lo": {
		arity: 5,
		input: (n) => [[], n, undefined, MAX_INDEX + 1],
		error: "RangeError",
	},
	"fractional-hi": {
		arity: 5,
		input: (n) => [[n], n, undefined, 0, 0.5],
		error: "TypeError",
	},
	"nan-hi": {
		arity: 5,
		input: (n) => [[n], n, undefined, 0, NaN],
		error: "TypeError",
	},
	"fractional-length": {
		input: (n) => [{ length: n + 0.5 }, n],
		error: "TypeError",
	},
	"unsafe-length": {
		input: (n) => [{ length: MAX_INDEX + 1 }, n],
		error: "RangeError",
	},
};

const shapes = [
	...generated,
	...Object.entries(edges).map(([shape, { arity = 2, error }]) =>
		error ? { shape, arity, error } : { shape, arity },
	),
];

export const cases = ["bisectLeft", "bisectRight", "binarySearch"].flatMap(
	(api) =>
		shapes.map((shape) => ({
			id: `search/${api}/${shape.shape}`,
			api,
			...shape,
		})),
);

function dataPool({ representation, size, duplicateRun = 1 }, seed) {
	return Array.from({ length: POOL_SIZE }, (_, slot) => {
		const base = (mix(seed + slot) % 4096) - 2048;
		const values = Array.from({ length: size }, (_, i) =>
			representation === "records"
				? { key: base - 4 * i, label: `row-${i}` }
				: base + 4 * Math.floor(i / duplicateRun),
		);
		if (representation === "float64") {
			return Float64Array.from(values, (value) => value + 0.5);
		}
		return representation === "int32" ? Int32Array.from(values) : values;
	});
}

function generatedInput(entry, array, position) {
	const { probe, representation, duplicateRun = 1, window } = entry;
	const start = position - (position % duplicateRun);
	const gap = probe === "gap" ? 1 : 0;
	if (representation === "records") {
		return [
			array,
			{ key: array[position].key - gap, label: "probe" },
			descending,
		];
	}
	if (window) {
		return [array, array[start] + gap, undefined, start + 1, start + 5];
	}
	if (probe === "before-first") return [array, array[0] - 1];
	if (probe === "after-last") return [array, array.at(-1) + 1];
	return [array, array[position] + gap];
}

function expectedResult(
	api,
	[array, value, compare, lo = 0, hi = array.length],
	atEnd,
) {
	let index = atEnd ? array.length : lo;
	const end = Math.min(hi, array.length);
	let firstMatch;
	for (; index < end; index++) {
		const item = array[index];
		const order = compare
			? compare(item, value)
			: Number(item > value) - Number(item < value);
		if (order > 0) break;
		if (order === 0) {
			if (api === "bisectLeft") return index;
			firstMatch ??= index;
		}
	}
	if (api !== "binarySearch") return index;
	if (firstMatch === undefined) return -index - 1;
	return firstMatch + 1 === index ? firstMatch : { firstMatch, end: index };
}

function callSearch(search, arity) {
	if (arity === 2) return (args) => search(args[0], args[1]);
	if (arity === 3) return (args) => search(args[0], args[1], args[2]);
	return (args) => search(args[0], args[1], args[2], args[3], args[4]);
}

export function makeCase(entry, apiObject) {
	if (!entry) throw new RangeError("Unknown search benchmark case");
	const search = apiObject[entry.api];
	if (typeof search !== "function") {
		throw new TypeError(`Missing search function: ${entry.api}`);
	}
	const edge = edges[entry.shape];
	const ErrorClass = entry.error === "RangeError" ? RangeError : TypeError;
	const call = callSearch(search, entry.arity);
	let poolSeed;
	let pool;

	return {
		prepare({ seed, offset, count }) {
			if (!edge && poolSeed !== seed) {
				pool = dataPool(entry, seed);
				poolSeed = seed;
			}
			return Array.from({ length: count }, (_, i) => {
				const draw = mix((seed + Math.imul(offset + i, 0x9e3779b9)) >>> 0);
				if (edge) return edge.input(1 + (draw % 4096));
				const array = pool[draw % POOL_SIZE];
				const limit =
					entry.probe === "gap" && !entry.window
						? entry.size - (entry.duplicateRun ?? 1)
						: entry.size;
				return generatedInput(entry, array, (draw >>> 2) % limit);
			});
		},
		run: entry.error
			? (args) => {
					try {
						return { result: call(args) };
					} catch (error) {
						if (!(error instanceof ErrorClass)) throw error;
						return { error };
					}
				}
			: call,
		validate(seed) {
			for (const offset of [0, 4093]) {
				const inputs = this.prepare({ seed, offset, count: 12 });
				for (const args of inputs) {
					const before = structuredClone([args[0], args[1]]);
					const expected = entry.error
						? undefined
						: expectedResult(entry.api, args, edge?.insertionAtEnd);
					const result = this.run(args);
					if (entry.error) {
						assert.ok(Error.isError(result.error));
						assert.equal(
							result.error?.constructor,
							ErrorClass,
							`Expected ${entry.error}`,
						);
					} else if (typeof expected === "object") {
						const { firstMatch, end } = expected;
						assert.ok(
							Number.isInteger(result) && result >= firstMatch && result < end,
							`Expected a matching index in [${firstMatch}, ${end}), got ${result}`,
						);
					} else {
						assert.equal(result, expected);
					}
					assert.deepEqual([args[0], args[1]], before);
				}
			}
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
