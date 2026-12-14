import { describe, expect, expectTypeOf, it } from "vitest";
import {
	countBy,
	Deque,
	FrozenSet,
	Heap,
	LRUCache,
	maxBy,
	minBy,
	orderBy,
	SortedMap,
	SortedSet,
	SplayTree,
	Trie,
} from "../src/collections/index.ts";

describe("collection constructors", () => {
	it("Trie reads the iterator getter once", () => {
		const source = oneShotIteratorGetter({}, "word");
		expect([...new Trie(source)]).toEqual(["word"]);
	});

	it("SplayTree reads the iterator getter once", () => {
		const source = oneShotIteratorGetter({}, [1, "one"] as const);
		expect([...new SplayTree(source)]).toEqual([[1, "one"]]);
	});

	it("FrozenSet reads a custom array iterator getter once", () => {
		const source = oneShotIteratorGetter(["array value"], "iterator value");
		expect([...new FrozenSet(source)]).toEqual(["iterator value"]);
	});
});

function oneShotIteratorGetter<T>(source: object, value: T): Iterable<T> {
	let reads = 0;
	return Object.defineProperty(source, Symbol.iterator, {
		get() {
			expect(++reads).toBe(1);
			return function* (this: object) {
				expect(this).toBe(source);
				yield value;
			};
		},
	}) as Iterable<T>;
}

describe("countBy", () => {
	it("count values per key", () => {
		expect({ ...countBy(["one", "two", "three"], (s) => s.length) }).toEqual({
			3: 2,
			5: 1,
		});
		const sym = Symbol("k");
		expect(countBy([1, 2], () => sym)[sym]).toBe(2);
		const named = countBy(["__proto__", "toString", "__proto__"], (s) => s);
		expect(Object.getPrototypeOf(named)).toBeNull();
		expect(Object.keys(named)).toEqual(["__proto__", "toString"]);
		expect({ ...named }).toEqual({ ["__proto__"]: 2, toString: 1 });
	});

	it("passes each Map key to its projection", () => {
		const source = new Map([
			["alpha", 10],
			["beta", 20],
			["gamma", 30],
		]);
		const seen: [number | [string, number], string | number, boolean][] = [];
		const counts = countBy(source, (value, key, collection) => {
			seen.push([value, key, collection === source]);
			return key;
		});
		expect(seen).toEqual([
			[10, "alpha", true],
			[20, "beta", true],
			[30, "gamma", true],
		]);
		expect(Object.getPrototypeOf(counts)).toBeNull();
		expect({ ...counts }).toEqual({ alpha: 1, beta: 1, gamma: 1 });
		expectTypeOf(counts).toEqualTypeOf<
			Partial<Record<string | number, number>>
		>();
	});
});

describe("callback validation", () => {
	it.each(
		[
			new Trie(),
			new LRUCache(1),
			new Heap(),
			new Deque(),
			new SortedMap(),
			new SortedSet(),
			new SplayTree(),
		].map((collection) => [collection.constructor.name, collection] as const),
	)("%s rejects a non-function callback when empty", (_name, collection) => {
		expect(() => collection.forEach("bad" as never)).toThrow(TypeError);
	});

	it.each(
		[countBy, minBy, maxBy].map((helper) => [helper.name, helper] as const),
	)(
		"%s rejects a non-function callback before walking the collection",
		(_name, helper) => {
			const call = helper as (collection: never, callback: never) => unknown;
			expect(() => call([] as never, "key" as never)).toThrow(TypeError);
			expect(() => call(null as never, "key" as never)).toThrow(TypeError);
			const source = {
				get item(): number {
					throw new Error("collection read");
				},
			};
			expect(() => call(source as never, "key" as never)).toThrow(TypeError);
		},
	);
});

