import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
	random,
	randomInt,
	sample,
	sampleSize,
	shuffle,
} from "../src/random/index.ts";
import { sparse } from "./sparse.ts";

const LAST_DRAW = 1 - 2 ** -53;
const fixed = (draw: number) => () => draw;

// Mulberry32: a seeded source with 32-bit precision.
const seeded = (seed: number) => {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
};

afterEach(() => {
	vi.restoreAllMocks();
});

describe("randomInt", () => {
	it("reaches both ends of the inclusive range", () => {
		expect(randomInt(1, 6, { random: fixed(0) })).toBe(1);
		expect(randomInt(1, 6, { random: fixed(0.5) })).toBe(4);
		expect(randomInt(1, 6, { random: fixed(0.99) })).toBe(6);
		expect(randomInt(3, 3)).toBe(3);
	});

	it("covers signed ranges and spans wider than 32 and 53 bits", () => {
		expect(randomInt(-2, 2, { random: fixed(0.5) })).toBe(0);
		expect(randomInt(0, 2 ** 40 - 1, { random: fixed(LAST_DRAW) })).toBe(
			2 ** 40 - 1,
		);
		expect(
			randomInt(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, {
				random: fixed(0),
			}),
		).toBe(Number.MIN_SAFE_INTEGER);
	});

	it("retries rejected draws and throws after 64 rejected candidates", () => {
		const retry = vi.fn(fixed(0)).mockReturnValueOnce(LAST_DRAW);
		expect(randomInt(0, 2, { random: retry })).toBe(0);
		const error = new RangeError(
			"Failed to draw an integer after 64 rejected candidates",
		);
		const rejected = vi.fn(fixed(LAST_DRAW));
		expect(() => randomInt(0, 2, { random: rejected })).toThrow(error);
		expect(rejected).toHaveBeenCalledTimes(64);
		expect(() =>
			randomInt(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1, {
				random: fixed(LAST_DRAW),
			}),
		).toThrow(error);
		expect(() => sample([1, 2, 3], { random: fixed(LAST_DRAW) })).toThrow(
			error,
		);
	});

	it("uses Math.random by default", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.5);
		expect(randomInt(1, 6)).toBe(4);
	});

	it("refuses bounds that are not ordered safe integers", () => {
		for (const [min, max] of [
			[1.5, 3],
			[0, Number.NaN],
			[0, 2 ** 53],
			[0, Number.POSITIVE_INFINITY],
		]) {
			expect(() => randomInt(min, max)).toThrow(
				new RangeError("min and max must be safe integers"),
			);
		}
		expect(() => randomInt(5, 4)).toThrow(new RangeError("max must be >= min"));
	});

	it("refuses bounds that are not numbers", () => {
		expect(() => randomInt("1" as never, 6)).toThrow(
			new TypeError("min and max must be numbers"),
		);
		expect(() => randomInt(1, null as never)).toThrow(
			new TypeError("min and max must be numbers"),
		);
	});
});

describe("the random source", () => {
	it("rejects a source that is not a function, before any draw", () => {
		const error = new TypeError("random must be a function");
		const notAFunction = 1 as never;
		expect(() => randomInt(0, 1, { random: notAFunction })).toThrow(error);
		expect(() => random(0, 1, { random: notAFunction })).toThrow(error);
		expect(() => sample([], { random: notAFunction })).toThrow(error);
		expect(() => sampleSize([1], 1, { random: notAFunction })).toThrow(error);
		expect(() => shuffle([1], { random: notAFunction })).toThrow(error);
	});

	it("rejects a draw outside [0, 1)", () => {
		const error = new RangeError("random must return a number in [0, 1)");
		expect(() => randomInt(1, 6, { random: fixed(6) })).toThrow(error);
		expect(() => randomInt(1, 6, { random: fixed(-0.1) })).toThrow(error);
		expect(() => sample([1, 2], { random: fixed(1) })).toThrow(error);
		expect(() =>
			random(0, 10, { float: true, random: fixed(Number.NaN) }),
		).toThrow(error);
	});

	it("rejects a draw that is not a number", () => {
		expect(() => shuffle([1, 2], { random: fixed("0.5" as never) })).toThrow(
			new TypeError("random must return a number"),
		);
	});
});

