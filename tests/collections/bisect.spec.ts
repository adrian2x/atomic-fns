import { describe, expect, expectTypeOf, it } from "vitest";
import {
	binarySearch,
	bisectLeft,
	bisectRight,
} from "../../src/collections/index.ts";
import { undefinedLast } from "../undefinedLast.ts";

const searches = [bisectLeft, bisectRight, binarySearch];

function results<T>(...args: Parameters<typeof bisectLeft<T>>): number[] {
	return searches.map((search) => search(...args));
}

describe("bisectLeft, bisectRight and binarySearch", () => {
	it.each([
		["empty", [], 2, [0, 0, -1]],
		["first element", [1], 1, [0, 1, 0]],
		["before the first element", [1, 3], 0, [0, 0, -1]],
		["between elements", [1, 3], 2, [1, 1, -2]],
		["after the last element", [1, 3], 4, [2, 2, -3]],
		[
			"duplicate values",
			Object.freeze([1, 2, 2, 3]),
			2,
			[1, 3, expect.toBeOneOf([1, 2])],
		],
		["signed zero and bigint equality", [-1, 0n, 1], -0, [1, 2, 1]],
		[
			"adjacent number and bigint keys",
			[2 ** 53, 2n ** 53n + 1n],
			2n ** 53n + 1n,
			[1, 2, 1],
		],
		["infinite keys", [-Infinity, 0, Infinity], Infinity, [2, 3, 2]],
		["UTF-16 string order", ["", "Z", "a", "😀", "\uE000"], "😀", [3, 4, 3]],
		["typed array", new Float64Array([0.5, 1.5, 2.5]), 1.5, [1, 2, 1]],
	] as const)("%s", (_, array, value, expected) => {
		expect(results<number | bigint | string>(array, value)).toEqual(expected);
	});

	it.each([
		["starts at lo", 1, 2, 4, [2, 2, -3]],
		["excludes hi", 3, 1, 2, [2, 2, -3]],
		["does not match at hi", 2, 0, 1, [1, 1, -2]],
		["cuts through a run of duplicates", 2, 2, 3, [2, 3, 2]],
		["clamps hi to the length", 4, 0, 10, [4, 4, -5]],
		["accepts positive infinite hi", 3, 0, Infinity, [3, 4, 3]],
		["accepts negative infinite hi", 2, 0, -Infinity, [0, 0, -1]],
		["an empty window returns lo", 2, 3, 3, [3, 3, -4]],
		["lo past the length remains lo", 2, 5, undefined, [5, 5, -6]],
	] as const)("%s", (_, value, lo, hi, expected) => {
		expect(results([1, 2, 2, 3], value, undefined, lo, hi)).toEqual(expected);
	});

	it("searches an array-like window with large indices", () => {
		const length = Number.MAX_SAFE_INTEGER;
		const missing = { length } as ArrayLike<number | undefined>;
		const first = (a: number | undefined, b: number | undefined) =>
			undefinedLast(b, a);
		const pastEnd = [length, length, -length - 1];
		expect(results(missing, 5, first)).toEqual(pastEnd);
		expect(results([], 1, undefined, length)).toEqual(pastEnd);
		const array = { length, [length - 2]: 10, [length - 1]: 20 };
		expect(results(array, 20, undefined, length - 2)).toEqual([
			length - 1,
			length,
			length - 1,
		]);
	});

	it("matches a distinct record by a key in descending order", () => {
		type Row = { priority: number; label: string };
		const rows: readonly Row[] = [
			{ priority: 8, label: "urgent" },
			{ priority: 5, label: "normal" },
			{ priority: 1, label: "low" },
		];
		const probe = { priority: 5, label: "incoming" };
		expect(
			results(rows, probe, (a, b) => {
				expectTypeOf(a).toEqualTypeOf<Row>();
				return b.priority - a.priority;
			}),
		).toEqual([1, 2, 1]);
	});

	it("can order a hole as an undefined value with a comparator", () => {
		const array = [1, 3];
		array.length = 3;
		expect(results(array, undefined, undefinedLast)).toEqual([2, 3, 2]);
		expect(results([NaN], NaN, () => 0)).toEqual([0, 1, 0]);
	});

	it.each([
		["fractional lo", TypeError, [[1], 1, undefined, 0.5]],
		["infinite lo", TypeError, [[1], 1, undefined, Infinity]],
		["negative lo", RangeError, [[1], 1, undefined, -1]],
		["unsafe lo", RangeError, [[], 1, undefined, 2 ** 53]],
		["lo before hi", RangeError, [[1], 1, undefined, -1, NaN]],
		["numeric string lo", TypeError, [[1], 1, undefined, "0" as never]],
		["string length", TypeError, [{ length: "1" as never }, 1]],
		["NaN among strings", RangeError, [["x"], NaN]],
		["fractional hi", TypeError, [[1], 1, undefined, 0, 0.5]],
		["NaN hi", TypeError, [[1], 1, undefined, 0, NaN]],
		[
			"numeric string hi",
			TypeError,
			[[1], 1, undefined, 0, "1" as unknown as number],
		],
		["fractional length", TypeError, [{ length: 0.5 }, 1]],
		["negative length", RangeError, [{ length: -1 }, 1]],
		["unsafe length", RangeError, [{ length: 2 ** 53 }, 1]],
		["NaN probe in an empty array", RangeError, [[], NaN]],
		["null probe in an empty window", TypeError, [[1], null, undefined, 0, 0]],
		["NaN element", RangeError, [[NaN], 1]],
		["a hole with default ordering", TypeError, [new Array<number>(1), 1]],
		["mixed numeric and string keys", TypeError, [[1], "1"]],
		["record keys without a comparator", TypeError, [[{ id: 1 }], { id: 1 }]],
	] as const satisfies readonly [
		string,
		ErrorConstructor,
		Parameters<typeof bisectLeft<unknown>>,
	][])(
		"rejects %s",
		(_, error, args: Parameters<typeof bisectLeft<unknown>>) => {
			for (const search of searches) {
				expect(() => search<unknown>(...args)).toThrow(error);
			}
		},
	);
});
