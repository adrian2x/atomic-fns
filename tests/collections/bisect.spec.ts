import { describe, expect, it } from "vitest";
import {
	binarySearch,
	bisect,
	bisectLeft,
	bisectRight,
	insort,
	insortLeft,
} from "../../src/collections/index.ts";

const searches = [
	["bisectLeft", bisectLeft],
	["bisectRight", bisectRight],
	["binarySearch", binarySearch],
	["insort", insort],
	["insortLeft", insortLeft],
] as const;

describe("bisect", () => {
	it.each(searches)(
		"%s validates default-order probes when the search is empty",
		(_, search) => {
			const items: unknown[] = [];
			expect(() => search(items, NaN)).toThrow(RangeError);
			expect(() => search(items, null)).toThrow(TypeError);
			expect(items).toEqual([]);
			expect(() => search([1], NaN, undefined, 0, 0)).toThrow(RangeError);
		},
	);

	it("locates insertion points before and after runs of equal values", () => {
		for (const [items, probe, left, right] of [
			[[], 0, 0, 0],
			[[1], 0, 0, 0],
			[[1, 2, 2, 4], 2, 1, 3],
			[[1, 2, 2, 4], 3, 3, 3],
			[[2, 2], 2, 0, 2],
			[[1, 2], 3, 2, 2],
			[new Float64Array([0.5, 1.5, 2.5]), 2, 2, 2],
		] as const) {
			expect(bisectLeft<number>(items, probe)).toBe(left);
			expect(bisectRight<number>(items, probe)).toBe(right);
			expect(bisect<number>(items, probe)).toBe(right);
		}
	});

	it("takes a comparator, then lo and hi", () => {
		const desc = [9, 7, 7, 3];
		const byDesc = (a: number, b: number): number => b - a;
		expect(bisectLeft(desc, 7, byDesc)).toBe(1);
		expect(bisectRight(desc, 7, byDesc)).toBe(3);
		expect(bisectLeft([1, 2, 3, 4], 4, undefined, 1, 2)).toBe(2);
		expect(bisectLeft([1, 2, 3, 4], 1, undefined, 2, 3)).toBe(2);
		const rows = [{ n: 1 }, { n: 3 }];
		expect(bisectLeft(rows, { n: 2 }, (a, b) => a.n - b.n)).toBe(1);
	});

	it("orders strings by code unit and bigints exactly against numbers by default", () => {
		expect(bisectLeft(["a", "b", "d"], "c")).toBe(2);
		expect(bisectLeft(["Z", "a"], "b")).toBe(2);
		expect(bisectLeft([1, 2n, 3], 2)).toBe(1);
		expect(bisectRight([1, 2n, 3], 2)).toBe(2);
		expect(bisectLeft([2 ** 53, 2n ** 53n + 1n], 2n ** 53n + 1n)).toBe(1);
	});

	it("asks for a comparator instead of guessing an order", () => {
		expect(() => bisect([{ a: 1 }], { a: 2 })).toThrow(TypeError);
		expect(() => bisect([1], "1" as unknown as number)).toThrow(TypeError);
		expect(() => bisect([1, 2], NaN)).toThrow(RangeError);
		expect(() => bisect([null], null)).toThrow(/pass a comparator/);
	});

	it("clamps hi and validates bounds without mutating the input", () => {
		const arr = [1, 2, 3];
		expect(bisect(arr, 2, undefined, 0, 100)).toBe(2);
		expect(bisectLeft(arr, 2, undefined, 0, 100)).toBe(1);
		expect(bisect(arr, 2, undefined, 0, Infinity)).toBe(2);
		expect(bisect(arr, 2, undefined, 0, -Infinity)).toBe(0);
		for (const [, search] of searches) {
			const items = [1, 2, 3];
			expect(() => search(items, 2, undefined, -1)).toThrow(RangeError);
			expect(() => search(items, 2, undefined, NaN, NaN)).toThrow(
				new TypeError("lo must be an integer"),
			);
			expect(() => search(items, 2, undefined, 0, 1.5)).toThrow(TypeError);
			expect(items).toEqual([1, 2, 3]);
		}
		for (const bound of ["1", null, {}, [], 1.5, NaN] as number[]) {
			expect(() => bisect([1], 1, undefined, bound)).toThrow(TypeError);
			expect(() => bisect([1], 1, undefined, 0, bound)).toThrow(TypeError);
		}
		expect(() => bisect([1], 1, undefined, Infinity)).toThrow(TypeError);
	});

	it("rejects array-like lengths outside the non-negative safe integers", () => {
		for (const search of [bisectLeft, bisectRight, binarySearch]) {
			for (const length of [
				Infinity,
				NaN,
				2.5,
				"5",
				undefined,
			] as unknown as number[]) {
				expect(() => search({ length }, 1)).toThrow(TypeError);
			}
			for (const length of [-1, 2 ** 53]) {
				expect(() => search({ length }, 1)).toThrow(RangeError);
			}
		}
	});

	it("inserts in place, choosing the correct side of equal values", () => {
		for (const insert of [insort, insortLeft]) {
			const items: number[] = [];
			expect(insert(items, 3)).toBe(items);
			insert(items, 1);
			insert(items, 2);
			expect(items).toEqual([1, 2, 3]);
			const sparse = new Array<number>(2);
			insert(sparse, 1, (a, b) => (a ?? 0) - (b ?? 0));
			expect(sparse).toHaveLength(3);
			expect(sparse[2]).toBe(1);
		}
		const a = { n: 1 };
		const b = { n: 1 };
		const byN = (x: { n: number }, y: { n: number }): number => x.n - y.n;
		const result = insort([a], b, byN);
		expect(result.length).toBe(2);
		expect(result[0]).toBe(a);
		expect(result[1]).toBe(b);
		expect(insortLeft([a], b, byN)[0]).toBe(b);
		const one = { n: 1 };
		const twoA = { n: 2 };
		const twoB = { n: 2 };
		const three = { n: 3 };
		const inserted = { n: 2 };
		for (const insert of [insort, insortLeft]) {
			const bounded = [one, twoA, twoB, three];
			expect(insert(bounded, inserted, byN, 2, 2)).toBe(bounded);
			expect(bounded).toHaveLength(5);
			expect(bounded[0]).toBe(one);
			expect(bounded[1]).toBe(twoA);
			expect(bounded[2]).toBe(inserted);
			expect(bounded[3]).toBe(twoB);
			expect(bounded[4]).toBe(three);
		}
	});

	it("binarySearch encodes a miss as -(insertion index) - 1", () => {
		const arr = [1, 3, 5, 7];
		expect(binarySearch(arr, 3)).toBe(1);
		expect(binarySearch(arr, 1)).toBe(0);
		expect(binarySearch(arr, 7)).toBe(3);
		expect(binarySearch(arr, 0)).toBe(-1);
		expect(binarySearch(arr, 2)).toBe(-2);
		expect(binarySearch(arr, 8)).toBe(-5);
		expect(-binarySearch(arr, 4) - 1).toBe(bisectLeft(arr, 4));
		expect(binarySearch(arr, 5, undefined, 0, 2)).toBe(-3);
	});
});