describe("random", () => {
	it("returns integers with both bounds included, as lodash does", () => {
		expect(random({ random: fixed(LAST_DRAW) })).toBe(1);
		expect(random({ random: fixed(0) })).toBe(0);
		expect(random(5, { random: fixed(0.99) })).toBe(5);
		expect(random(2, 4, { random: fixed(0.5) })).toBe(3);
	});

	it("returns a float in [min, max) for float bounds or the float option", () => {
		expect(random(1.5, 2.5, { random: fixed(0.5) })).toBe(2);
		expect(random(0, 1, { float: true, random: fixed(0.25) })).toBe(0.25);
		expect(random(4, { float: true, random: fixed(0.5) })).toBe(2);
		expect(
			random(1, 2, { float: true, random: fixed(LAST_DRAW) }),
		).toBeLessThan(2);
		expect(random(0.1, 0.3, { random: fixed(LAST_DRAW) })).toBeLessThan(0.3);
		expect(random(3, 3, { float: true })).toBe(3);
	});

	it("never falls below min for equal fractional bounds", () => {
		expect(
			random(0.1000004, 0.1000004, { float: true, random: fixed(0.3) }),
		).toBe(0.1000004);
	});

	it("stays finite across the widest float span", () => {
		const value = random(-Number.MAX_VALUE, Number.MAX_VALUE, {
			random: fixed(LAST_DRAW),
		});
		expect(value).toBeLessThan(Number.MAX_VALUE);
		expect(value).toBeGreaterThan(-Number.MAX_VALUE);
	});

	it("refuses bounds that are not finite or are reversed", () => {
		expect(() => random(5, 1)).toThrow(new RangeError("max must be >= min"));
		expect(() => random(-5)).toThrow(RangeError);
		expect(() => random(Number.NaN)).toThrow(
			new RangeError("min and max must be finite"),
		);
	});

	it("refuses bounds that are not numbers", () => {
		const error = new TypeError("min and max must be numbers");
		expect(() => random(5, "10" as never)).toThrow(error);
		expect(() => random(null as never, 5)).toThrow(error);
	});
});

describe("sample, sampleSize and shuffle shapes", () => {
	it("read every collection shape by its values", () => {
		const sorted = (xs: unknown[]) => xs.toSorted();
		expect(sorted(shuffle({ a: 1, b: 2 }))).toEqual([1, 2]);
		expect(sorted(shuffle(sparse(4, { 0: 1, 3: 4 })))).toEqual([1, 4]);
		expect(sorted(shuffle(new Uint8Array([3, 1, 2])))).toEqual([1, 2, 3]);
		expect(sorted(shuffle("a😀b"))).toEqual(["a", "b", "😀"]);
		expect(sorted(shuffle(new Map([["k", 1]])))).toEqual([1]);
		expect(sorted(shuffle(new Set([1, 2])))).toEqual([1, 2]);
		expect(
			sorted(
				shuffle(
					(function* () {
						yield 5;
						yield 6;
					})(),
				),
			),
		).toEqual([5, 6]);
		expect(shuffle(null)).toEqual([]);
		expect(shuffle(undefined)).toEqual([]);
		class Point {
			x = 1;
			y = 2;
		}
		expect(sorted(shuffle(new Point()))).toEqual([1, 2]);
	});

	it("type the values they return by the collection shape", () => {
		const map = new Map([["a", 1]]);
		expectTypeOf(sample(map)).toEqualTypeOf<number | undefined>();
		expectTypeOf(sampleSize(map, 1)).toEqualTypeOf<number[]>();
		expectTypeOf(shuffle(map)).toEqualTypeOf<number[]>();
		expectTypeOf(shuffle({ a: 1, b: "x" })).toEqualTypeOf<
			(string | number)[]
		>();
		expectTypeOf(sample("ab")).toEqualTypeOf<string | undefined>();
	});

	it("read primitives as empty, as the collection helpers do", () => {
		for (const value of [5, true, 1n, Symbol("x")]) {
			expect(shuffle(value as never)).toEqual([]);
			expect(sample(value as never)).toBeUndefined();
			expect(sampleSize(value as never, 1)).toEqual([]);
		}
	});
});

describe("sample", () => {
	it("reads only selected positions for single and small partial samples", () => {
		let read = false;
		const source = [1, 2, 3];
		Object.defineProperty(source, 2, {
			get() {
				read = true;
				return 3;
			},
		});
		expect(sample(source, { random: fixed(0) })).toBe(1);
		expect(sampleSize(source, 2, { random: fixed(0) })).toStrictEqual([1, 2]);
		expect(read).toBe(false);
	});

	it("draws one value, or undefined when there are none", () => {
		expect(sample([1, 2, 3], { random: fixed(0) })).toBe(1);
		expect(sample([1, 2, 3], { random: fixed(0.99) })).toBe(3);
		expect(sample("ab", { random: fixed(0.5) })).toBe("b");
		expect(sample([])).toBeUndefined();
		expect(sample({})).toBeUndefined();
	});
});

