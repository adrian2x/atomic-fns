import vm from "node:vm";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
	countBy,
	Deque,
	entries,
	every,
	filter,
	find,
	findLast,
	flatMap,
	forEach,
	forEachRight,
	FrozenSet,
	groupBy,
	Heap,
	includes,
	isEmpty,
	keyBy,
	keys,
	LRUCache,
	map,
	maxBy,
	meanBy,
	minBy,
	orderBy,
	partition,
	reduce,
	reduceRight,
	reject,
	size,
	some,
	sortBy,
	SortedMap,
	SortedSet,
	SplayTree,
	sumBy,
	Trie,
	values,
} from "../src/collections/index.ts";
import { sparse } from "./sparse.ts";

function* gen(): Generator<string> {
	yield "a";
	yield "b";
}

it("constructs collections from one-shot iterators", () => {
	expect([...new Trie(gen())]).toEqual(["a", "b"]);
	expect([...new SplayTree(([[1, "one"]] as const).values())]).toEqual([
		[1, "one"],
	]);
});

describe("keys, values, entries", () => {
	it("read a plain object by its own enumerable string keys", () => {
		const proto = { inherited: 1 };
		const obj = Object.create(proto) as Record<string | symbol, number>;
		obj.b = 2;
		obj.a = 1;
		obj[Symbol("s")] = 3;
		Object.defineProperty(obj, "hidden", { value: 4, enumerable: false });
		expect(keys(obj)).toEqual(["b", "a"]);
		expect(values(obj)).toEqual([2, 1]);
		expect(entries(obj)).toEqual([
			["b", 2],
			["a", 1],
		]);
	});

	it("read an array by index and skip holes", () => {
		const arr = sparse(365, { 0: "a", 364: "c" });
		expect(keys(arr)).toEqual([0, 364]);
		expect(values(arr)).toEqual(["a", "c"]);
		expect(entries(arr)).toEqual([
			[0, "a"],
			[364, "c"],
		]);
		expect(map(arr, (value, key) => [key, value])).toEqual([
			[0, "a"],
			[364, "c"],
		]);
		expect(entries([undefined])).toEqual([[0, undefined]]);
	});

	it("traverse only own enumerable array indices", () => {
		const hidden = Object.defineProperty([42], "0", { enumerable: false });
		expect(values(hidden)).toEqual([]);
		expect(size(hidden)).toBe(0);

		const inherited = new Array<number>(2);
		inherited[1] = 7;
		Object.setPrototypeOf(
			inherited,
			Object.assign(Object.create(Array.prototype), { 0: 42 }),
		);
		expect(entries(inherited)).toEqual([[1, 7]]);
	});

	it("read a typed array by index", () => {
		const bytes = new Uint8Array([7, 8]);

		expect(entries(bytes)).toStrictEqual([
			[0, 7],
			[1, 8],
		]);
		expect(keys(bytes)).toStrictEqual([0, 1]);
		expect(isEmpty(bytes)).toBe(false);
		expect(keys(new Uint8Array())).toStrictEqual([]);
	});

	it("reads typed array subclasses by index", () => {
		class Bytes extends Uint8Array {}
		expect(entries(new Bytes([7]))).toEqual([[0, 7]]);
	});

	it("read a string by code point", () => {
		expect(entries("a👍b")).toEqual([
			[0, "a"],
			[1, "👍"],
			[2, "b"],
		]);
	});

	it("read a Map by key, a Set by member, in insertion order", () => {
		const key = {};
		const registry = new Map<unknown, number>([
			[key, 1],
			["k", 2],
		]);

		expect(entries(registry)).toStrictEqual([
			[key, 1],
			["k", 2],
		]);
		expect(keys(registry)).toStrictEqual([key, "k"]);
		expect(isEmpty(registry)).toBe(false);
		expect(keys(new Map())).toStrictEqual([]);
		expect(isEmpty(new Map())).toBe(true);
		expect(keys(new Set(["x", "y"]))).toEqual(["x", "y"]);
		expect(values(new Set(["x", "y"]))).toEqual(["x", "y"]);
	});

	it("reads Map and Set subclasses and foreign Maps", () => {
		class Registry extends Map<string, number> {}
		expect(entries(new Registry([["r", 1]]))).toEqual([["r", 1]]);
		class Tags extends Set<string> {}
		expect(values(new Tags(["t"]))).toEqual(["t"]);
		const foreign = vm.runInNewContext("new Map([[1, 2]])") as Map<
			number,
			number
		>;
		expect(entries(foreign)).toEqual([[1, 2]]);
	});

	it("closes an iterator on early exit", () => {
		let closed = false;
		function* source() {
			try {
				yield 7;
				yield 8;
			} finally {
				closed = true;
			}
		}
		expect(includes(source(), 7)).toBe(true);
		expect(closed).toBe(true);
	});

	it("read any other iterable by position", () => {
		expect(entries(gen())).toEqual([
			[0, "a"],
			[1, "b"],
		]);
	});

	it("treat an array-like object as an object", () => {
		const arrayLike = { length: 1, 0: "a" };
		const arrayLikeKeys: string[] = keys(arrayLike);
		const arrayLikeValues: (string | number)[] = values(arrayLike);
		expect(arrayLikeKeys).toEqual(["0", "length"]);
		expect(arrayLikeValues).toEqual(["a", 1]);
	});

	it("type the values of an unknown object as unknown", () => {
		function holds(collection: object, value: unknown): boolean {
			return includes(collection, value);
		}
		const read = values({ a: 1 } as object);
		expectTypeOf(read).toEqualTypeOf<unknown[]>();
		expect(holds({ a: 1 }, 1)).toBe(true);
		expect(read).toEqual([1]);
	});

	it("read other primitives as empty, as Object.keys does", () => {
		const emptyKeys = keys(5);
		expectTypeOf(emptyKeys).toEqualTypeOf<never[]>();
		expect(emptyKeys).toEqual([]);
		expect(keys(true)).toEqual([]);
		expect(keys(1n)).toEqual([]);
		expect(keys(Symbol("s"))).toEqual([]);
		expect(values(true as never)).toEqual([]);
		expect(entries(1n as never)).toEqual([]);
		expect(size(Symbol("s") as never)).toBe(0);
		expect(isEmpty(0 as never)).toBe(true);
		expect(includes(5 as never, 5 as never)).toBe(false);
	});
});

