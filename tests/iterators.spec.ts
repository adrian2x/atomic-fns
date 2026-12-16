import { describe, expect, expectTypeOf, it } from "vitest";
import * as root from "../src/index.ts";
import { iteratorChunks, iteratorZip } from "../src/array/index.ts";
import { iteratorIncludes } from "../src/collections/index.ts";

type Log = string[];

function tracked<T>(values: readonly T[], log: Log, name = "src") {
	let index = 0;
	return {
		next(): IteratorResult<T, undefined> {
			log.push(`${name}.next`);
			return index < values.length
				? { value: values[index++] as T, done: false }
				: { value: undefined, done: true };
		},
		return(): IteratorReturnResult<undefined> {
			log.push(`${name}.return`);
			return { value: undefined, done: true };
		},
	};
}

const nativeIncludes = (
	Iterator.prototype as {
		includes?: (value: unknown, skip?: number) => boolean;
	}
).includes;
const nativeChunks = (
	Iterator.prototype as {
		chunks?: (width: number) => IteratorObject<unknown[]>;
	}
).chunks;
const nativeZip = (
	Iterator as unknown as {
		zip?: (inputs: unknown, options?: unknown) => IteratorObject<unknown[]>;
	}
).zip;

describe("root and subpath exports", () => {
	it("exposes each iterator helper at the root", () => {
		expect(root.iteratorIncludes).toBe(iteratorIncludes);
		expect(root.iteratorChunks).toBe(iteratorChunks);
		expect(root.iteratorZip).toBe(iteratorZip);
	});

	it("matches the JSDoc examples", () => {
		expect(iteratorIncludes([1, Number.NaN, 3].values(), Number.NaN, 1)).toBe(
			true,
		);
		expect(
			iteratorChunks(Iterator.from([1, 2, 3, 4, 5]), 2).toArray(),
		).toStrictEqual([[1, 2], [3, 4], [5]]);
		expect(
			iteratorZip([["a", "b"], new Set([1])], { mode: "longest" }).toArray(),
		).toStrictEqual([
			["a", 1],
			["b", undefined],
		]);
	});
});

describe("iteratorIncludes", () => {
	it.each([
		["match", [1, 2, 3], 2, 0, true],
		["miss", [1, 2, 3], 4, 0, false],
		["NaN", [Number.NaN], Number.NaN, 0, true],
		["signed zero", [-0], 0, 0, true],
		["skip past match", [1, 2, 3], 1, 1, false],
		["skip before match", [1, 2, 1], 1, 1, true],
		["skip Infinity", [1, 2], 1, Number.POSITIVE_INFINITY, false],
		["empty", [], undefined, 0, false],
	] as const)("%s", (_name, values, search, skip, expected) => {
		expect(iteratorIncludes(values.values(), search, skip)).toBe(expected);
		if (nativeIncludes)
			expect(
				Reflect.apply(nativeIncludes, values.values(), [search, skip]),
			).toBe(expected);
	});

	it("closes on a match and not on exhaustion", () => {
		const hit: Log = [];
		expect(iteratorIncludes(tracked([1, 2, 3], hit), 2)).toBe(true);
		expect(hit).toStrictEqual(["src.next", "src.next", "src.return"]);
		const miss: Log = [];
		expect(iteratorIncludes(tracked([1], miss), 2)).toBe(false);
		expect(miss).toStrictEqual(["src.next", "src.next"]);
	});

	it.each([
		["fraction", 1.5, TypeError],
		["NaN", Number.NaN, TypeError],
		["negative", -1, RangeError],
		["-Infinity", Number.NEGATIVE_INFINITY, RangeError],
		["above safe", 2 ** 53, RangeError],
	] as const)("closes and rejects a %s skip", (_name, skip, error) => {
		const log: Log = [];
		expect(() => iteratorIncludes(tracked([1], log), 1, skip)).toThrow(error);
		expect(log).toStrictEqual(["src.return"]);
	});

	it("rejects malformed iterators", () => {
		expect(() =>
			iteratorIncludes(null as unknown as Iterator<unknown>, 1),
		).toThrow(TypeError);
		expect(() =>
			iteratorIncludes({ next: () => 1 as unknown as IteratorResult<1> }, 1),
		).toThrow(TypeError);
	});

	it("types its parameters", () => {
		expectTypeOf(iteratorIncludes).returns.toEqualTypeOf<boolean>();
		// @ts-expect-error arrays are iterables, not iterators
		expectTypeOf(iteratorIncludes).toBeCallableWith([1], 1);
	});
});

