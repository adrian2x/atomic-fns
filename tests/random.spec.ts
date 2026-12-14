import { afterEach, expect, expectTypeOf, it, vi } from "vitest";
import type { Collection } from "../src/collections/shape.ts";
import {
	type RandomOptions,
	sample,
	sampleSize,
	shuffle,
} from "../src/random/index.ts";
import { sparse } from "./sparse.ts";

const first = { random: () => 0 };
const last = 1 - 2 ** -32;

function draws(...values: number[]): RandomOptions {
	const remaining = values.values();
	return { random: () => remaining.next().value ?? 0 };
}

function* items() {
	yield 2;
	yield 1;
}

class Point {
	x = 2;
	y = 1;
}

function hideIndex(shape: "hidden" | "inherited", xs: number[], index: number) {
	if (shape === "hidden") {
		Object.defineProperty(xs, index, { enumerable: false });
	} else {
		delete xs[index];
		Object.setPrototypeOf(
			xs,
			Object.assign(Object.create(Array.prototype), { [index]: 9 }),
		);
	}
	return xs;
}

const collections: [string, () => Collection, unknown[]][] = [
	["dense array", () => Object.freeze([2, 1, 3]), [2, 1, 3]],
	["present undefined", () => [undefined, 1, 3], [undefined, 1, 3]],
	["sparse array", () => sparse(4, { 0: 2, 3: 1 }), [2, 1]],
	[
		"huge sparse array",
		() => sparse(2 ** 32 - 1, { 5: 1, [2 ** 32 - 2]: 7 }),
		[1, 7],
	],
	["hidden index", () => hideIndex("hidden", [9, 2, 1], 0), [2, 1]],
	["inherited index", () => hideIndex("inherited", [9, 2, 1], 0), [2, 1]],
	["all holes", () => sparse(4, {}), []],
	["empty array", () => [], []],
	["typed array", () => Uint8Array.of(3, 1, 2), [3, 1, 2]],
	["bigint typed array", () => BigInt64Array.of(3n, 1n, 2n), [3n, 1n, 2n]],
	["raw buffer", () => new ArrayBuffer(2), []],
	["astral string", () => "😀ab", ["😀", "a", "b"]],
	["empty string", () => "", []],
	[
		"map",
		() =>
			new Map([
				["a", 2],
				["b", 1],
			]),
		[2, 1],
	],
	["set", () => new Set([2, 1]), [2, 1]],
	["record", () => ({ a: 2, b: 1 }), [2, 1]],
	[
		"null-prototype record",
		() => Object.assign(Object.create(null), { a: 2 }),
		[2],
	],
	["class instance", () => new Point(), [2, 1]],
	["function", () => Object.assign(() => 0, { a: 2 }), [2]],
	["date", () => new Date(0), []],
	["regexp", () => /a/, []],
	["promise", () => Promise.resolve(2), []],
	["iterable", () => ({ [Symbol.iterator]: items }), [2, 1]],
	["one-shot iterator", items, [2, 1]],
	["null", () => null, []],
	["undefined", () => undefined, []],
];

type SourceRow = [
	string,
	() => RandomOptions,
	typeof TypeError | typeof RangeError,
];
const sources: SourceRow[] = [
	["non-callable source", () => ({ random: 1 as never }), TypeError],
	["null source", () => ({ random: null as never }), TypeError],
	["non-number draw", () => ({ random: () => "0.5" as never }), TypeError],
	...[-0.1, 1, NaN, Infinity].map(
		(value): SourceRow => [
			`out-of-range draw ${value}`,
			() => ({ random: () => value }),
			RangeError,
		],
	),
	[
		"64 rejected candidates",
		() => draws(...Array(64).fill(last), 0.5),
		RangeError,
	],
];

function withDefaultSource<T>(run: () => T): T {
	vi.spyOn(Math, "random").mockReturnValue(0.5);
	return run();
}

function resizedView(values: number[]) {
	const buffer = new ArrayBuffer(values.length, {
		maxByteLength: values.length,
	});
	const view = new Uint8Array(buffer);
	view.set(values);
	return { buffer, view };
}

function unexpectedRead(): never {
	throw new Error("Unselected value was read");
}

