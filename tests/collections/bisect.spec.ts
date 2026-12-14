import { describe, expect, it } from "vitest";
import {
	binarySearch,
	bisectLeft,
	bisectRight,
} from "../../src/collections/index.ts";

function* sortedArrays(maxLen: number, maxVal: number): Generator<number[]> {
	yield [];
	function* combos(
		len: number,
		start: number,
		prefix: number[],
	): Generator<number[]> {
		if (prefix.length === len) {
			yield prefix.slice();
			return;
		}
		for (let v = start; v <= maxVal; v++) {
			prefix.push(v);
			yield* combos(len, v, prefix);
			prefix.pop();
		}
	}
	for (let len = 1; len <= maxLen; len++) {
		yield* combos(len, 0, []);
	}
}

/** A comparator that stops a search that would never end. */
function bounded(
	result: (x: number, y: number) => number,
): (x: number, y: number) => number {
	let calls = 0;
	return (x, y) => {
		calls++;
		if (calls > 64) throw new Error("the search did not end");
		return result(x, y);
	};
}

const ascending = (x: number, y: number): number => x - y;

describe("bisect", () => {
	it.each([
		["bisectLeft", bisectLeft],
		["bisectRight", bisectRight],
		["binarySearch", binarySearch],
	] as const)(
		"%s validates default-order probes when the search is empty",
		(_, search) => {
			const items: unknown[] = [];
			expect(() => search(items, NaN)).toThrow(RangeError);
			expect(() => search(items, null)).toThrow(TypeError);
			expect(items).toEqual([]);
			expect(() => search([1], NaN, undefined, 0, 0)).toThrow(RangeError);
		},
	);

	it("matches Python bisect_left and bisect_right on every small sorted array", () => {
		for (const arr of sortedArrays(7, 2)) {
			for (let x = -1; x <= 3; x++) {
				expect(bisectRight(arr, x)).toBe(arr.filter((v) => v <= x).length);
				expect(bisectLeft(arr, x)).toBe(arr.filter((v) => v < x).length);
			}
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
		expect(() => bisectRight([{ a: 1 }], { a: 2 })).toThrow(TypeError);
		expect(() => bisectRight([1], "1" as unknown as number)).toThrow(TypeError);
		expect(() => bisectRight([1, 2], NaN)).toThrow(RangeError);
		expect(() => bisectRight([null], null)).toThrow(/pass a comparator/);
	});

	it("clamps hi to the length and rejects a negative lo", () => {
		const arr = [1, 2, 3];
		expect(bisectRight(arr, 2, undefined, 0, 100)).toBe(2);
		expect(bisectLeft(arr, 2, undefined, 0, 100)).toBe(1);
		expect(bisectRight(arr, 2, undefined, 0, Infinity)).toBe(2);
		expect(bisectRight(arr, 2, undefined, 0, -Infinity)).toBe(0);
		expect(() => bisectRight(arr, 1, undefined, -1)).toThrow(RangeError);
		expect(() => bisectLeft(arr, 1, undefined, -1)).toThrow(RangeError);
	});

	it("rejects bounds that are not integers, as Python does", () => {
		const arr = [1, 2, 3, 4, 5];
		const notIntegers = ["1", NaN, 1.5, null, {}, Infinity] as number[];
		for (const lo of notIntegers) {
			const message = new TypeError("lo must be an integer");
			expect(() => bisectRight(arr, 3, bounded(ascending), lo)).toThrow(
				message,
			);
			expect(() => bisectLeft(arr, 3, bounded(ascending), lo)).toThrow(message);
			expect(() => binarySearch(arr, 3, bounded(ascending), lo)).toThrow(
				message,
			);
		}
		let valueOfCalls = 0;
		const infinityObject = {
			valueOf(): number {
				valueOfCalls++;
				return Infinity;
			},
		};
		for (const hi of [
			"3",
			NaN,
			2.5,
			{},
			null,
			"Infinity",
			[Infinity],
			infinityObject,
		] as number[]) {
			const message = new TypeError("hi must be an integer");
			expect(() => bisectRight(arr, 3, undefined, 0, hi)).toThrow(message);
			expect(() => binarySearch(arr, 3, undefined, 0, hi)).toThrow(message);
		}
		expect(valueOfCalls).toBe(0);
	});

	it("checks lo before hi in every function", () => {
		const arr = [1, 2, 3];
		const message = new TypeError("lo must be an integer");
		expect(() => bisectRight(arr, 2, undefined, NaN, NaN)).toThrow(message);
		expect(() => bisectLeft(arr, 2, undefined, NaN, NaN)).toThrow(message);
		expect(() => binarySearch(arr, 2, undefined, NaN, NaN)).toThrow(message);
	});

	it("rejects array-likes whose length is not a non-negative safe integer", () => {
		const notIntegers = [
			Infinity,
			NaN,
			2.5,
			"5",
			undefined,
		] as unknown as number[];
		for (const length of notIntegers) {
			const message = new TypeError("array length must be an integer");
			const arrayLike = { length } as ArrayLike<number>;
			expect(() => bisectLeft(arrayLike, 1, bounded(ascending))).toThrow(
				message,
			);
			expect(() => bisectRight(arrayLike, 1, bounded(ascending))).toThrow(
				message,
			);
			expect(() => binarySearch(arrayLike, 1, bounded(ascending))).toThrow(
				message,
			);
		}
		for (const length of [-1, 2 ** 53, 2 ** 53 + 2]) {
			const message = new RangeError(
				"array length must be a non-negative safe integer",
			);
			const arrayLike = { length } as ArrayLike<number>;
			expect(() => bisectLeft(arrayLike, 1, bounded(ascending))).toThrow(
				message,
			);
			expect(() => bisectRight(arrayLike, 1, bounded(ascending))).toThrow(
				message,
			);
			expect(() => binarySearch(arrayLike, 1, bounded(ascending))).toThrow(
				message,
			);
		}
	});

	it("ends on array-likes as long as the largest safe integer", () => {
		const longest = { length: Number.MAX_SAFE_INTEGER } as ArrayLike<number>;
		const relational = (x: number, y: number): number =>
			x > y ? 1 : x < y ? -1 : 0;
		expect(
			bisectRight(
				longest,
				5,
				bounded(() => 1),
			),
		).toBe(Number.MAX_SAFE_INTEGER);
		expect(
			bisectLeft(
				longest,
				5,
				bounded(() => -1),
			),
		).toBe(Number.MAX_SAFE_INTEGER);
		expect(bisectRight(longest, 5, bounded(relational))).toBe(
			Number.MAX_SAFE_INTEGER,
		);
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

	it("finds the midpoint of arrays past 2^31 elements", () => {
		const huge = new Array<number>(2 ** 32 - 1);
		expect(
			bisectLeft(
				huge,
				5,
				bounded(() => -1),
			),
		).toBe(2 ** 32 - 1);
		expect(
			bisectRight(
				huge,
				5,
				bounded(() => 1),
			),
		).toBe(2 ** 32 - 1);
	});

	it("works on typed arrays", () => {
		expect(bisectLeft(new Float64Array([0.5, 1.5, 2.5]), 2)).toBe(2);
	});
});
