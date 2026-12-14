import { expect, expectTypeOf, it } from "vitest";
import { LRUCache } from "../../src/collections/index.ts";

it("starts empty with a positive integer capacity and the LRUCache tag", () => {
	const cache = new LRUCache();
	expect(cache[Symbol.toStringTag]).toBe("LRUCache");
	expect(cache.size).toBe(0);
	expect(cache.capacity).toBe(1024);
	expect(new LRUCache(undefined).capacity).toBe(1024);
	for (const capacity of [1, 2 ** 53]) {
		const empty = new LRUCache(capacity);
		expect(empty.capacity).toBe(capacity);
		expect(empty.size).toBe(0);
	}
});

it("rejects invalid capacities and callbacks with the documented error classes", () => {
	const rangeError = expect.objectContaining({ constructor: RangeError });
	const typeError = expect.objectContaining({ constructor: TypeError });
	for (const capacity of [0, -0, -1, 1.5, NaN, Infinity, -Infinity])
		expect(() => new LRUCache(capacity)).toThrow(rangeError);
	for (const capacity of ["2", 2n, true, null, Symbol(), {}, [2], () => 2])
		expect(() => new LRUCache(capacity as never)).toThrow(typeError);
	const cache = new LRUCache();
	for (const callback of [undefined, null, {}])
		expect(() => cache.forEach(callback as never)).toThrow(typeError);
});

it("evicts by recency after has, peek and get", () => {
	const results = { has: true, peek: 1, get: 1 };
	for (const read of ["has", "peek", "get"] as const) {
		const cache = new Proxy(new LRUCache(2), {}).set("a", 1).set("b", 2);
		expect(cache.peek("missing")).toBeUndefined();
		expect(cache[read]("a")).toBe(results[read]);
		cache.set("c", 3);
		expect([...cache.keys()]).toEqual([read === "get" ? "a" : "b", "c"]);
		expect(cache.get(read === "get" ? "b" : "a")).toBeUndefined();
	}
});

it("uses SameValueZero and retains the original key on overwrite", () => {
	for (const key of [-0, 0, NaN]) {
		const alias = -key;
		const cache = new LRUCache(2).set(key, "old").set("other", "keep");
		expect(cache.peek(alias)).toBe("old");
		expect(cache.set(alias, "new")).toBe(cache);
		expect(cache.size).toBe(2);
		expect([...cache.keys()]).toStrictEqual(["other", key]);
		expect(cache.peek(alias)).toBe("new");
		cache.set(key, "latest");
		expect([...cache.values()]).toEqual(["keep", "latest"]);
		expect(cache.delete(alias)).toBe(true);
		expect(cache.has(key)).toBe(false);
		expect([...cache.keys()]).toEqual(["other"]);
	}
});

it("round-trips caller keys and values by identity", () => {
	const primitives = [undefined, null, false, NaN, -0, Infinity, 1n, ""];
	const records = [{ id: 1 }, Object.create(null) as unknown, new Map()];
	const arrays = [[], [1], Array(2), Uint8Array.of(1), new ArrayBuffer(1)];
	const builtins = [new Set(), new Date(0), /x/u, new URL("https://x.test")];
	const deferred = [() => 1, [1].values(), Promise.resolve(1)];
	const inputs = [
		primitives,
		["🚀", Symbol()],
		records,
		arrays,
		builtins,
		deferred,
	];
	for (const value of inputs.flat()) {
		const cache = new LRUCache(1).set(value, value);
		expect(cache.has(value)).toBe(true);
		expect(cache.get(value)).toBe(value);
	}
});

it("distinguishes stored undefined and compares object keys by identity", () => {
	const key = { id: 1 };
	const missing = { ...key };
	const cache = new LRUCache(2).set(key, undefined).set(undefined, undefined);
	expect(cache.peek(missing)).toBeUndefined();
	expect(cache.peek(key)).toBeUndefined();
	expect(cache.has(missing)).toBe(false);
	expect(cache.has(key)).toBe(true);
	expect([...cache.keys()]).toEqual([key, undefined]);
	expect(cache.get(key)).toBeUndefined();
	cache.set(missing, "new");
	expect(cache.has(undefined)).toBe(false);
	expect([...cache.keys()][0]).toBe(key);
});

it("deletes, clears and refills through a forwarding Proxy", () => {
	const cache = new Proxy(new LRUCache(1), {});
	expect(cache.set("a", 1)).toBe(cache);
	expect(JSON.stringify(cache)).toBe("{}");
	expect({ ...cache }).toStrictEqual({});
	expect(cache.delete("a")).toBe(true);
	expect(cache.delete("a")).toBe(false);
	expect(cache.set("b", 2).clear()).toBeUndefined();
	expect(cache.size).toBe(0);
	expect([...cache]).toEqual([]);
	cache.set("c", 3).set("d", 4);
	expect([...cache]).toEqual([["d", 4]]);
});

it("keeps iterator and callback snapshots across recency changes and deletes", () => {
	const cache = new LRUCache<string, number | undefined>(3);
	cache.set("a", 1).set("b", undefined).set("c", 3).get("a");
	const keys = cache.keys();
	const values = cache.values();
	const entries = cache.entries();
	const pairs = cache[Symbol.iterator]();
	expect(entries.next().value).toEqual(["b", undefined]);
	const seen: [string, number | undefined][] = [];
	cache.forEach(function (this: typeof seen, value, key, receiver) {
		expect(this).toBe(seen);
		expect(receiver).toBe(cache);
		this.push([key, value]);
		if (key === "b") {
			receiver.set("c", 30).delete("a");
			receiver.set("d", 4);
		}
	}, seen);
	const original = [
		["b", undefined],
		["c", 3],
		["a", 1],
	];
	expect(seen).toStrictEqual(original);
	expect([...keys]).toEqual(["b", "c", "a"]);
	expect([...values]).toEqual([undefined, 3, 1]);
	expect([...entries]).toEqual(original.slice(1));
	expect([...pairs]).toEqual(original);
	expect([...cache]).toEqual([
		["b", undefined],
		["c", 30],
		["d", 4],
	]);
});

it("forEach visits entries independently of a subclass's filtered iteration", () => {
	class FilteredCache extends LRUCache<string, number> {
		minimum = 2;
		override entries() {
			return super.entries().filter(([, value]) => value >= this.minimum);
		}
	}
	const cache = new FilteredCache(2).set("a", 1).set("b", 2);
	expectTypeOf(cache).toEqualTypeOf<FilteredCache>();
	const seen: string[] = [];
	cache.forEach(function (this: unknown, _, key, receiver) {
		expect(this).toBeUndefined();
		expectTypeOf(receiver).toEqualTypeOf<FilteredCache>();
		seen.push(key);
	});
	expect(seen).toEqual(["a", "b"]);
	expect([...cache.keys()]).toEqual(seen);
});

it("preserves typed lookups and iteration", () => {
	type Cache = LRUCache<string, number>;
	type Lookup = (key: string) => number | undefined;
	type Write = (key: string, value: number) => Cache;
	expectTypeOf<Cache["set"]>().toEqualTypeOf<Write>();
	type Pairs = IteratorObject<[string, number]>;
	expectTypeOf<Cache["get" | "peek"]>().toEqualTypeOf<Lookup>();
	expectTypeOf<Cache["keys"]>().returns.toEqualTypeOf<IteratorObject<string>>();
	expectTypeOf<Cache["values"]>().returns.toEqualTypeOf<
		IteratorObject<number>
	>();
	expectTypeOf<
		Cache["entries" | typeof Symbol.iterator]
	>().returns.toEqualTypeOf<Pairs>();
});
