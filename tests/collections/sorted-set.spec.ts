import { describe, expect, expectTypeOf, it } from "vitest";
import { SortedSet } from "../../src/collections/index.ts";
import { undefinedLast } from "../undefinedLast.ts";

function checkSetTypes() {
	const set = new SortedSet([3, 1, 2]);
	expectTypeOf(set).toEqualTypeOf<SortedSet<number>>();
	expectTypeOf(set.clone().add(4)).toEqualTypeOf<SortedSet<number>>();
	expectTypeOf(set.first()).toEqualTypeOf<number | undefined>();
	expectTypeOf(set.values()).toEqualTypeOf<IteratorObject<number>>();
	expectTypeOf(set.entries()).toEqualTypeOf<IteratorObject<[number, number]>>();
	expectTypeOf(set.valuesBetween(1, 3, { limit: 1 })).toEqualTypeOf<number[]>();
	expectTypeOf(set.has(2)).toEqualTypeOf<boolean>();
	expectTypeOf(set.removeRange(1, 3)).toEqualTypeOf<number>();
}
void checkSetTypes;

describe("SortedSet", () => {
	it("constructs from iterable value sources in sorted order", () => {
		const sources: [
			string,
			Iterable<number> | string | null | undefined,
			number[],
		][] = [
			["undefined", undefined, []],
			["null", null, []],
			["empty array", [], []],
			["empty string", "", []],
			["unsorted array", [5, 4, 3, 1, 2], [1, 2, 3, 4, 5]],
			["Set", new Set([2, 1]), [1, 2]],
			["typed array", new Uint8Array([2, 1]), [1, 2]],
			[
				"generator",
				(function* () {
					yield 2;
					yield 1;
				})(),
				[1, 2],
			],
		];
		for (const [label, values, expected] of sources) {
			const set = new SortedSet<number | string>(values);
			expect(set.size, label).toBe(expected.length);
			expect([...set], label).toEqual(expected);
		}
		expect([...new SortedSet("ba")]).toEqual(["a", "b"]);
		expect([...new SortedSet("😀a")]).toEqual(["a", "😀"]);
	});

	it("calls its comparator without a receiver", () => {
		const set = new SortedSet<number>([1, 2], function (this: unknown, a, b) {
			expect(this).toBeUndefined();
			return a - b;
		});
		expect(set.rank(2)).toBe(1);
	});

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
		expect(() => set.removeRange(1, 3, true as never)).toThrow(TypeError);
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

	it("rolls back range removal when comparing its bounds fails", () => {
		let removing = false;
		const set: SortedSet<number> = new SortedSet<number>([1, 2, 3], (a, b) => {
			if (removing && a === 1 && b === 3) throw new Error("comparison failed");
			return a - b;
		});
		removing = true;
		expect(() => set.removeRange(1, 3)).toThrow("comparison failed");
		expect(set.size).toBe(3);
		expect([...set]).toEqual([1, 2, 3]);
	});

	it.each([
		["lower", 2, 1],
		["upper", 3, 3],
	])(
		"aborts after comparator mutation during the %s boundary search",
		(_, left, right) => {
			let set: SortedSet<number>;
			let mutateAt: readonly [number, number] | undefined;
			let calls = 0;
			let callsAfterMutation = 0;
			set = new SortedSet([1, 2, 3], (a, b) => {
				calls++;
				if (mutateAt?.[0] === a && mutateAt[1] === b) {
					mutateAt = undefined;
					set.add(4);
					callsAfterMutation = calls;
				}
				return a - b;
			});
			const snapshot = set.clone();
			mutateAt = [left, right];
			expect(() => set.removeRange(1, 3)).toThrow(TypeError);
			expect(calls).toBe(callsAfterMutation);
			expect([...set]).toEqual([1, 2, 3, 4]);
			expect([...snapshot]).toEqual([1, 2, 3]);
		},
	);

	it("removes a 4,095-entry multilevel range with correct ranks and clone isolation", () => {
		const set = new SortedSet(
			Array.from({ length: 4097 }, (_, value) => value),
		);
		expect(set.removeRange(1, 4096)).toBe(4095);
		expect([...set]).toEqual([0, 4096]);
		expect([set.rank(0), set.rank(1), set.rank(4096), set.rank(4097)]).toEqual([
			0, 1, 1, 2,
		]);
		const snapshot = set.clone();
		set.add(2048);
		snapshot.add(-1);
		expect([...set]).toEqual([0, 2048, 4096]);
		expect([...snapshot]).toEqual([-1, 0, 4096]);
	});

	it("stores positive zero and passes signed probes and bounds to a custom comparator", () => {
		const s = new SortedSet([-0], (a, b) =>
			a === 0 && b === 0
				? Number(Object.is(b, -0)) - Number(Object.is(a, -0))
				: a - b,
		);
		expect(s.first()).toBe(0);
		expect(s.has(-0)).toBe(false);
		expect(s.valuesBetween(0, -0, { inclusiveEnd: true })).toEqual([]);
		expect(s.rank(-0)).toBe(0);
		expect(s.delete(-0)).toBe(false);
		expect(s.delete(0)).toBe(true);
	});

	it("validates default-order range bounds with a zero limit", () => {
		const s = new SortedSet<unknown>([1]);
		expect(() => s.valuesBetween(NaN, 1, { limit: 0 })).toThrow(RangeError);
		expect(() => s.valuesBetween(1, null, { limit: 0 })).toThrow(TypeError);
		expect(s.valuesBetween(1, 2, { limit: 0 })).toEqual([]);
	});

	it("rejects invalid valuesBetween options, limits and bounds", () => {
		const s = new SortedSet([10, 20, 30]);
		for (const limit of [-1, 1.5, NaN])
			expect(() => s.valuesBetween(10, 30, { limit })).toThrow(RangeError);
		for (const limit of ["1", null, 3n])
			expect(() => s.valuesBetween(10, 30, { limit: limit as never })).toThrow(
				TypeError,
			);
		expect(() => s.valuesBetween(10, 30, null as never)).toThrow(TypeError);
		expect(() => s.valuesBetween(10, 30, true as never)).toThrow(TypeError);
		expect(() => s.valuesBetween(NaN, 30)).toThrow(RangeError);
		expect(() => s.valuesBetween(10, null as never)).toThrow(TypeError);
		expect([...s]).toEqual([10, 20, 30]);
	});

	it("validates default-order probes on an empty set", () => {
		const s = new SortedSet<unknown>();
		for (const probe of [
			s.has,
			s.delete,
			s.rank,
			s.lower,
			s.higher,
			s.floor,
			s.ceiling,
		]) {
			expect(() => probe.call(s, NaN)).toThrow(RangeError);
			for (const invalid of [null, undefined, true, {}, Symbol("s")])
				expect(() => probe.call(s, invalid)).toThrow(TypeError);
		}
		expect(() => s.add(NaN)).toThrow(RangeError);
		expect(() => s.add(null)).toThrow(TypeError);
		expect(s.size).toBe(0);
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
			"add",
		] as const) {
			expect(() => custom[method]({} as never)).toThrow(rejected);
		}
		expect(custom.has(1)).toBe(false);
		expect(custom.rank(1)).toBe(0);
		expect(custom.size).toBe(0);
	});

	it("rejects a non-function comparator", () => {
		expect(() => new SortedSet([1], 0 as never)).toThrow(TypeError);
	});

	it("an empty set has size 0, iterates nothing and has no first or last", () => {
		const s = new SortedSet<number>();
		expect(s.size).toBe(0);
		expect([...s]).toEqual([]);
		expect(s.first()).toBeUndefined();
		expect(s.last()).toBeUndefined();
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

	it("the default comparator rejects invalid value types", () => {
		const cases: [unknown, typeof TypeError | typeof RangeError][] = [
			[NaN, RangeError],
			[null, TypeError],
			[undefined, TypeError],
			[true, TypeError],
			[false, TypeError],
			[Symbol("s"), TypeError],
			[{}, TypeError],
			[[], TypeError],
			[new Date(0), TypeError],
			[/x/, TypeError],
			[new Map(), TypeError],
			[() => 1, TypeError],
		];
		for (const [value, error] of cases) {
			expect(() => new SortedSet<unknown>([value])).toThrow(error);
			const s = new SortedSet<unknown>();
			expect(() => s.add(value)).toThrow(error);
			expect(s.size).toBe(0);
		}
		expect(() => new SortedSet<number | string>([1, "1"])).toThrow(TypeError);
		expect([...new SortedSet<number | bigint>([1n, 1])]).toEqual([1n]);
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

	it("rejects non-iterable non-nullish values as native Set does", () => {
		for (const notIterable of [
			0,
			false,
			true,
			1n,
			Symbol("s"),
			{ length: 1 },
			{},
			() => 1,
			new Date(0),
		]) {
			expect(() => new SortedSet(notIterable as never)).toThrow(TypeError);
		}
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
		expect(s.valuesBetween(40, 20)).toEqual([]);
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

	it("keeps the existing values after a failed addition", () => {
		const set = new SortedSet([1, 3], (a, b) => a - b);
		expect(() => set.add(NaN)).toThrow(TypeError);
		expect([...set]).toEqual([1, 3]);
		expect(set.add(2).at(1)).toBe(2);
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
		expect(() => s.forEach(null as never)).toThrow(TypeError);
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