function samplingTable(
	name: string,
	run: (source: Collection, options?: RandomOptions) => unknown,
	expected: (values: unknown[]) => unknown,
	examples: Record<string, () => void>,
) {
	type Case = [string, () => void];
	it.each([
		...collections.map(
			([label, make, values]): Case => [
				label,
				() => expect(run(make(), first)).toStrictEqual(expected(values)),
			],
		),
		...sources.map(
			([label, options, error]): Case => [
				label,
				() => expect(() => run([1, 2, 3], options())).toThrow(error),
			],
		),
		...Object.entries(examples),
	])(`${name}: %s`, (_label, check) => check());
}

afterEach(() => {
	vi.restoreAllMocks();
});

samplingTable("sample", sample, (values) => values[0], {
	"default Math.random"() {
		expect(withDefaultSource(() => sample([1, 2, 3]))).toBe(2);
		expect(
			withDefaultSource(() => sample([1, 2, 3], { random: undefined })),
		).toBe(2);
	},
	"keeps a selected undefined"() {
		expect(sample([undefined, 1, 3], draws(0, 0.5))).toBeUndefined();
	},
	"accepts the 64th candidate"() {
		expect(sample([1, 2, 3], draws(...Array(63).fill(last), 0.5))).toBe(2);
	},
	"reads only the selected index"() {
		const xs = [1, 2, 3, 4];
		Object.defineProperty(xs, 0, { get: unexpectedRead });
		expect(sample(xs, draws(0.75))).toBe(4);
	},
	"draws again if a typed array shrinks"() {
		const { buffer, view } = resizedView([1, 2, 3, 4]);
		const random = () => {
			buffer.resize(2);
			return 0.75;
		};
		expect(sample(view, { random })).toBe(2);
	},
});