describe("size and isEmpty", () => {
	it("count the entries of every shape", () => {
		expect(size({ a: 1, b: 2 })).toBe(2);
		expect(size(sparse(3, { 1: "x" }))).toBe(1);
		expect(size("👍🏽")).toBe(2);
		expect(size(new Map([[1, 1]]))).toBe(1);
		expect(size(new Set([1, 2, 3]))).toBe(3);
		expect(size(new Float64Array(4))).toBe(4);
		expect(size(gen())).toBe(2);
		expect(size(null)).toBe(0);
	});

	it("isEmpty follows size", () => {
		expect(isEmpty({})).toBe(true);
		expect(isEmpty(sparse(5, {}))).toBe(true);
		expect(isEmpty("")).toBe(true);
		expect(isEmpty(new Set())).toBe(true);
		expect(isEmpty(new Map([[1, 2]]))).toBe(false);
		expect(isEmpty(new Set([1]))).toBe(false);
		expect(isEmpty(new Uint8Array([5]))).toBe(false);
		expect(isEmpty(new Uint8Array(0))).toBe(true);
		expect(isEmpty(undefined)).toBe(true);
		expect(isEmpty({ a: undefined })).toBe(false);
	});

	it("isEmpty reads an iterable only to its first element", () => {
		let reads = 0;
		function* items(): Generator<number> {
			yield reads++;
			yield reads++;
		}
		expect(isEmpty(items())).toBe(false);
		expect(reads).toBe(1);
	});
});