describe("sampleSize", () => {
	it("draws n values at distinct positions without changing the source", () => {
		const source = [1, 2, 3, 4, 5];
		expect(sampleSize(source, 3, { random: fixed(0.5) })).toStrictEqual([
			3, 4, 2,
		]);
		expect(source).toEqual([1, 2, 3, 4, 5]);
	});

	it("returns every value, shuffled, when n passes the size", () => {
		expect(sampleSize([1, 2, 3], 5, { random: fixed(0.5) })).toStrictEqual([
			2, 3, 1,
		]);
		expect(sampleSize(null, 2)).toEqual([]);
	});

	it("does not consume an iterator for an empty sample", () => {
		const source = [1].values();
		expect(sampleSize(source, 0)).toStrictEqual([]);
		expect(source.next().value).toBe(1);
	});

	it.each([
		["2", new TypeError("n must be a number")],
		[-1, new RangeError("n must be a non-negative safe integer")],
		[0, new TypeError("random must be a function")],
	])("validates n and options: %s", (n, error) => {
		expect(() =>
			sampleSize([1], n as number, { random: 1 as never }),
		).toThrowError(error);
	});

	it("keeps seeded draws from dense arrays unchanged", () => {
		const random = seeded(17);
		const source = [10, 20, 30, 40, 50];

		expect([
			sample([9], { random }),
			sampleSize([9], 1, { random }),
			sample(source, { random }),
			sampleSize(source, 3, { random }),
			sampleSize(source, 5, { random }),
			random(),
		]).toStrictEqual([
			9,
			[9],
			10,
			[30, 20, 10],
			[40, 30, 10, 20, 50],
			0.6833786198403686,
		]);
	});

	it("skips a hole encountered partway through a draw", () => {
		const source = sparse(5, { 0: 10, 1: 20, 2: 30, 4: 40 });
		const draws = [0, 0, 0.5, 0.75, 0, 0.5];
		let calls = 0;

		const result = sampleSize(source, 3, { random: () => draws[calls++] });

		expect(result).toStrictEqual([40, 20, 10]);
	});

	it.each([
		[sparse(4, {}), 5, []],
		[sparse(5, { 1: 10, 4: 20 }), 5, [10, 20]],
		[[7, 7, 7], 5, [7, 7, 7]],
	])("samples present positions up to n: %j", (source, n, expected) => {
		expect(sampleSize(source, n, { random: fixed(0) })).toStrictEqual(expected);
	});

	it.each(["non-enumerable", "inherited"] as const)(
		"skips %s array positions",
		(shape) => {
			const source = [10, 20, 30];
			if (shape === "non-enumerable")
				Object.defineProperty(source, 0, { enumerable: false });
			else {
				delete source[0];
				Object.setPrototypeOf(
					source,
					Object.assign(Object.create(Array.prototype), { 0: 10 }),
				);
			}

			expect(sample(source, { random: fixed(0) })).toBe(20);
			expect(sampleSize(source, 3, { random: fixed(0) })).toStrictEqual([
				20, 30,
			]);
		},
	);

	it("refuses an n that is not a non-negative integer", () => {
		for (const n of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(() => sampleSize([1, 2, 3], n)).toThrow(
				new RangeError("n must be a non-negative safe integer"),
			);
		}
	});
});

describe("sampling distribution", () => {
	it("gives every permutation of three values an even share", () => {
		const random = seeded(3);
		const counts = new Map<string, number>();
		for (let round = 0; round < 600; round++) {
			const key = shuffle([0, 1, 2], { random }).join("");
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}

		expect(counts.size).toBe(6);
		for (const count of counts.values()) {
			expect(count).toBeGreaterThan(70);
			expect(count).toBeLessThan(130);
		}
	});

	it("selects every position evenly for single and partial samples", () => {
		const random = seeded(5);
		const single = [0, 0, 0, 0, 0];
		const partial = [0, 0, 0, 0, 0];
		for (let round = 0; round < 500; round++) {
			single[sample([0, 1, 2, 3, 4], { random }) as number]++;
			for (const value of sampleSize([0, 1, 2, 3, 4], 2, { random }))
				partial[value]++;
		}

		for (const count of single) {
			expect(count).toBeGreaterThan(70);
			expect(count).toBeLessThan(130);
		}
		for (const count of partial) {
			expect(count).toBeGreaterThan(160);
			expect(count).toBeLessThan(240);
		}
	});

	it.each([1, 4, 5, 6, 8])(
		"draws the same seeded values from an array and its iterator for n = %i",
		(n) => {
			const values = [10, 20, 30, 40, 50, 60, 70, 80, 90];
			const fromArray = sampleSize(values, n, { random: seeded(11) });
			const fromIterator = sampleSize(values.values(), n, {
				random: seeded(11),
			});

			expect(fromArray).toStrictEqual(fromIterator);
			expect(new Set(fromArray).size).toBe(n);
		},
	);

	it("keeps undefined values at present positions", () => {
		expect(
			sampleSize([undefined, 1, undefined], 3, { random: fixed(0) }),
		).toStrictEqual([undefined, 1, undefined]);
		expect(sample([undefined, 1], { random: fixed(0) })).toBeUndefined();
	});
});

describe("shuffle", () => {
	it("returns a new array without changing the source", () => {
		const source = [1, 2, 3];
		const shuffled = shuffle(source, { random: fixed(0.5) });
		expect(shuffled).not.toBe(source);
		expect(source).toEqual([1, 2, 3]);
		expect(shuffled).toStrictEqual([2, 3, 1]);
	});
});
