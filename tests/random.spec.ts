import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { sample, sampleSize, shuffle } from "../src/random/index.ts";
import { sparse } from "./sparse.ts";

/** Seeded 32-bit generator (mulberry32), so distribution checks are replayable. */
function seededUint32(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return (t ^ (t >>> 14)) >>> 0;
	};
}

/** Seeded 53-bit stand-in for `Math.random`. */
function seeded53(seed: number): () => number {
	const next32 = seededUint32(seed);
	return () => ((next32() >>> 5) * 2 ** 26 + (next32() >>> 6)) / 2 ** 53;
}

/** Seeded source with 32 bits of precision, the usual shape of a seeded generator. */
function seeded32(seed: number): () => number {
	const next32 = seededUint32(seed);
	return () => next32() / 2 ** 32;
}

const LAST_DRAW = 1 - 2 ** -53;
const fixed = (draw: number) => () => draw;

afterEach(() => {
	vi.restoreAllMocks();
});

describe("the random source", () => {
	it("rejects a source that is not a function, before any draw", () => {
		const error = new TypeError("random must be a function");
		const notAFunction = 1 as never;
		expect(() => sample([], { random: notAFunction })).toThrow(error);
		expect(() => sampleSize([1], 1, { random: notAFunction })).toThrow(error);
		expect(() => shuffle([1], { random: notAFunction })).toThrow(error);
	});

	it.each([-0.1, 1, Number.NaN])(
		"rejects an out-of-range draw of %s",
		(draw) => {
			const error = new RangeError("random must return a number in [0, 1)");
			expect(() => sample([1, 2], { random: fixed(draw) })).toThrow(error);
		},
	);

	it("rejects a draw that is not a number", () => {
		expect(() => shuffle([1, 2], { random: fixed("0.5" as never) })).toThrow(
			new TypeError("random must return a number"),
		);
	});
});

describe("sample, sampleSize and shuffle shapes", () => {
	class Point {
		x = 2;
		y = 1;
	}

	it.each([
		["dense array", [2, 1], [2, 1]],
		["sparse array", sparse(4, { 0: 2, 3: 1 }), [2, 1]],
		["empty array", [], []],
		["typed array", new Uint8Array([3, 1, 2]), [3, 1, 2]],
		["buffer", new ArrayBuffer(2), []],
		["string", "😀ab", ["😀", "a", "b"]],
		["empty string", "", []],
		[
			"map",
			new Map([
				["k", 2],
				["j", 1],
			]),
			[2, 1],
		],
		["set", new Set([2, 1]), [2, 1]],
		["record", { a: 2, b: 1 }, [2, 1]],
		[
			"null-prototype record",
			Object.assign(Object.create(null), { a: 2 }) as object,
			[2],
		],
		["empty record", {}, []],
		["class instance", new Point(), [2, 1]],
		["date", new Date(0), []],
		["regular expression", /a/, []],
		["function", Object.assign(() => 0, { a: 2 }), [2]],
		["promise", Promise.resolve(2), []],
		["null", null, []],
		["undefined", undefined, []],
	] as const)("reads a %s by its values", (_shape, collection, values) => {
		const options = { random: fixed(0) };
		expect(sample(collection, options)).toBe(values.at(0));
		expect(sampleSize(collection, 2, options)).toStrictEqual(
			values.slice(0, 2),
		);
		expect(shuffle(collection, options)).toStrictEqual(values);
	});

	it("reads iterable values and consumes a one-shot iterator", () => {
		function* items() {
			yield 2;
			yield 1;
		}
		const options = { random: fixed(0.5) };
		expect(sample({ [Symbol.iterator]: items }, options)).toBe(1);
		expect(sampleSize(items(), 2, options)).toStrictEqual([1, 2]);
		const iterator = items();
		expect(shuffle(iterator, options)).toStrictEqual([1, 2]);
		expect(shuffle(iterator, options)).toStrictEqual([]);
	});

	it("type the values they return by the collection shape", () => {
		const map = new Map([["a", 1]]);
		type MapValue = number | [string, number];
		expectTypeOf(sample(map)).toEqualTypeOf<MapValue | undefined>();
		expectTypeOf(sampleSize(map, 1)).toEqualTypeOf<MapValue[]>();
		expectTypeOf(shuffle(map)).toEqualTypeOf<MapValue[]>();
		expectTypeOf(shuffle({ a: 1, b: "x" })).toEqualTypeOf<
			(string | number)[]
		>();
		expectTypeOf(sample("ab")).toEqualTypeOf<string | undefined>();
	});

	it("read a huge sparse array through its own keys", () => {
		const sparse: number[] = [];
		sparse[2 ** 32 - 2] = 7;
		sparse[5] = 1;
		expect(shuffle(sparse).toSorted()).toEqual([1, 7]);
		expect(sample(sparse, { random: fixed(0) })).toBe(1);
	});

	it("read primitives as empty, as the collection helpers do", () => {
		for (const value of [5, -0, Number.NaN, Infinity, true, 1n, Symbol("x")]) {
			expect(shuffle(value as never)).toEqual([]);
			expect(sample(value as never)).toBeUndefined();
			expect(sampleSize(value as never, 1)).toEqual([]);
		}
	});
});