describe("includes", () => {
	class Ticket {
		own = "open";

		get inherited() {
			return "closed";
		}
	}
	const shared = { id: 1 };
	const hiddenKey = Symbol("hidden");
	const record = Object.defineProperty(
		{ a: 1, b: shared, [hiddenKey]: "symbol" },
		"hidden",
		{ value: "non-enumerable" },
	);

	it.each<[string, unknown, unknown, boolean]>([
		["null", null, "x", false],
		["undefined", undefined, {}, false],
		["number", 3, 3, false],
		["boolean", true, true, false],
		["array value", [1, shared], shared, true],
		["array by identity", [{ id: 1 }], { id: 1 }, false],
		["array NaN", [NaN], NaN, true],
		["array -0 against 0", [-0], 0, true],
		["array hole", sparse(3, { 2: 1 }), undefined, false],
		["array present undefined", [undefined], undefined, true],
		["typed array NaN", Float64Array.of(1, NaN), NaN, true],
		["typed array -0 against 0", Float64Array.of(-0), 0, true],
		["bigint typed array", BigInt64Array.of(2n), 2n, true],
		["string substring", "hello", "ell", true],
		["string missing substring", "hello", "x", false],
		["string empty needle", "", "", true],
		["string astral", "a😀b", "😀", true],
		["string surrogate half", "a😀b", "\uD83D", true],
		["Map value NaN", new Map([["k", NaN]]), NaN, true],
		["Map key", new Map([["k", 1]]), "k", false],
		["Set NaN", new Set([NaN]), NaN, true],
		["Set -0 against 0", new Set([-0]), 0, true],
		["Set by identity", new Set([{}]), {}, false],
		["FrozenSet", new FrozenSet(["a"]), "a", true],
		["record value", record, shared, true],
		["record key", record, "a", false],
		["record symbol-keyed value", record, "symbol", false],
		["record non-enumerable value", record, "non-enumerable", false],
		[
			"null-prototype record",
			Object.assign(Object.create(null), { a: 1 }),
			1,
			true,
		],
		["class instance own value", new Ticket(), "open", true],
		["class instance inherited value", new Ticket(), "closed", false],
		["Date own data", Object.assign(new Date(0), { rank: 1 }), 1, true],
		["Map keys iterator", new Map([["k", 1]]).keys(), "k", true],
	])("%s", (_name, collection, value, expected) => {
		expect(includes(collection as never, value as never)).toBe(expected);
	});

	it("types the search value by collection", () => {
		expect(includes(null, "x")).toBe(false);
		expect(includes(undefined, {})).toBe(false);
		expect(includes("hello", "ell")).toBe(true);
		expect(includes([1, 2], 2)).toBe(true);
		// @ts-expect-error a number array is searched for numbers
		expect(includes([1], "a")).toBe(false);
	});

	it("reads an iterable to the first match and closes it", () => {
		let reads = 0;
		let closed = false;
		function* endless(): Generator<number> {
			try {
				for (;;) yield reads++;
			} finally {
				closed = true;
			}
		}
		expect(includes(endless(), 3)).toBe(true);
		expect(reads).toBe(4);
		expect(closed).toBe(true);
	});

	it("exhausts a one-shot iterable when nothing matches", () => {
		const source = [1, 2].values();
		expect(includes(source, 3)).toBe(false);
		expect([...source]).toEqual([]);
	});
});

describe("forEach and forEachRight", () => {
	it("pass (value, key, collection) for every entry", () => {
		const obj = { a: 1, b: 2 };
		const seen: unknown[] = [];
		forEach(obj, (value, key, collection) => {
			seen.push([value, key, collection === obj]);
		});
		expect(seen).toEqual([
			[1, "a", true],
			[2, "b", true],
		]);
	});

	it.each([false, true])(
		"visit every entry when the callback returns %s",
		(result) => {
			const seen: number[] = [];
			forEach([1, 2, 3], (value) => {
				seen.push(value);
				return result;
			});
			expect(seen).toStrictEqual([1, 2, 3]);
		},
	);

	it("forEachRight walks from the end, holes skipped", () => {
		const seen: unknown[] = [];
		forEachRight(sparse(3, { 0: "a", 2: "c" }), (value, key) => {
			seen.push([key, value]);
		});
		expect(seen).toEqual([
			[2, "c"],
			[0, "a"],
		]);
		const set: string[] = [];
		forEachRight(new Set(["x", "y"]), (value) => {
			set.push(value);
		});
		expect(set).toEqual(["y", "x"]);
	});
});

