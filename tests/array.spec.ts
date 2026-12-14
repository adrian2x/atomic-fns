import { describe, expect, it } from "vitest";
import {
	chunk,
	differenceBy,
	differenceWith,
	intersectionBy,
	uniqWith,
	xorBy,
} from "../src/array/index.ts";
import { sparse } from "./sparse.ts";

describe("chunk", () => {
	it("creates independent arrays and preserves holes", () => {
		const xs = sparse(3, { 0: 1, 2: 2 });
		const chunks = chunk(xs, 2);
		expect(chunks).toStrictEqual([sparse(2, { 0: 1 }), [2]]);
		expect([...xs]).toEqual([1, undefined, 2]);
		expect(Object.keys(xs)).toEqual(["0", "2"]);
		expect(chunks[0]).not.toBe(xs);
	});

	it("preserves array species", () => {
		class Chunks extends Array<number> {}
		class Input extends Array<number> {}
		Object.defineProperty(Input, Symbol.species, { value: Chunks });

		const chunks = chunk(new Input(1, 2, 3), 2);
		expect(chunks).toStrictEqual([new Chunks(1, 2), Chunks.of(3)]);
	});

	it("returns string chunks for string inputs", () => {
		expect(chunk("abc" as never, 2)).toStrictEqual(["ab", "c"]);
	});

	it("returns typed array chunks for typed array inputs", () => {
		expect(chunk(new Uint16Array([1, 2, 3]) as never, 2)).toStrictEqual([
			new Uint16Array([1, 2]),
			new Uint16Array([3]),
		]);
	});

	it("splits into pieces of size, the last holding the rest", () => {
		expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
		expect(chunk([], 3)).toEqual([]);
	});

	it("refuses a size that is not a positive integer", () => {
		for (const size of [0, -1, 1.5, NaN, Infinity]) {
			expect(() => chunk([1], size)).toThrow(RangeError);
		}
	});

	it("refuses a huge sparse array instead of expanding its holes", () => {
		expect(() => chunk(sparse(2 ** 32 - 1, { 0: "x" }), 1)).toThrow(
			new RangeError("sparse array too large"),
		);
	});
});

describe("uniqWith", () => {
	it("uniqWith compares with the given function", () => {
		const a = { x: 1, y: 1 };
		expect(
			uniqWith([a, { x: 1, y: 2 }, { x: 2, y: 0 }], (p, q) => p.x === q.x),
		).toEqual([a, { x: 2, y: 0 }]);
	});

	it("uniqWith passes the element under test first and the kept element second", () => {
		expect(uniqWith(["ab", "a"], (a, b) => a.startsWith(b))).toEqual([
			"ab",
			"a",
		]);
		expect(uniqWith(["a", "ab"], (a, b) => a.startsWith(b))).toEqual(["a"]);
	});
});

describe("differenceBy", () => {
	it("drops duplicates within its first array", () => {
		expect(differenceBy([1.1, 1.9], [], Math.floor)).toEqual([1.1]);
	});
});

describe("xorBy", () => {
	it("calls the key function once per element", () => {
		let calls = 0;
		const floor = (n: number) => {
			calls += 1;
			return Math.floor(n);
		};
		expect(xorBy([2.1, 1.2], [2.3, 3.4], floor)).toEqual([1.2, 3.4]);
		expect(calls).toBe(4);
	});
});

describe("the By and With forms", () => {
	it("the By forms take the key function last", () => {
		expect(differenceBy([2.1, 1.2], [2.3], Math.floor)).toEqual([1.2]);
		expect(intersectionBy([2.1, 1.2], [2.3], Math.floor)).toEqual([2.1]);
	});

	it("differenceWith takes the equality function last", () => {
		const eq = (a: { x: number }, b: { x: number }) => a.x === b.x;
		expect(
			differenceWith([{ x: 1 }, { x: 2 }, { x: 2 }], [{ x: 1 }], eq),
		).toEqual([{ x: 2 }]);
		expect(
			differenceWith(
				[{ x: 1 }, { x: 2 }, { x: 3 }],
				[{ x: 1 }],
				[{ x: 3 }],
				eq,
			),
		).toEqual([{ x: 2 }]);
	});

	it("refuse a last argument that is not a function", () => {
		const message = "the last argument must be a key function, got object";
		expect(() => differenceBy([], [1] as never)).toThrow(
			new TypeError(message),
		);
		expect(() => intersectionBy([], [1] as never)).toThrow(
			new TypeError(message),
		);
		expect(() => xorBy([], [] as never)).toThrow(new TypeError(message));
		expect(() => differenceWith([], [] as never)).toThrow(
			new TypeError(
				"the last argument must be an equality function, got object",
			),
		);
	});
});

it("chunk ignores an overridden slice", () => {
	const xs = Object.assign([1, 2], { slice: () => [9] });
	expect(chunk(xs, 1)).toEqual([[1], [2]]);
});

it("chunk rejects non-numeric sizes with RangeError", () => {
	expect(() => chunk([1], "2" as never)).toThrow(RangeError);
	expect(() => chunk([1], null as never)).toThrow(RangeError);
});

it.each([["uniqWith", () => uniqWith([], "key" as never)]] as const)(
	"%s validates its callback on empty input",
	(_name, run) => {
		expect(run).toThrow(TypeError);
	},
);