describe("sample", () => {
	it("reads only the element it returns", () => {
		const reads = [0, 0, 0, 0];
		const source = reads.map((_, i) => i);
		for (const i of source) {
			Object.defineProperty(source, i, {
				get: () => {
					reads[i]++;
					return i;
				},
			});
		}

		const result = sample(source, { random: fixed(0.75) });

		expect(result).toBe(3);
		expect(reads).toStrictEqual([0, 0, 0, 1]);
	});

	it("uses Math.random by default", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.5);
		expect(sample([1, 2, 3])).toBe(2);
	});

	it("retries rejected candidates and uses the last position on exhaustion", () => {
		const draws = [LAST_DRAW, 0].values();
		expect(
			sample([1, 2, 3], { random: () => draws.next().value ?? LAST_DRAW }),
		).toBe(1);
		expect(sample([1, 2, 3], { random: fixed(LAST_DRAW) })).toBe(3);
	});

	it("gives every position the same chance", () => {
		const random = seeded53(3);
		const counts = { a: 0, b: 0, c: 0 };
		for (let i = 0; i < 30_000; i++)
			counts[
				sample(["a", "b", "c"] as const, { random }) as keyof typeof counts
			]++;
		for (const count of Object.values(counts))
			expect(Math.abs(count / 30_000 - 1 / 3)).toBeLessThan(0.02);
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
	});

	it.each(["array", "object", "iterable"] as const)(
		"reads nothing for an n of 0: %s",
		(shape) => {
			let reads = 0;
			const collections = {
				array: () => [1],
				object: () => ({ a: 1 }),
				iterable: () => ({
					*[Symbol.iterator]() {
						reads++;
						yield 1;
					},
				}),
			};
			const collection = collections[shape]();
			if (shape !== "iterable") {
				Object.defineProperty(collection, shape === "array" ? 0 : "a", {
					get: () => ++reads,
				});
			}

			const result = sampleSize(collection, 0, {
				random: () => {
					throw new Error("unexpected draw");
				},
			});

			expect(result).toStrictEqual([]);
			expect(reads).toBe(0);
		},
	);

	it.each([
		["2", new TypeError("n must be a number")],
		[-1, new RangeError("n must be a non-negative safe integer")],
		[0, new TypeError("random must be a function")],
	])("validates n and options before reading: %s", (n, error) => {
		const source = {
			get a() {
				throw new Error("unexpected read");
			},
		};

		expect(() =>
			sampleSize(source, n as number, { random: 1 as never }),
		).toThrowError(error);
	});

	it("reads only accepted positions once", () => {
		const reads = [0, 0, 0, 0];
		const source = reads.map((_, i) => i);
		for (const i of source) {
			Object.defineProperty(source, i, {
				get: () => {
					reads[i]++;
					return i;
				},
			});
		}

		const result = sampleSize(source, 2, { random: fixed(0.5) });

		expect(result).toStrictEqual([2, 0]);
		expect(reads).toStrictEqual([1, 0, 1, 0]);
	});

	it("keeps seeded draws from dense arrays unchanged", () => {
		const rng = seeded32(17);
		const source = [10, 20, 30, 40, 50];

		expect([
			sample([9], { random: rng }),
			sampleSize([9], 1, { random: rng }),
			sample(source, { random: rng }),
			sampleSize(source, 3, { random: rng }),
			sampleSize(source, 5, { random: rng }),
			rng(),
		]).toStrictEqual([
			9,
			[9],
			10,
			[30, 20, 10],
			[40, 30, 10, 20, 50],
			0.6833786198403686,
		]);
	});

	it("restarts the whole draw on a late hole before reading values", () => {
		const source = sparse(5, { 0: 10, 1: 20, 2: 30, 4: 40 });
		let reads = 0;
		Object.defineProperty(source, 0, {
			get: () => {
				reads++;
				return 10;
			},
		});
		const draws = [0, 0, 0.5, 0.75, 0, 0.5];
		let calls = 0;

		const result = sampleSize(source, 3, { random: () => draws[calls++] });

		expect(result).toStrictEqual([40, 20, 10]);
		expect(new Set(result).size).toBe(3);
		expect(calls).toBe(6);
		expect(reads).toBe(1);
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

	it("gives every ordered sparse pair the same chance", () => {
		const source = sparse(5, { 0: "a", 2: "b", 4: "c" });
		const random = seeded53(23);
		const counts = new Map<string, number>();
		for (let i = 0; i < 30_000; i++) {
			const key = sampleSize(source, 2, { random }).join();
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}

		expect([...counts.keys()].sort()).toStrictEqual([
			"a,b",
			"a,c",
			"b,a",
			"b,c",
			"c,a",
			"c,b",
		]);
		for (const count of counts.values())
			expect(Math.abs(count / 30_000 - 1 / 6)).toBeLessThan(0.02);
	});

	it("refuses an n that is not a non-negative integer", () => {
		for (const n of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(() => sampleSize([1, 2, 3], n)).toThrow(
				new RangeError("n must be a non-negative safe integer"),
			);
		}
	});
});

describe("shuffle", () => {
	it("returns a new array without changing the source", () => {
		const source = [1, 2, 3];
		const shuffled = shuffle(source);
		expect(shuffled).not.toBe(source);
		expect(source).toEqual([1, 2, 3]);
		expect(shuffled.toSorted()).toEqual([1, 2, 3]);
	});

	it("gives every permutation the same chance", () => {
		const random = seeded53(11);
		const counts = new Map<string, number>();
		for (let i = 0; i < 60_000; i++) {
			const key = shuffle([1, 2, 3], { random }).join();
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}
		expect(counts.size).toBe(6);
		for (const count of counts.values())
			expect(Math.abs(count / 60_000 - 1 / 6)).toBeLessThan(0.01);
	});
});
