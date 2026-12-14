import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { entries, FrozenSet, hash, isEqual } from "../../src/index.ts";

describe("FrozenSet", () => {
	it("treats a non-enumerable array element as undefined", () => {
		const source = Object.defineProperty(Array(1), 0, { value: 5 });
		expect([...new FrozenSet(source)]).toEqual([undefined]);
	});

	it.each(["local", "foreign"])(
		"reads only own enumerable indices of a %s native array",
		(realm) => {
			const source =
				realm === "local"
					? new Array<number>(2 ** 25)
					: (runInNewContext("Array(2 ** 25)") as number[]);
			const unreadable = {
				get: () => {
					throw new Error("read an ignored index");
				},
			};
			Object.setPrototypeOf(
				source,
				Object.create(Object.getPrototypeOf(source), {
					1: unreadable,
					800: unreadable,
				}),
			);
			Object.defineProperties(source, {
				0: { enumerable: true, get: () => 1 },
				2: unreadable,
				900: unreadable,
				999: { enumerable: true, get: () => 4 },
			});
			expect([...new FrozenSet(source)]).toEqual([1, undefined, 4]);
		},
	);

	it("holds the distinct items it was built from and is a Set", () => {
		const fs = new FrozenSet([1, 2, 2, 3]);
		expect(fs.size).toBe(3);
		expect([...fs]).toEqual([1, 2, 3]);
		expect(fs instanceof Set).toBe(true);
	});

	it("toStringTag is FrozenSet and lives on the prototype", () => {
		const fs = new FrozenSet([1]);
		expect(Object.prototype.toString.call(fs)).toBe("[object FrozenSet]");
		expect(Reflect.ownKeys(fs)).toEqual([]);
	});

	it("nullish iterable yields empty", () => {
		expect(new FrozenSet().size).toBe(0);
		expect(new FrozenSet(null).size).toBe(0);
	});

	it("rejects a non-iterable with TypeError", () => {
		expect(() => new FrozenSet(1 as never)).toThrow(TypeError);
		expect(
			() => new FrozenSet(JSON.parse('{"length":4294967295}') as never),
		).toThrow(TypeError);
	});

	it("mutators throw TypeError", () => {
		const fs = new FrozenSet([1, 2, 3]);
		expect(() => fs.add(4)).toThrow(new TypeError("FrozenSet is immutable"));
		expect(() => fs.delete(1)).toThrow(TypeError);
		expect(() => {
			fs.clear();
		}).toThrow(TypeError);
		expect([...fs]).toEqual([1, 2, 3]);
	});

	it("union returns a plain mutable Set", () => {
		const fs = new FrozenSet([1, 2, 3]);
		const u = fs.union(new Set([4]));
		expect(u).toBeInstanceOf(Set);
		expect(u).not.toBeInstanceOf(FrozenSet);
		expect(u.size).toBe(4);
		expect([...u].sort()).toEqual([1, 2, 3, 4]);
	});

	it("honors a custom array iterator, as new Set does", () => {
		class Custom extends Array<number> {
			override *[Symbol.iterator](): ArrayIterator<number> {
				yield 9;
			}
		}
		const custom = Custom.from([1, 2]);
		expect([...new FrozenSet(custom)]).toEqual([...new Set(custom)]);
	});

	it("builds a 2^32-1-length hole array as one undefined", () => {
		expect([...new FrozenSet(new Array(2 ** 32 - 1))]).toEqual([undefined]);
	});

	it("builds a sparse array as new Set does", () => {
		const shortGap: number[] = [1];
		shortGap[2] = 3;
		expect([...new FrozenSet(shortGap)]).toEqual([...new Set(shortGap)]);

		const longGap: number[] = [1];
		longGap[300] = 2;
		longGap[302] = 3;
		expect([...new FrozenSet(longGap)]).toEqual([...new Set(longGap)]);
	});

	it("inserts sparse proxy indices in numeric order", () => {
		const values: number[] = [];
		values[300] = 1;
		values[301] = 2;
		const proxy = new Proxy(values, {
			ownKeys: (target) => Reflect.ownKeys(target).reverse(),
		});
		expect([...new FrozenSet(proxy)]).toEqual([undefined, 1, 2]);
	});

	it("skips a sparse index deleted before its turn", () => {
		class Items extends Array<number> {}
		Object.defineProperty(Items.prototype, 301, { value: 9 });
		const values = new Items(303);
		Object.defineProperties(values, {
			300: {
				enumerable: true,
				get() {
					Reflect.deleteProperty(values, 301);
					return 1;
				},
			},
			301: { value: 2, enumerable: true, configurable: true },
			302: { value: 3, enumerable: true },
		});
		const set = new FrozenSet(values);
		expect([...set]).toEqual([undefined, 1, 3]);
		expect(set.has(9)).toBe(false);
	});

	it("uses intrinsic Set contents in traversal, equality and hashing", () => {
		const a = new FrozenSet(["admin"]);
		const b = new FrozenSet(["admin"]);
		expect(entries(a)).toEqual([["admin", "admin"]]);
		expect(isEqual(a, b)).toBe(true);
		expect(hash(a)).toBe(hash(b));
	});

	it("accepts any iterable", () => {
		const items = new Set(["a", "b"]);
		expect([...new FrozenSet(items)]).toEqual(["a", "b"]);
	});

	it("membership is SameValueZero", () => {
		const fs = new FrozenSet([NaN, -0]);
		expect(fs.has(NaN)).toBe(true);
		expect(fs.has(0)).toBe(true);
		expect(fs.size).toBe(2);
	});
});