describe("iteratorChunks", () => {
	it.each([
		["empty", [], 2, []],
		[
			"exact",
			[1, 2, 3, 4],
			2,
			[
				[1, 2],
				[3, 4],
			],
		],
		["short tail", [1, 2, 3], 2, [[1, 2], [3]]],
		["maximum width", [1, 2], 2 ** 32 - 1, [[1, 2]]],
	] as const)("batches %s", (_name, values, width, expected) => {
		expect(iteratorChunks(values.values(), width).toArray()).toStrictEqual(
			expected,
		);
		if (nativeChunks)
			expect(
				Reflect.apply(nativeChunks, values.values(), [width]).toArray(),
			).toStrictEqual(expected);
	});

	it("pulls lazily and closes the source on early return", () => {
		const log: Log = [];
		const batches = iteratorChunks(tracked([1, 2, 3, 4], log), 2);
		expect(log).toStrictEqual([]);
		expect(batches.next()).toStrictEqual({ value: [1, 2], done: false });
		expect(batches.return?.()).toStrictEqual({ value: undefined, done: true });
		expect(batches.next()).toStrictEqual({ value: undefined, done: true });
		expect(log).toStrictEqual(["src.next", "src.next", "src.return"]);
	});

	it("does not close an exhausted source", () => {
		const log: Log = [];
		expect(iteratorChunks(tracked([1], log), 2).toArray()).toStrictEqual([[1]]);
		expect(log).toStrictEqual(["src.next", "src.next"]);
	});

	it("does not close a source whose next throws", () => {
		const log: Log = [];
		const boom = new Error("boom");
		const source = {
			next(): IteratorResult<number> {
				log.push("src.next");
				throw boom;
			},
			return(): IteratorReturnResult<undefined> {
				log.push("src.return");
				return { value: undefined, done: true };
			},
		};
		const batches = iteratorChunks(source, 2);
		expect(() => batches.next()).toThrow(boom);
		expect(batches.next()).toStrictEqual({ value: undefined, done: true });
		expect(log).toStrictEqual(["src.next"]);
	});

	it("rejects next and return while running", () => {
		const errors: unknown[] = [];
		const source = {
			next(): IteratorResult<number> {
				for (const call of [() => batches.next(), () => batches.return?.()]) {
					try {
						call();
					} catch (error) {
						errors.push(error);
					}
				}
				return { value: 1, done: false };
			},
		};
		const batches = iteratorChunks(source, 1);
		expect(batches.next()).toStrictEqual({ value: [1], done: false });
		expect(errors).toHaveLength(2);
		for (const error of errors) expect(error).toBeInstanceOf(TypeError);
	});

	it.each([
		["fraction", 1.5, TypeError],
		["NaN", Number.NaN, TypeError],
		["zero", 0, RangeError],
		["above 2 ** 32 - 1", 2 ** 32, RangeError],
	] as const)("closes and rejects a %s width", (_name, width, error) => {
		const log: Log = [];
		expect(() => iteratorChunks(tracked([1], log), width)).toThrow(error);
		expect(log).toStrictEqual(["src.return"]);
	});

	it("is chainable and typed", () => {
		const batches = iteratorChunks([1, 2, 3].values(), 2);
		expectTypeOf(batches).toEqualTypeOf<
			IteratorObject<number[], undefined, unknown>
		>();
		expect(batches.map((batch) => batch.length).toArray()).toStrictEqual([
			2, 1,
		]);
	});
});