describe("map and flatMap", () => {
	it("map collects one result per entry of any shape", () => {
		expect(map({ a: 1, b: 2 }, (value) => value * 2)).toEqual([2, 4]);
		expect(map(new Map([["x", 1]]), (value, key) => `${key}=${value}`)).toEqual(
			["x=1"],
		);
		expect(map("ab", (ch, i) => ch + i)).toEqual(["a0", "b1"]);
		expect(map(null, () => 1)).toEqual([]);
	});

	it("flatMap spreads array results one level, as the native method does", () => {
		expect(flatMap({ a: 1, b: 2 }, (value, key) => [key, value])).toEqual([
			"a",
			1,
			"b",
			2,
		]);
		expect(
			flatMap<number[], number | number[]>([1, 2], (value) =>
				value === 1 ? [[value]] : value,
			),
		).toEqual([[1], 2]);
		expect(flatMap(new Set(["a"]), () => "abc")).toEqual(["abc"]);
	});

	it("flatMap skips holes in an array result, as the native method does", () => {
		expect(flatMap([1], () => sparse(4, { 0: "a", 2: "b" }))).toEqual([
			"a",
			"b",
		]);
	});
});

describe("filter, reject, find and findLast", () => {
	it("filter and reject split the values", () => {
		const obj = { a: 1, b: 2, c: 3 };
		expect(filter(obj, (value) => value % 2 === 1)).toEqual([1, 3]);
		expect(reject(obj, (value) => value % 2 === 1)).toEqual([2]);
		expect(filter(new Map([["k", "v"]]), (_value, key) => key === "k")).toEqual(
			["v"],
		);
	});

	it("filter narrows with a type guard", () => {
		const mixed: (number | string)[] = [1, "a", 2];
		const nums: number[] = filter(
			mixed,
			(value): value is number => typeof value === "number",
		);
		expect(nums).toEqual([1, 2]);
	});

	it("find and findLast narrow with a type guard", () => {
		const mixed: (number | string)[] = ["a", 1, 2, "b"];
		const isNumber = (value: number | string): value is number =>
			typeof value === "number";
		const first: number | undefined = find(mixed, isNumber);
		const last: number | undefined = findLast(mixed, isNumber);
		expect(first).toBe(1);
		expect(last).toBe(2);
	});

	it("find stops at its match", () => {
		let reads = 0;
		function* endless(): Generator<number> {
			for (;;) yield reads++;
		}
		expect(find(endless(), (value) => value === 2)).toBe(2);
		expect(reads).toBe(3);
		expect(find({ a: 1 }, (value) => value > 5)).toBeUndefined();
	});

	it("findLast searches from the end", () => {
		expect(findLast([1, 2, 3], (value) => value < 3)).toBe(2);
		expect(findLast("abc", (ch) => ch < "c")).toBe("b");
	});
});

describe("some and every", () => {
	it("stop at the first decisive entry", () => {
		const seen: number[] = [];
		expect(
			some([1, 2, 3], (value) => {
				seen.push(value);
				return value === 2;
			}),
		).toBe(true);
		expect(seen).toEqual([1, 2]);
		let reads = 0;
		function* endless(): Generator<number> {
			for (;;) yield reads++;
		}
		expect(every(endless(), (value) => value < 2)).toBe(false);
		expect(reads).toBe(3);
	});

	it("every is true when every entry passes and false when one fails", () => {
		expect(every(new Set([2, 4]), (value) => value % 2 === 0)).toBe(true);
		expect(every({ a: 2, b: 3 }, (value) => value % 2 === 0)).toBe(false);
	});

	it("some counts a truthy non-boolean result as a pass", () => {
		expect(some(["", "x"], (value) => value)).toBe(true);
	});

	it("answer false and true for an empty collection", () => {
		expect(some({}, () => true)).toBe(false);
		expect(every(null, () => false)).toBe(true);
	});
});

