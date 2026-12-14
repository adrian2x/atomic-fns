import { describe, expect, expectTypeOf, it } from "vitest";
import { SortedSet } from "../../src/collections/index.ts";

const typeError = expect.objectContaining({ constructor: TypeError });
const rangeError = expect.objectContaining({ constructor: RangeError });
const descending = (a: number, b: number) => b - a;
const numbers = () => new SortedSet([30, 10, 40, 20]);

describe("SortedSet", () => {
	it.each<[string, Iterable<unknown> | null | undefined, unknown[]]>([
		["omitted values", undefined, []],
		["null values", null, []],
		["empty string", "", []],
		["string iterable", "😀a😀", ["a", "😀"]],
		["strings", ["\uE000", "😀", ""], ["", "😀", "\uE000"]],
		[
			"readonly array",
			Object.freeze([Infinity, 4, -0, -Infinity, 0]),
			[-Infinity, 0, 4, Infinity],
		],
		[
			"mixed numeric Set",
			new Set([2n ** 53n + 1n, 2 ** 53, 2n, 2]),
			[2n, 2 ** 53, 2n ** 53n + 1n],
		],
		["typed array", Uint8Array.of(3, 1, 3), [1, 3]],
		["one-shot iterator", [4, 2, 1, 2].values(), [1, 2, 4]],
	])("loads %s", (_, input, expected) => {
		const set = new SortedSet(input, null);
		expect([...set]).toStrictEqual(expected);
		expect(set.size).toBe(expected.length);
	});

	it("honors a custom array iterator and orders holes when the comparator handles undefined", () => {
		const input = Object.defineProperty([3, 1], Symbol.iterator, {
			value: function* () {
				yield 9;
				yield 2;
			},
		});
		expect([...new SortedSet(input)]).toStrictEqual([2, 9]);
		const sparse = new Array<number | undefined>(3);
		sparse[0] = 2;
		sparse[2] = 1;
		expect(() => new SortedSet(sparse)).toThrow(typeError);
		const set = new SortedSet(sparse, (a, b) => (a ?? 3) - (b ?? 3));
		expect([...set]).toStrictEqual([1, 2, undefined]);
		expect([...set.valuesDescending()]).toStrictEqual([undefined, 2, 1]);
		expect(set.has(undefined)).toBe(true);
	});

	it("rejects malformed iterable inputs, comparators and unsupported default values", () => {
		for (const values of [0, false, { length: 1 }]) {
			expect(() => new SortedSet(values as never)).toThrow(typeError);
		}
		expect(() => new SortedSet([], 0 as never)).toThrow(typeError);
		expect(() => new SortedSet([1], () => Infinity)).toThrow(typeError);
		expect(() => new SortedSet(new Array(2 ** 25))).toThrow(rangeError);
		expect(() => new SortedSet([1, "1"])).toThrow(typeError);
		const set = new SortedSet<unknown>([1]);
		for (const value of [
			undefined,
			null,
			false,
			Symbol("id"),
			{},
			[],
			new Date(0),
			() => 1,
		]) {
			expect(() => new SortedSet([value])).toThrow(typeError);
			expect(() => set.add(value)).toThrow(typeError);
		}
		expect(() => new SortedSet([NaN])).toThrow(rangeError);
		expect(() => set.add(NaN)).toThrow(rangeError);
		expect(() => new SortedSet<string | number>(["one"]).has(NaN)).toThrow(
			rangeError,
		);
		expect([...set]).toStrictEqual([1]);
		expect(set.size).toBe(1);
	});

	it("keeps the first equivalent record and matches by comparator equality", () => {
		const first = { priority: 2, name: "first" };
		const duplicate = { priority: 2, name: "duplicate" };
		const lower = { priority: 1, name: "low priority" };
		function compare(this: unknown, a: typeof first, b: typeof first) {
			expect(this).toBeUndefined();
			return b.priority - a.priority;
		}
		const set = new SortedSet([first, lower, duplicate], compare);
		expect(set.first()).toBe(first);
		expect(set.add(duplicate)).toBe(set);
		expect(set.first()).toBe(first);
		expect(set.has(duplicate)).toBe(true);
		expect(set.size).toBe(2);
		expect(set.valuesBetween(duplicate, lower)).toStrictEqual([first]);
		expect(set.delete(duplicate)).toBe(true);
		expect(set.delete(duplicate)).toBe(false);
		expect([...set]).toStrictEqual([lower]);
	});

	it("normalizes signed zero and permits NaN when the caller provides an order", () => {
		const defaultSet = new SortedSet<number>();
		defaultSet.add(-0);
		expect(defaultSet.at(0)).toBe(0);
		const order = (value: number) => (Number.isNaN(value) ? -2 : value);
		const set = new SortedSet(
			[-1, -0, NaN, 1],
			(a, b) =>
				order(a) - order(b) ||
				Number(Object.is(a, -0)) - Number(Object.is(b, -0)),
		);
		expect(set.at(2)).toBe(0);
		expect(set.has(-0)).toBe(true);
		expect(set.rank(-0)).toBe(2);
		expect(set.valuesBetween(-0, 0, { inclusiveEnd: true })).toStrictEqual([0]);
		expect(set.removeRange(NaN, -0)).toBe(2);
		expect(set.add(-0).size).toBe(2);
		expect(set.delete(-0)).toBe(true);
		expect([...set]).toStrictEqual([1]);
	});

	it("validates probes on an empty set with either comparator", () => {
		const empty = new SortedSet();
		const rejected = new SyntaxError("comparator only orders numbers");
		const custom = new SortedSet<number | null>(null, (a, b) => {
			if (a === null || b === null) throw rejected;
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
			expect(() => empty[method](NaN)).toThrow(rangeError);
			expect(() => empty[method](null)).toThrow(typeError);
			expect(() => custom[method](null)).toThrow(rejected);
		}
		expect([
			custom.has(1),
			custom.rank(1),
			custom.first(),
			custom.last(),
			custom.at(0),
		]).toStrictEqual([false, 0, undefined, undefined, undefined]);
		expect([...custom.valuesDescending()]).toStrictEqual([]);
	});

	it("returns strict and inclusive neighbors and insertion ranks", () => {
		const set = numbers();
		expect([set.first(), set.last()]).toStrictEqual([10, 40]);
		for (const [value, neighbors, rank] of [
			[5, [undefined, 10, undefined, 10], 0],
			[10, [undefined, 20, 10, 10], 0],
			[25, [20, 30, 20, 30], 2],
			[40, [30, undefined, 40, 40], 3],
			[50, [40, undefined, 40, undefined], 4],
		] as const) {
			expect([
				set.lower(value),
				set.higher(value),
				set.floor(value),
				set.ceiling(value),
			]).toStrictEqual(neighbors);
			expect(set.rank(value)).toBe(rank);
		}
		for (const [index, value] of [
			[0, 10],
			[1.9, 20],
			[-1.9, 40],
			[-4, 10],
			[NaN, 10],
			[-5, undefined],
			[4, undefined],
			[Infinity, undefined],
			[-Infinity, undefined],
		] as const) {
			expect(set.at(index)).toBe(value);
		}
	});

	it("exposes Set iteration and supports native Set algebra", () => {
		const set = numbers();
		const expected = [10, 20, 30, 40];
		expect([...set]).toStrictEqual(expected);
		expect([...set.keys()]).toStrictEqual(expected);
		expect([...set.values()]).toStrictEqual(expected);
		expect([...set.valuesDescending()]).toStrictEqual([40, 30, 20, 10]);
		expect([...set.entries()]).toStrictEqual([
			[10, 10],
			[20, 20],
			[30, 30],
			[40, 40],
		]);
		expect(set[Symbol.toStringTag]).toBe("SortedSet");
		expect([...new Set([30]).union(set)]).toStrictEqual([30, 10, 20, 40]);
	});

	it("passes the forEach receiver and resumes past removed and reinserted values", () => {
		const set = numbers();
		const seen: number[] = [];
		expect(
			set.forEach(function (this: typeof seen, value, key, owner) {
				expect(key).toBe(value);
				expect(owner).toBe(set);
				this.push(value);
				if (value === 10) {
					owner.delete(10);
					owner.delete(20);
					owner.add(5).add(10).add(25);
				}
			}, seen),
		).toBeUndefined();
		expect(seen).toStrictEqual([10, 25, 30, 40]);
		expect(() => set.forEach(null as never)).toThrow(typeError);
		const cursor = set.valuesDescending();
		expect(cursor.next().value).toBe(40);
		expect(set.clear()).toBeUndefined();
		set.add(35).add(41);
		expect(cursor.toArray()).toStrictEqual([35]);
		expect([...set]).toStrictEqual([35, 41]);
	});

	it("reads and removes half-open, closed and empty ranges", () => {
		for (const [from, to, options, found, remaining] of [
			[10, 30, undefined, [10, 20], [30, 40]],
			[10, 30, { inclusiveEnd: true }, [10, 20, 30], [40]],
			[20, 20, { inclusiveEnd: true }, [20], [10, 30, 40]],
			[20, 20, { inclusiveEnd: 1 } as never, [], [10, 20, 30, 40]],
			[30, 10, { inclusiveEnd: true }, [], [10, 20, 30, 40]],
			[15, 35, undefined, [20, 30], [10, 40]],
		] as const) {
			const set = numbers();
			expect(set.valuesBetween(from, to, options)).toStrictEqual(found);
			expect(set.removeRange(from, to, options)).toBe(found.length);
			expect([...set]).toStrictEqual(remaining);
		}
		const set = new SortedSet([10, 20, 30, 40], descending);
		expect(set.valuesBetween(40, 10, { limit: 0 })).toStrictEqual([]);
		expect(
			set.valuesBetween(40, 10, { limit: 1, inclusiveEnd: true }),
		).toStrictEqual([40]);
		expect(set.valuesBetween(40, 10, { limit: Infinity })).toStrictEqual([
			40, 30, 20,
		]);
		const paging = { limit: 1, inclusiveEnd: true };
		expect(set.removeRange(40, 10, paging)).toBe(4);
	});

	it("validates range options and bounds, including the default zero-limit case", () => {
		const set = new SortedSet();
		for (const limit of [-1, 1.5, NaN, -Infinity]) {
			expect(() => set.valuesBetween(1, 3, { limit })).toThrow(rangeError);
		}
		expect(() => set.valuesBetween(1, 3, { limit: "1" as never })).toThrow(
			typeError,
		);
		for (const [from, to, options, error] of [
			[1, 3, null as never, typeError],
			[1, "3", undefined, typeError],
			[NaN, "3", undefined, rangeError],
			["3", NaN, undefined, rangeError],
		] as const) {
			expect(() => set.valuesBetween(from, to, options)).toThrow(error);
			expect(() => set.removeRange(from, to, options)).toThrow(error);
		}
		expect(() => set.valuesBetween(NaN, "3", { limit: 0 })).toThrow(rangeError);
		expect(() => set.valuesBetween(1, null, { limit: 0 })).toThrow(typeError);
		const custom = new SortedSet<number>([], () => NaN);
		expect(custom.valuesBetween(1, 3, { limit: 0 })).toStrictEqual([]);
		expect(() => custom.valuesBetween(1, 3)).toThrow(typeError);
	});

	it("preserves values when a comparison fails during add or range removal", () => {
		const failure = new SyntaxError("comparison failed");
		const set = new SortedSet([10, 20, 30], (a, b) => {
			if (a === 25 || b === 25) throw failure;
			return a - b;
		});
		expect(() => set.add(25)).toThrow(failure);
		expect([...set]).toStrictEqual([10, 20, 30]);
		const range = new SortedSet([1, 2], (a, b) => {
			if (Object.is(a, 0) || Object.is(b, 0)) throw failure;
			return a - b;
		});
		expect(() => range.removeRange(-0, 2)).toThrow(failure);
		expect(range.size).toBe(2);
		expect([...range]).toStrictEqual([1, 2]);
	});

	it("keeps copies independent through ordered inserts and a wide range removal", () => {
		class Scores extends SortedSet<number> {}
		const set = new Scores([], descending);
		for (let score = 0; score < 150; score++) set.add(score);
		const copy = set.clone();
		expect(copy.constructor).toBe(SortedSet);
		expect(set.rank(75)).toBe(74);
		expect(set.valuesBetween(76, 73)).toStrictEqual([76, 75, 74]);
		set.add(150);
		expect(set.rank(74.5)).toBe(76);
		expect(copy.delete(0)).toBe(true);
		expect(set.has(0)).toBe(true);
		expect(copy.has(0)).toBe(false);
		expect(set.removeRange(148, 1)).toBe(147);
		expect([...set]).toStrictEqual([150, 149, 1, 0]);
		expect(set.at(-2)).toBe(1);
		expect(set.rank(1)).toBe(2);
		expect(copy.size).toBe(149);
		expect(copy.at(74)).toBe(75);
		expect(copy.has(150)).toBe(false);
		copy.clear();
		copy.add(7).add(9);
		expect([...copy]).toStrictEqual([9, 7]);
		expect([...set]).toStrictEqual([150, 149, 1, 0]);
		expectTypeOf(copy).toEqualTypeOf<SortedSet<number>>();
		expectTypeOf(set.add).returns.toEqualTypeOf<Scores>();
		expectTypeOf<Parameters<typeof set.forEach>[0]>()
			.parameter(2)
			.toEqualTypeOf<Scores>();
	});

	it("infers value types and preserves tuple and iterator precision", () => {
		const set = new SortedSet([1, 2] as const);
		expectTypeOf(set).toEqualTypeOf<SortedSet<1 | 2>>();
		type S = SortedSet<number>;
		expectTypeOf<S>().toExtend<ReadonlySetLike<number>>();
		expectTypeOf<
			S["at" | "first" | "last" | "lower" | "higher" | "floor" | "ceiling"]
		>().returns.toEqualTypeOf<number | undefined>();
		expectTypeOf<
			S["values" | "valuesDescending" | "keys" | typeof Symbol.iterator]
		>().returns.toEqualTypeOf<IteratorObject<number>>();
		expectTypeOf<S["entries"]>().returns.toEqualTypeOf<
			IteratorObject<[number, number]>
		>();
		expectTypeOf<S["valuesBetween"]>().returns.toEqualTypeOf<number[]>();
	});
});
