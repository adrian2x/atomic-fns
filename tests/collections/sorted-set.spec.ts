import { describe, expect, it } from "vitest";
import { SortedSet } from "../../src/collections/index.ts";
import {
	createSetMap,
	insertIfAbsent,
} from "../../src/collections/sorted-map.ts";
import { undefinedLast } from "../undefinedLast.ts";
import { checkSortedMap } from "./sorted-map-invariants.ts";

describe("SortedSet", () => {
	it("isolates writes to a set and its clone", () => {
		const original = new SortedSet([1, 2]);
		const copy = original.clone();
		original.delete(1);
		expect([...copy]).toEqual([1, 2]);
		copy.add(3);
		expect(original.has(3)).toBe(false);
		const empty = new SortedSet<number>();
		const other = empty.clone();
		expect(other.size).toBe(0);
		other.add(1);
		expect(empty.size).toBe(0);
	});

	it("clones into a base set and preserves comparator order", () => {
		class Descending extends SortedSet<number> {}
		const set = new Descending([1, 2], (a, b) => b - a);
		const copy = set.clone();
		expect(copy.constructor).toBe(SortedSet);
		expect([...set]).toEqual([2, 1]);
		expect([...copy]).toEqual([2, 1]);
		expect([...copy.add(3)]).toEqual([3, 2, 1]);
	});

	it("keeps the first representative and removes by comparator equality", () => {
		const first = { id: 1 };
		const set = new SortedSet(
			[first, { id: 1 }, { id: 2 }],
			(a, b) => a.id - b.id,
		);
		const copy = set.clone();
		expect(copy.first()).toBe(first);
		expect(copy.removeRange({ id: 1 }, { id: 2 })).toBe(1);
		expect(copy.size).toBe(1);
		expect(set.first()).toBe(first);
	});

	it("removes a half-open range unless inclusiveEnd is true", () => {
		const set = new SortedSet([1, 2, 3]);
		const copy = set.clone();
		expect(set.removeRange(2, 2)).toBe(0);
		expect(set.removeRange(1, 3)).toBe(2);
		expect([...set]).toEqual([3]);
		expect(copy.removeRange(1, 3, { inclusiveEnd: true })).toBe(3);
		expect(copy.size).toBe(0);
		expect(set.removeRange(3, 3, { inclusiveEnd: 1 as never })).toBe(0);
		expect(() => set.removeRange(NaN, 3)).toThrow(RangeError);
		expect(() => set.removeRange(1, 3, null as never)).toThrow(TypeError);
	});

	it("removes nothing when the bounds are reversed", () => {
		const set = new SortedSet([1, 2, 3]);
		expect(set.removeRange(3, 1)).toBe(0);
		expect([...set]).toEqual([1, 2, 3]);
	});

	it("validates removeRange bounds even on an empty set", () => {
		const set = new SortedSet();
		expect(set.removeRange(1, 3)).toBe(0);
		expect(() => set.removeRange(NaN, 3)).toThrow(RangeError);
		expect(() => set.removeRange(NaN, 3n)).toThrow(RangeError);
		expect(() => set.removeRange(NaN, "3")).toThrow(TypeError);
	});

	it("preserves values when an end-bound comparison fails", () => {
		let removing = false;
		const set = new SortedSet([1, 2, 3], (a, b) => {
			if (removing && a === 2 && b === 3) throw new Error("comparison failed");
			return a - b;
		});
		removing = true;
		expect(() => set.removeRange(1, 3)).toThrow("comparison failed");
		expect(set.size).toBe(3);
		expect([...set]).toEqual([1, 2, 3]);
	});

	it("aborts removeRange when the comparator inserts into the set", () => {
		let removing = false;
		const original = new SortedSet([1, 2, 3], (a, b) => {
			if (removing && a === 2 && b === 1) {
				removing = false;
				set.add(0);
			}
			return a - b;
		});
		const set = original.clone();
		removing = true;
		expect(() => set.removeRange(1, 3)).toThrow(TypeError);
		expect(set.size).toBe(4);
		expect([...set]).toEqual([0, 1, 2, 3]);
		expect([...original]).toEqual([1, 2, 3]);
	});

	it("drops large spans in descending order while keeping its clone independent", () => {
		const size = 8192;
		const values = Array.from({ length: size }, (_, i) => size - 1 - i);
		let calls = 0;
		const source = new SortedSet(values, (a, b) => {
			calls++;
			return b - a;
		});
		const set = source.clone();
		calls = 0;
		expect(set.removeRange(size - 2, 2, { inclusiveEnd: true })).toBe(size - 3);
		expect(calls).toBeLessThan(80);
		expect([...set]).toEqual([size - 1, 1, 0]);
		expect(set.rank(1)).toBe(1);
		expect(set.at(-1)).toBe(0);
		expect(set.removeRange(size - 1, -0, { inclusiveEnd: true })).toBe(3);
		expect([...set.add(-0)]).toEqual([0]);
		expect([...source]).toEqual(values);
	});

	it("treats signed zeros as one value in probes and bounds", () => {
		const s = new SortedSet([-0], (a, b) =>
			a === 0 && b === 0
				? Number(Object.is(b, -0)) - Number(Object.is(a, -0))
				: a - b,
		);
		expect(s.first()).toBe(0);
		expect(s.has(-0)).toBe(true);
		expect(s.valuesBetween(0, -0, { inclusiveEnd: true })).toEqual([0]);
		expect(s.rank(-0)).toBe(0);
		expect(s.delete(-0)).toBe(true);
		expect(s.delete(0)).toBe(false);
	});

	it("validates empty probes and ordered operations with a strict comparator", () => {
		function compare(this: undefined, a: number, b: number) {
			expect(this).toBeUndefined();
			if (Object.is(a, -0) || Object.is(b, -0))
				throw new Error("negative zero");
			return a - b;
		}
		const empty = new SortedSet([], compare);
		expect(empty.has(-0)).toBe(false);
		expect(empty.delete(-0)).toBe(false);
		expect(empty.rank(-0)).toBe(0);
		expect(empty.floor(-0)).toBeUndefined();
		expect(() => empty.add(NaN)).toThrow(
			"comparator must return a finite number",
		);
		expect(empty.size).toBe(0);
		expect(empty.add(-0).first()).toBe(0);

		const s = new SortedSet([1, -0, -1, 0], compare);
		expect(s.add(-0).size).toBe(3);
		expect(s.lower(-0)).toBe(-1);
		expect(s.higher(-0)).toBe(1);
		expect(s.floor(-0)).toBe(0);
		expect(s.ceiling(-0)).toBe(0);
		expect(s.valuesBetween(-1, -0)).toEqual([-1]);
		const copy = s.clone();
		expect(copy.removeRange(-0, 0, { inclusiveEnd: true })).toBe(1);
		expect(copy.valuesDescending().toArray()).toEqual([1, -1]);
		expect(s.valuesDescending().toArray()).toEqual([1, 0, -1]);
	});

	it("validates default-order range bounds with a zero limit", () => {
		const s = new SortedSet<unknown>([1]);
		expect(() => s.valuesBetween(NaN, 1, { limit: 0 })).toThrow(RangeError);
		expect(() => s.valuesBetween(1, null, { limit: 0 })).toThrow(TypeError);
		expect(s.valuesBetween(1, 2, { limit: 0 })).toEqual([]);
	});

	it("validates empty default-order probes", () => {
		const s = new SortedSet<unknown>();
		expect(() => s.has(NaN)).toThrow(RangeError);
		expect(() => s.rank(NaN)).toThrow(RangeError);
		expect(() => s.has(null)).toThrow(TypeError);
	});

	it("validates empty custom-order probes", () => {
		const rejected = new Error("comparator only orders numbers");
		const custom = new SortedSet<number | object>([], (a, b) => {
			if (typeof a !== "number" || typeof b !== "number") throw rejected;
			return a - b;
		});
		for (const method of [
			"has",
			"delete",
			"rank",
			"lower",
			"higher",
			"floor",
			"ceiling",
		] as const) {
			expect(() => custom[method]({})).toThrow(rejected);
		}
		expect(custom.has(1)).toBe(false);
		expect(custom.rank(1)).toBe(0);
		expect(custom.size).toBe(0);
	});

	it("validates the comparator before reading constructor values", () => {
		const values = {
			get [Symbol.iterator](): never {
				throw new Error("read iterator");
			},
		};
		expect(() => new SortedSet(values, 0 as never)).toThrow(TypeError);
	});

	it("an empty set has size 0, iterates nothing and has no first or last", () => {
		const s = new SortedSet<number>();
		expect(s.size).toBe(0);
		expect([...s]).toEqual([]);
		expect(s.first()).toBeUndefined();
		expect(s.last()).toBeUndefined();
	});

	it("rejects length-driven array-likes before allocating", () => {
		const evil = JSON.parse('{"length":4294967295}') as never;
		expect(() => new SortedSet(evil)).toThrow(TypeError);
	});

	it("initialized values stay ordered", () => {
		const s = new SortedSet([5, 4, 3, 1, 2]);
		expect(s.size).toBe(5);
		expect([...s.values()]).toEqual([1, 2, 3, 4, 5]);
	});

	it("add, delete and clear keep size, membership, first and last in step", () => {
		const s = new SortedSet<number>();
		for (let i = 10; i > 0; i--) {
			expect(s.add(i)).toBe(s);
			expect(s.has(i)).toBe(true);
		}
		expect(s.size).toBe(10);
		expect(s.first()).toBe(1);
		expect(s.last()).toBe(10);
		expect(s.delete(5)).toBe(true);
		expect(s.has(5)).toBe(false);
		expect(s.delete(5)).toBe(false);
		s.clear();
		expect(s.size).toBe(0);
		expect(s.has(1)).toBe(false);
	});

	it("delete finds a value by the comparator, not by identity", () => {
		interface V {
			id: number;
		}
		const cmp = (a: V, b: V) => a.id - b.id;
		const s = new SortedSet([{ id: 1 }, { id: 2 }, { id: 3 }], cmp);
		expect(s.delete({ id: 2 })).toBe(true);
		expect(s.size).toBe(2);
		expect(s.has({ id: 2 })).toBe(false);
		expect(s.delete({ id: 9 })).toBe(false);
		expect([...s].map((x) => x.id)).toEqual([1, 3]);
	});

	it("Set.union interoperates with SortedSet", () => {
		const out = new Set([1]).union(new SortedSet([2]));
		expect([...out].sort()).toEqual([1, 2]);
	});

	it("valuesDescending yields the values largest first", () => {
		const s = new SortedSet([3, 1, 2]);
		expect([...s.valuesDescending()]).toEqual([3, 2, 1]);
		expect([...new SortedSet<number>().valuesDescending()]).toEqual([]);
	});

	it("the default comparator rejects null and NaN", () => {
		expect(() => new SortedSet<number | null>([1, null])).toThrow(TypeError);
		expect(() => new SortedSet([1, Number.NaN])).toThrow(RangeError);
	});

	it("an undefined value needs a comparator that orders it", () => {
		expect(() => new SortedSet<number | undefined>([1, undefined])).toThrow(
			/pass a comparator/,
		);
		const s = new SortedSet<number | undefined>(
			[1, undefined, 0],
			undefinedLast,
		);
		expect([...s]).toEqual([0, 1, undefined]);
		expect([...s.valuesDescending()]).toEqual([undefined, 1, 0]);
	});

	it("stores -0 as +0, as native Set does", () => {
		const viaConstructor = new SortedSet([-0, 0]);
		const viaAdd = new SortedSet<number>().add(-0);

		for (const s of [viaConstructor, viaAdd]) {
			expect(Object.is(s.at(0), 0)).toBe(true);
			expect(s.size).toBe(1);
			expect(s.has(-0)).toBe(true);
		}
	});

	it("treats only null and undefined as no values, as native Set does", () => {
		expect(new SortedSet<number>(null).size).toBe(0);
		expect(new SortedSet("").size).toBe(0);
		for (const notIterable of [0, false, 1]) {
			expect(() => new SortedSet(notIterable as never)).toThrow(
				"expected an iterable",
			);
		}
	});

	it("refuses a huge sparse array before walking its holes", () => {
		let compares = 0;
		const counting = () => {
			if (++compares > 1000) throw new Error("walked the holes");
			return 0;
		};

		expect(
			() => new SortedSet(new Array<number>(2 ** 32 - 1), counting),
		).toThrow("sparse array too large");
	});

	it("answers order and position queries", () => {
		const s = new SortedSet([10, 20, 30, 40]);
		expect([s.lower(20), s.higher(20), s.floor(25), s.ceiling(25)]).toEqual([
			10, 30, 20, 30,
		]);
		expect([s.floor(20), s.ceiling(20)]).toEqual([20, 20]);
		expect([s.lower(10), s.higher(40)]).toEqual([undefined, undefined]);
		expect([s.at(0), s.at(-1), s.at(9)]).toEqual([10, 40, undefined]);
		expect([s.rank(10), s.rank(25), s.rank(99)]).toEqual([0, 2, 4]);
		expect(s.valuesBetween(20, 40)).toEqual([20, 30]);
		expect(s.valuesBetween(20, 40, { inclusiveEnd: true })).toEqual([
			20, 30, 40,
		]);
		expect(s.valuesBetween(20, 40, { limit: 1 })).toEqual([20]);
		expect(() => s.valuesBetween(20, 40, { limit: "1" as never })).toThrow(
			TypeError,
		);
		expect(() => s.valuesBetween(20, 40, { limit: -1 })).toThrow(RangeError);
	});

	it("keeps the first of two values the comparator calls equal", () => {
		const byId = (a: { id: number }, b: { id: number }): number => a.id - b.id;
		const first = { id: 1, tag: "first" };
		const s = new SortedSet([first, { id: 1, tag: "second" }], byId);
		expect(s.first()).toBe(first);
		expect(s.add({ id: 1, tag: "third" })).toBe(s);
		expect(s.first()).toBe(first);
		expect(s.add(first)).toBe(s);
		expect(s.size).toBe(1);
		expect(s.first()).toBe(first);
		expect(s.has({ id: 1, tag: "other" })).toBe(true);
	});

	it("adds a missing value with one search", () => {
		let comparisons = 0;
		const s = new SortedSet(
			Array.from({ length: 512 }, (_, i) => i * 2),
			(a, b) => {
				comparisons++;
				return a - b;
			},
		);
		comparisons = 0;
		expect(s.has(513)).toBe(false);
		const searchComparisons = comparisons;
		comparisons = 0;

		expect(s.add(513)).toBe(s);

		expect(comparisons).toBe(searchComparisons + 1);
		expect(s.size).toBe(513);
		expect(s.at(257)).toBe(513);
	});

	it.each(["search", "self"] as const)(
		"keeps its values when the %s comparison throws",
		(stage) => {
			let fail = false;
			const values = Array.from({ length: 512 }, (_, i) => i * 2);
			const s = new SortedSet(values, (a, b) => {
				if (fail && (stage === "self" ? a === b : a !== b))
					throw new Error("cannot compare");
				return a - b;
			});
			fail = true;

			expect(() => s.add(513)).toThrow("cannot compare");

			expect(s.size).toBe(512);
			expect([...s]).toEqual(values);
		},
	);

	it("key-only clones stay independent through splits and merges", () => {
		const n = 8192;
		let comparisons = 0;
		const values = Array.from({ length: n }, (_, i) => i);
		const map = createSetMap(values, (a, b) => {
			comparisons++;
			return a - b;
		});
		comparisons = 0;
		const copy = map.clone();
		expect(comparisons).toBe(0);

		for (let i = n; i < n + 128; i++)
			expect(insertIfAbsent(map, i, true)).toBe(true);
		for (let i = -128; i < 0; i++)
			expect(insertIfAbsent(copy, i, true)).toBe(true);
		expect(insertIfAbsent(copy, 0, true)).toBe(false);
		checkSortedMap(map);
		checkSortedMap(copy);
		expect(map.has(-1)).toBe(false);
		expect(copy.has(n)).toBe(false);
		for (let i = 0; i < n + 127; i++) map.delete(i);
		for (let i = n - 1; i >= 0; i--) copy.delete(i);

		expect([...map.keys()]).toEqual([n + 127]);
		expect([...copy.keys()]).toEqual(
			Array.from({ length: 128 }, (_, i) => i - 128),
		);
		checkSortedMap(map);
		checkSortedMap(copy);
		expect(copy.removeRange(-127, -1)).toBe(126);
		expect([...copy]).toEqual([
			[-128, true],
			[-1, true],
		]);
		checkSortedMap(copy);
		copy.clear();
		insertIfAbsent(copy, 9, true);
		expect([...copy]).toEqual([[9, true]]);
		checkSortedMap(copy);
	});

	it("iterates like a Set, in order", () => {
		const s = new SortedSet(["b", "a"]);
		expect([...s.keys()]).toEqual(["a", "b"]);
		expect([...s.entries()]).toEqual([
			["a", "a"],
			["b", "b"],
		]);
		const seen: unknown[] = [];
		s.forEach(function (this: unknown, value, key, set) {
			seen.push([value, key, set === s, this]);
		}, "ctx");
		expect(seen).toEqual([
			["a", "a", true, "ctx"],
			["b", "b", true, "ctx"],
		]);
		expect(new Set(s)).toEqual(new Set(["a", "b"]));
		expect(Object.prototype.toString.call(s)).toBe("[object SortedSet]");
		expect(Reflect.ownKeys(s)).toEqual([]);
	});

	it("reads an array through its own Symbol.iterator", () => {
		const custom = Object.defineProperty([3, 1], Symbol.iterator, {
			value: function* () {
				yield 9;
				yield 2;
			},
		});
		expect([...new SortedSet(custom)]).toEqual([2, 9]);
	});
});