describe("iteratorZip", () => {
	it.each([
		["shortest", [[1, 2], ["a"]], undefined, [[1, "a"]]],
		[
			"longest",
			[[1, 2], ["a"]],
			{ mode: "longest" },
			[
				[1, "a"],
				[2, undefined],
			],
		],
		[
			"longest padded",
			[[1, 2], ["a"]],
			{ mode: "longest", padding: [0, "z"] },
			[
				[1, "a"],
				[2, "z"],
			],
		],
		[
			"strict",
			[
				[1, 2],
				["a", "b"],
			],
			{ mode: "strict" },
			[
				[1, "a"],
				[2, "b"],
			],
		],
		["no inputs", [], undefined, []],
	] as const)("zips %s", (_name, inputs, options, expected) => {
		expect(
			iteratorZip(inputs as unknown as unknown[][], options).toArray(),
		).toStrictEqual(expected);
		if (nativeZip)
			expect(nativeZip(inputs, options).toArray()).toStrictEqual(expected);
	});

	it("accepts direct iterators and set inputs", () => {
		expect(
			iteratorZip([[1, 2].values(), new Set(["a", "b"])]).toArray(),
		).toStrictEqual([
			[1, "a"],
			[2, "b"],
		]);
	});

	it("closes the other inputs in reverse when the shortest ends", () => {
		const log: Log = [];
		const rows = iteratorZip([
			tracked([1], log, "a"),
			tracked([1, 2], log, "b"),
			tracked([1, 2], log, "c"),
		]);
		expect(rows.toArray()).toStrictEqual([[1, 1, 1]]);
		expect(log).toStrictEqual([
			"a.next",
			"b.next",
			"c.next",
			"a.next",
			"c.return",
			"b.return",
		]);
	});

	it("closes every input in reverse on early return", () => {
		const log: Log = [];
		const rows = iteratorZip([tracked([1], log, "a"), tracked([1], log, "b")]);
		expect(rows.return?.()).toStrictEqual({ value: undefined, done: true });
		expect(log).toStrictEqual(["b.return", "a.return"]);
	});

	it("rejects unequal strict lengths after closing open inputs", () => {
		const log: Log = [];
		const rows = iteratorZip(
			[tracked([1], log, "a"), tracked([1, 2], log, "b")],
			{ mode: "strict" },
		);
		expect(rows.next()).toStrictEqual({ value: [1, 1], done: false });
		expect(() => rows.next()).toThrow(TypeError);
		expect(log).toStrictEqual([
			"a.next",
			"b.next",
			"a.next",
			"b.next",
			"b.return",
		]);
	});

	it("rejects a shorter later strict input after closing the earlier ones", () => {
		const log: Log = [];
		const rows = iteratorZip(
			[tracked([1, 2], log, "a"), tracked([1], log, "b")],
			{ mode: "strict" },
		);
		expect(rows.next()).toStrictEqual({ value: [1, 1], done: false });
		expect(() => rows.next()).toThrow(TypeError);
		expect(log).toStrictEqual([
			"a.next",
			"b.next",
			"a.next",
			"b.next",
			"a.return",
		]);
	});

	it("closes collected inputs, then the outer iterable, on a bad input", () => {
		const log: Log = [];
		const outer = tracked([tracked([1], log, "a"), 5], log, "outer");
		expect(() =>
			iteratorZip({ [Symbol.iterator]: () => outer } as unknown as number[][]),
		).toThrow(TypeError);
		expect(log).toStrictEqual([
			"outer.next",
			"outer.next",
			"a.return",
			"outer.return",
		]);
	});

	it("closes unfinished padding after reading one value per input", () => {
		const log: Log = [];
		const pad = tracked([0, 1, 2], log, "pad");
		const padding = { [Symbol.iterator]: () => pad };
		const rows = iteratorZip([[1], [2]], { mode: "longest", padding });
		expect(log).toStrictEqual(["pad.next", "pad.next", "pad.return"]);
		expect(rows.toArray()).toStrictEqual([[1, 2]]);
	});

	it("closes the inputs when reading padding throws", () => {
		const log: Log = [];
		const a = tracked([1], log, "a");
		const b = tracked([2], log, "b");
		const failure = new Error("padding");
		const padding = {
			[Symbol.iterator]: () => ({
				next() {
					throw failure;
				},
			}),
		};
		expect(() => iteratorZip([a, b], { mode: "longest", padding })).toThrow(
			failure,
		);
		expect(log).toStrictEqual(["b.return", "a.return"]);
	});

	it("keeps an input's next error over close errors and closes the rest", () => {
		const log: Log = [];
		const boom = new Error("boom");
		const a = {
			...tracked([1], log, "a"),
			return(): IteratorReturnResult<undefined> {
				log.push("a.return");
				throw new Error("close");
			},
		};
		const b = {
			next(): IteratorResult<number> {
				log.push("b.next");
				throw boom;
			},
			return(): IteratorReturnResult<undefined> {
				log.push("b.return");
				return { value: undefined, done: true };
			},
		};
		const rows = iteratorZip([a, b, tracked([1], log, "c")]);
		expect(() => rows.next()).toThrow(boom);
		expect(rows.next()).toStrictEqual({ value: undefined, done: true });
		expect(log).toStrictEqual(["a.next", "b.next", "c.return", "a.return"]);
	});

	it("rejects invalid options", () => {
		expect(() =>
			iteratorZip([[1]], { mode: "long" } as unknown as { mode: "longest" }),
		).toThrow(TypeError);
		expect(() =>
			iteratorZip([[1]], 1 as unknown as { mode: "longest" }),
		).toThrow(TypeError);
		expect(() => iteratorZip(1 as unknown as [])).toThrow(TypeError);
	});

	it("types rows from the inputs and mode", () => {
		expectTypeOf(iteratorZip([[1], ["a"]]).toArray()).toEqualTypeOf<
			[number, string][]
		>();
		expectTypeOf(
			iteratorZip([[1], ["a"]], { mode: "longest" }).toArray(),
		).toEqualTypeOf<[number | undefined, string | undefined][]>();
		// @ts-expect-error misspelled mode
		expectTypeOf(iteratorZip).toBeCallableWith([[1]], { mode: "long" });
	});
});