samplingTable(
	"sampleSize",
	(source, options) => sampleSize(source, 2, options),
	(values) => values.slice(0, 2),
	{
		"default Math.random"() {
			expect(withDefaultSource(() => sampleSize([1, 2, 3], 2))).toStrictEqual([
				2, 3,
			]);
			expect(
				withDefaultSource(() =>
					sampleSize([1, 2, 3], 2, { random: undefined }),
				),
			).toStrictEqual([2, 3]);
		},
		"partial sample reads each selected getter once"() {
			let value = 10;
			const xs = [10, 2, 3];
			Object.defineProperty(xs, 0, { get: () => value++ });
			expect(sampleSize(xs, 2, first)).toStrictEqual([10, 2]);
		},
		"samples distinct positions in draw order"() {
			const xs = Object.freeze([1, 2, 3, 4]);
			expect(sampleSize(xs, 2, draws(0.5, last, 0.5))).toStrictEqual([3, 1]);
		},
		"keeps duplicate values from distinct positions"() {
			expect(sampleSize([7, 7, 9], 2, first)).toStrictEqual([7, 7]);
		},
		"shuffles all values when n exceeds the length"() {
			expect(sampleSize([1, 2, 3], 5, draws(0.5, 0.5))).toStrictEqual([
				2, 3, 1,
			]);
		},
		"takes the full sample before drawing"() {
			const xs = [1, 2];
			const random = () => {
				xs[1] = 9;
				return 0.5;
			};
			expect(sampleSize(xs, 2, { random })).toStrictEqual([2, 1]);
		},
		"zero skips reading and drawing"() {
			const xs = [1];
			Object.defineProperty(xs, 0, { get: unexpectedRead });
			const options = { random: unexpectedRead };
			expect(sampleSize(xs, 0, options)).toStrictEqual([]);
			expect(
				sampleSize({ [Symbol.iterator]: unexpectedRead }, 0, options),
			).toStrictEqual([]);
		},
		"zero validates the source"() {
			expect(() => sampleSize([], 0, { random: 1 as never })).toThrow(
				TypeError,
			);
		},
		"validates n before reading values"() {
			const xs = {
				get a() {
					return unexpectedRead();
				},
			};
			expect(() => sampleSize(xs, "2" as never)).toThrow(TypeError);
			for (const n of [-1, 1.5, NaN, Infinity, 2 ** 53])
				expect(() => sampleSize(xs, n), String(n)).toThrow(RangeError);
		},
		"large partial sample skips unselected getters"() {
			const xs = [1, 2, 3, 4, 5, 6];
			Object.defineProperty(xs, 5, { get: unexpectedRead });
			expect(sampleSize(xs, 5, first)).toStrictEqual([1, 2, 3, 4, 5]);
		},
		"partial sample reads after all draws"() {
			const xs = [1, 2, 3, 4];
			const candidates = [
				() => 0,
				() => {
					xs[0] = 9;
					return 0;
				},
			].values();
			const random = () => candidates.next().value?.() ?? 0;
			expect(sampleSize(xs, 2, { random })).toStrictEqual([9, 2]);
		},
		"late hole restarts the entire draw"() {
			const xs = sparse(5, { 0: 10, 1: 20, 2: 30, 4: 40 });
			let value = 10;
			Object.defineProperty(xs, 0, { get: () => value++ });
			expect(sampleSize(xs, 3, draws(0, 0, 0.5, 0.75, 0, 0.5))).toStrictEqual([
				40, 20, 10,
			]);
		},
		"later draw deletes an already selected index"() {
			const xs = [1, 2, 3, 4, 5, 6];
			const candidates = [
				() => 0,
				() => {
					delete xs[0];
					return 0;
				},
			].values();
			const random = () => candidates.next().value?.() ?? 0;
			expect(sampleSize(xs, 5, { random })).toStrictEqual([2, 3, 4, 5, 6]);
		},
		"getter makes the next index hidden or inherited"() {
			for (const shape of ["hidden", "inherited"] as const) {
				const xs = [1, 2, 3, 4];
				const get = () => {
					hideIndex(shape, xs, 1);
					return 1;
				};
				Object.defineProperty(xs, 0, { get });
				expect(sampleSize(xs, 2, first), shape).toStrictEqual([1, 3]);
			}
		},
		"draws again when the selected typed array index disappears"() {
			const { buffer, view } = resizedView([1, 2, 3, 4]);
			const candidates = [0.75, 0.75].values();
			const random = () => {
				buffer.resize(2);
				return candidates.next().value ?? 0;
			};
			expect(sampleSize(view, 2, { random })).toStrictEqual([2, 1]);
		},
		"returns the remaining values when a typed array shrinks"() {
			const { buffer, view } = resizedView([1, 2, 3, 4, 5, 6]);
			const candidates = [
				() => 0,
				() => {
					buffer.resize(2);
					return 0;
				},
			].values();
			const random = () => candidates.next().value?.() ?? 0;
			expect(sampleSize(view, 5, { random })).toStrictEqual([1, 2]);
		},
		"rechecks a typed array that shrinks during the draw"() {
			const { buffer, view } = resizedView([1, 2, 3, 4]);
			const candidates = [
				() => 0.75,
				() => {
					buffer.resize(2);
					return 0;
				},
			].values();
			const random = () => candidates.next().value?.() ?? 0;
			expect(sampleSize(view, 2, { random })).toStrictEqual([1, 2]);
		},
	},
);

samplingTable("shuffle", shuffle, (values) => values, {
	"default Math.random"() {
		expect(withDefaultSource(() => shuffle([1, 2, 3]))).toStrictEqual([
			2, 3, 1,
		]);
		expect(
			withDefaultSource(() => shuffle([1, 2, 3], { random: undefined })),
		).toStrictEqual([2, 3, 1]);
	},
	"returns a new permutation"() {
		const xs = Object.freeze([1, 2, 3, 4]);
		const result = shuffle(xs, draws(0.75, last, 0.5, 0.5));
		expect(result).not.toBe(xs);
		expect(result).toStrictEqual([4, 3, 1, 2]);
	},
	"consumes a one-shot iterator"() {
		const source = items();
		expect(shuffle(source, draws(0.5))).toStrictEqual([1, 2]);
		expect(shuffle(source, first)).toStrictEqual([]);
	},
});

it("infers sample values from the collection shape", () => {
	const map = new Map([["a", 1]]);
	type MapValue = number | [string, number];
	expectTypeOf(sample(map)).toEqualTypeOf<MapValue | undefined>();
	expectTypeOf(sampleSize(map, 1)).toEqualTypeOf<MapValue[]>();
	expectTypeOf(shuffle(map)).toEqualTypeOf<MapValue[]>();
	expectTypeOf(shuffle({ a: 1, b: "x" })).toEqualTypeOf<(string | number)[]>();
	expectTypeOf(sample("ab")).toEqualTypeOf<string | undefined>();
});