describe("orderBy", () => {
	it("rejects malformed key lists before reading the collection", () => {
		const hole = Array(1) as never[];
		const key = () => 1;
		expect(() => orderBy([], hole)).toThrow(TypeError);
		expect(() => orderBy(null, [key, "key" as never])).toThrow(TypeError);
	});

	it("validates indexed directions even when their iterator skips an invalid entry", () => {
		const orders = Object.assign(["up" as never], {
			[Symbol.iterator]: () => ["asc"].values(),
		});
		expect(() => orderBy([], [() => 1], orders)).toThrow(TypeError);
		expect(() => orderBy([], [() => 1], Array(1))).toThrow(TypeError);
	});

	it("keeps collection order when no sort keys are supplied", () => {
		expect(orderBy([2, 1], [])).toEqual([2, 1]);
	});

	const rows = [
		{ name: "b", age: 2 },
		{ name: "a", age: 3 },
		{ name: "b", age: 1 },
	];

	it("orders stably by one key or several in turn", () => {
		expect(orderBy(rows, [(r) => r.name]).map((r) => r.age)).toEqual([3, 2, 1]);
		expect(
			orderBy(rows, [(r) => r.name, (r) => r.age]).map((r) => r.age),
		).toEqual([3, 1, 2]);
		expect(orderBy({ x: "b", y: "a" }, [(v) => v])).toEqual(["a", "b"]);
	});

	it("takes a direction per key and keeps nullish keys last", () => {
		expect(
			orderBy(rows, [(r) => r.name, (r) => r.age], ["desc", "asc"]).map(
				(r) => r.age,
			),
		).toEqual([1, 2, 3]);
		const withNil = [{ n: 1 }, { n: undefined }, { n: 3 }, { n: null }];
		expect(orderBy(withNil, [(r) => r.n], ["desc"]).map((r) => r.n)).toEqual([
			3,
			1,
			undefined,
			null,
		]);
		expect(orderBy(withNil, [(r) => r.n]).map((r) => r.n)).toEqual([
			1,
			3,
			undefined,
			null,
		]);
	});

	it("checks its orders before calling any key function", () => {
		let calls = 0;
		const counted = (r: { age: number }) => {
			calls++;
			return r.age;
		};
		expect(() => orderBy(rows, [counted], ["up" as never])).toThrow(
			"unknown sort order up",
		);
		expect(() => orderBy(rows, [counted], ["asc", "desc"])).toThrow(
			"2 sort orders given for 1 key functions",
		);
		expect(() => orderBy(rows, [counted], "desc" as never)).toThrow(
			"orders must be an array of sort orders",
		);
		expect(() => orderBy(rows, counted as never, ["desc"])).toThrow(
			"keyOf must be an array of key functions",
		);
		expect(calls).toBe(0);
	});

	it("orders numbers and bigints exactly, strings by code units", () => {
		expect(orderBy([2n, 1.5, 1n, 2 ** 53, 2n ** 53n + 1n], [(n) => n])).toEqual(
			[1n, 1.5, 2n, 2 ** 53, 2n ** 53n + 1n],
		);
		expect(orderBy(["b", "B", "a"], [(s) => s])).toEqual(["B", "a", "b"]);
	});

	it("refuses a bad key whether or not it is ever compared", () => {
		expect(() => orderBy([1], [() => NaN])).toThrow(RangeError);
		expect(() => orderBy([{ n: NaN }, { n: null }], [(r) => r.n])).toThrow(
			RangeError,
		);
		expect(() => orderBy([{}], [(v) => v as never])).toThrow(TypeError);
		const untied = [
			{ a: 1, b: NaN },
			{ a: 2, b: 0 },
		];
		expect(() => orderBy(untied, [(r) => r.a, (r) => r.b])).toThrow(RangeError);
		const mixed: { a: number; b: number | string }[] = [
			{ a: 1, b: "x" },
			{ a: 2, b: 3 },
		];
		expect(() => orderBy(mixed, [(r) => r.a, (r) => r.b])).toThrow(TypeError);
		expect(() => minBy([{ n: NaN }, { n: null }], (r) => r.n)).toThrow(
			RangeError,
		);
		expect(() => maxBy([{}], (v) => v as never)).toThrow(TypeError);
		expect(() => orderBy([true, false], [(v) => v as never])).toThrow(
			TypeError,
		);
		expect(() => minBy([1, "a"], (v) => v)).toThrow(
			"cannot order a string key against a number key",
		);
	});
});

describe("minBy and maxBy", () => {
	it("find the extremes, skipping nullish keys, first on a tie", () => {
		const a = { n: 1 };
		const b = { n: 1 };
		expect(minBy([{ n: 2 }, a, b], (r) => r.n)).toBe(a);
		const firstMax = { n: 7 };
		const lastMax = { n: 7 };
		expect(maxBy({ x: { n: 3 }, y: firstMax, z: lastMax }, (r) => r.n)).toBe(
			firstMax,
		);
		expect(minBy([{ n: undefined }, { n: 5 }], (r) => r.n)).toEqual({ n: 5 });
		expect(maxBy([{ n: 5 }, { n: null }], (r) => r.n)).toEqual({ n: 5 });
		expect(maxBy([{ n: 1 }, { n: undefined }], (r) => r.n)).toEqual({ n: 1 });
		expect(minBy([{ n: null }], (r) => r.n)).toBeUndefined();
		expect(maxBy([], (n: number) => n)).toBeUndefined();
	});
});