describe("reduce and reduceRight", () => {
	it("fold with an initial value and the key", () => {
		expect(reduce({ a: 1, b: 2 }, (sum, value) => sum + value, 0)).toBe(3);
		expect(
			reduce(
				new Map([["x", 1]]),
				(out, value, key) => `${out}${key}${value}`,
				"",
			),
		).toBe("x1");
		expect(reduceRight(["a", "b", "c"], (out, value) => out + value, "")).toBe(
			"cba",
		);
	});

	it("start from the first value without one", () => {
		expect(reduce([1, 2, 3], (sum, value) => sum + value)).toBe(6);
		expect(reduceRight([1, 2, 3], (out, value) => out - value)).toBe(0);
	});

	it("throw on empty without an initial value, as the native method does", () => {
		const empty: number[] = [];
		expect(() => reduceRight(empty, (a, b) => a + b)).toThrow(TypeError);
		expect(() => reduce(empty, (a, b) => a + b)).toThrow(TypeError);
		expect(reduce(empty, (a, b) => a + b, 5)).toBe(5);
	});

	it("an explicit undefined initial value counts", () => {
		expect(reduce([1], (acc: unknown) => acc, undefined)).toBeUndefined();
	});
});

describe("groupBy, countBy, keyBy and partition", () => {
	it("group values under their keys in a null-prototype object", () => {
		const groups = groupBy([6.1, 4.2, 6.3], (n) => Math.floor(n));
		expect(Object.getPrototypeOf(groups)).toBeNull();
		expect({ ...groups }).toEqual({ 4: [4.2], 6: [6.1, 6.3] });
		const named = groupBy(["__proto__", "constructor"], (s) => s);
		expect(Object.keys(named)).toEqual(["__proto__", "constructor"]);
		expect(groupBy(new Map([["a", 1]]), (_v, key) => key).a).toEqual([1]);
	});

	it("keyBy keeps the last value per key", () => {
		expect({
			...keyBy(
				[
					{ id: "a", n: 1 },
					{ id: "a", n: 2 },
				],
				(row) => row.id,
			),
		}).toEqual({
			a: { id: "a", n: 2 },
		});
	});

	it("keyBy keeps a __proto__ key as an own entry, not the prototype", () => {
		const rows: { id: string; isAdmin?: boolean }[] = JSON.parse(
			'[{"id":"__proto__","isAdmin":true},{"id":"bob"}]',
		);
		const index = keyBy(rows, (row) => row.id);
		expect(Object.getPrototypeOf(index)).toBeNull();
		expect(Object.keys(index)).toEqual(["__proto__", "bob"]);
		expect(Object.hasOwn(index, "__proto__")).toBe(true);
		expect((index as Record<string, unknown>).isAdmin).toBeUndefined();
	});

	it("partition splits into pass and fail", () => {
		expect(partition([1, 2, 3, 4], (n) => n % 2 === 0)).toEqual([
			[2, 4],
			[1, 3],
		]);
		expect(partition({ a: 1 }, () => false)).toEqual([[], [1]]);
	});

	it("partition narrows with a type guard", () => {
		const mixed: (number | string)[] = [1, "a", 2];
		const [strings, numbers]: [string[], number[]] = partition(
			mixed,
			(value): value is string => typeof value === "string",
		);
		expect(strings).toEqual(["a"]);
		expect(numbers).toEqual([1, 2]);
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
		[
			forEach,
			forEachRight,
			map,
			flatMap,
			filter,
			reject,
			find,
			findLast,
			some,
			every,
			reduce,
			reduceRight,
			groupBy,
			countBy,
			keyBy,
			partition,
			minBy,
			maxBy,
			sumBy,
			meanBy,
			sortBy,
		].map((helper) => [helper.name, helper] as const),
	)(
		"%s rejects a non-function callback before walking the collection",
		(_name, helper) => {
			const call = helper as (collection: never, callback: never) => unknown;
			expect(() => call([] as never, "key" as never)).toThrow(TypeError);
			expect(() => call(null as never, "key" as never)).toThrow(TypeError);
			expect(() => call([1] as never, "key" as never)).toThrow(TypeError);
		},
	);
});

describe("sortBy and orderBy", () => {
	it("rejects malformed key lists before reading the collection", () => {
		const hole = Array(1) as never[];
		const key = () => 1;
		expect(() => sortBy([1], hole)).toThrow(TypeError);
		expect(() => orderBy([], hole)).toThrow(TypeError);
		expect(() => sortBy([], [key, "key" as never])).toThrow(TypeError);
		expect(() => orderBy(null, [key, "key" as never])).toThrow(TypeError);
	});

	it("rejects holes in sort directions", () => {
		expect(() => orderBy([], [() => 1], Array(1))).toThrow(TypeError);
	});

	it("keeps collection order when no sort keys are supplied", () => {
		expect(sortBy([2, 1], [])).toEqual([2, 1]);
	});

	const rows = [
		{ name: "b", age: 2 },
		{ name: "a", age: 3 },
		{ name: "b", age: 1 },
	];

	it("sort stably by one key or several in turn", () => {
		expect(sortBy(rows, (r) => r.name).map((r) => r.age)).toEqual([3, 2, 1]);
		expect(
			sortBy(rows, [(r) => r.name, (r) => r.age]).map((r) => r.age),
		).toEqual([3, 1, 2]);
		expect(sortBy({ x: "b", y: "a" }, (v) => v)).toEqual(["a", "b"]);
	});

	it("sortBy keeps nullish keys last", () => {
		const withNil = [{ n: 1 }, { n: undefined }, { n: 3 }, { n: null }];
		expect(sortBy(withNil, (r) => r.n).map((r) => r.n)).toEqual([
			1,
			3,
			undefined,
			null,
		]);
	});

	it("orderBy checks its orders before calling any key function", () => {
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

	it("order numbers and bigints exactly, strings by code units", () => {
		expect(sortBy([2n, 1.5, 1n, 2 ** 53, 2n ** 53n + 1n], (n) => n)).toEqual([
			1n,
			1.5,
			2n,
			2 ** 53,
			2n ** 53n + 1n,
		]);
		expect(sortBy(["b", "B", "a"], (s) => s)).toEqual(["B", "a", "b"]);
	});

	it("refuse a bad key whether or not it is ever compared", () => {
		expect(() => sortBy([1], () => NaN)).toThrow(RangeError);
		expect(() => sortBy([{ n: NaN }, { n: null }], (r) => r.n)).toThrow(
			RangeError,
		);
		expect(() => sortBy([{}], (v) => v as never)).toThrow(TypeError);
		const untied = [
			{ a: 1, b: NaN },
			{ a: 2, b: 0 },
		];
		expect(() => sortBy(untied, [(r) => r.a, (r) => r.b])).toThrow(RangeError);
		const mixed: { a: number; b: number | string }[] = [
			{ a: 1, b: "x" },
			{ a: 2, b: 3 },
		];
		expect(() => sortBy(mixed, [(r) => r.a, (r) => r.b])).toThrow(TypeError);
		expect(() => sortBy([true, false], (v) => v as never)).toThrow(TypeError);
		expect(() => minBy([1, "a"], (v) => v)).toThrow(
			"cannot order a string key against a number key",
		);
	});
});

describe("minBy, maxBy, sumBy and meanBy", () => {
	it("meanBy cancels the rounding remainder after finite overflow", () => {
		const max = Number.MAX_VALUE;
		expect(meanBy([max, max, max, -max, -max, -max], (n) => n)).toBe(0);
	});

	it("meanBy preserves subnormal terms after large terms cancel", () => {
		const large = 2 ** 1023;
		const tiny = Number.MIN_VALUE;
		expect(
			meanBy(
				[large, large, -large, -large, tiny, tiny, tiny, tiny, tiny],
				(n) => n,
			),
		).toBe(tiny);
	});

	it("meanBy avoids finite overflow with one callback per entry", () => {
		const max = Number.MAX_VALUE;
		const source = new Map([
			["a", max],
			["b", max],
			["c", -max],
		]);
		const calls: string[] = [];
		const result = meanBy(source, (value, key, collection) => {
			expect(collection).toBe(source);
			calls.push(key);
			return value;
		});
		expect(result).toBe(max / 3);
		expect(calls).toEqual(["a", "b", "c"]);
		expect(meanBy([max, max], (n) => n)).toBe(max);
		expect(sumBy([max, max], (n) => n)).toBe(Infinity);
	});

	it("add and average numbers", () => {
		expect(sumBy([{ n: 4 }, { n: 2 }], (r) => r.n)).toBe(6);
		expect(sumBy(null, () => 1)).toBe(0);
		expect(meanBy(new Set([1, 2, 3]), (n) => n)).toBe(2);
		expect(meanBy([], (n: number) => n)).toBeNaN();
		expect(() => sumBy(["1"], (s) => s as never)).toThrow(TypeError);
	});
});
