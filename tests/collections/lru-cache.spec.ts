import { describe, expect, it } from "vitest";
import { LRUCache } from "../../src/collections/index.ts";

const arrayKey = [1];
const objectKey = { id: 1 };
const functionKey = () => {};
const dateKey = new Date(0);

describe("LRUCache", () => {
	it("constructs empty with default capacity 1024 and validates capacity", () => {
		const cache = new LRUCache();
		expect(cache.size).toBe(0);
		expect(cache.capacity).toBe(1024);
		expect(Object.prototype.toString.call(cache)).toBe("[object LRUCache]");
		for (const capacity of ["3", 3n, true, null, {}, [3]])
			expect(() => new LRUCache(capacity as never)).toThrow(
				new TypeError("capacity must be a number"),
			);
		for (const capacity of [0, -1, 1.5, NaN, Infinity])
			expect(() => new LRUCache(capacity)).toThrow(RangeError);
	});

	it("compares keys with SameValueZero and returns exact stored values", () => {
		const cases: [string, unknown, unknown, boolean][] = [
			["string", "a", "a", true],
			["empty string", "", "", true],
			["Unicode string", "café😀", "café😀", true],
			["astral vs surrogate", "😀", "\ud83d", false],
			["NaN", NaN, NaN, true],
			["signed zero", -0, 0, true],
			["number", 1, 1, true],
			["bigint", 10n, 10n, true],
			["boolean", true, true, true],
			["undefined key", undefined, undefined, true],
			["symbol identity", Symbol.for("k"), Symbol.for("k"), true],
			["distinct symbols", Symbol("k"), Symbol("k"), false],
			["object identity", objectKey, objectKey, true],
			["structurally equal object", { id: 1 }, { id: 1 }, false],
			["array identity", arrayKey, arrayKey, true],
			["structurally equal array", [1], [1], false],
			["function identity", functionKey, functionKey, true],
			["Date identity", dateKey, dateKey, true],
		];
		for (const [label, stored, query, hit] of cases) {
			const value = { label };
			const cache = new LRUCache<unknown, typeof value>(2);
			expect(cache.set(stored, value)).toBe(cache);
			expect(cache.has(query)).toBe(hit);
			expect(cache.peek(query)).toBe(hit ? value : undefined);
			expect(cache.get(query)).toBe(hit ? value : undefined);
			expect(cache.values().next().value).toBe(value);
			expect(cache.size).toBe(1);
			if (hit) {
				expect(cache.delete(query)).toBe(true);
				expect(cache.has(stored)).toBe(false);
			}
		}
	});

	it("distinguishes a stored undefined from a missing key", () => {
		const cache = new LRUCache<string, undefined>(2);
		expect(cache.set("u", undefined)).toBe(cache);
		expect(cache.has("u")).toBe(true);
		expect(cache.peek("u")).toBeUndefined();
		expect(cache.get("u")).toBeUndefined();
		expect(cache.has("missing")).toBe(false);
		expect(cache.delete("missing")).toBe(false);
		expect(cache.size).toBe(1);
		expect([...cache.keys()]).toEqual(["u"]);
		expect([...cache.values()]).toEqual([undefined]);
	});

	it("refreshes recency on get and set only, never on has or peek", () => {
		const peeked = new LRUCache<string, number>(2).set("a", 1).set("b", 2);
		expect(peeked.has("a")).toBe(true);
		expect(peeked.peek("a")).toBe(1);
		peeked.set("c", 3);
		expect([...peeked.keys()]).toEqual(["b", "c"]);
		expect(peeked.has("a")).toBe(false);
		expect(peeked.get("missing")).toBeUndefined();
		expect(peeked.peek("missing")).toBeUndefined();

		const got = new LRUCache<string, number>(2).set("a", 1).set("b", 2);
		expect(got.get("a")).toBe(1);
		got.set("c", 3);
		expect([...got.keys()]).toEqual(["a", "c"]);
		expect(got.has("b")).toBe(false);

		const repeated = new LRUCache<number, number>(3);
		repeated.set(0, 0).set(1, 1).set(2, 2);
		expect(repeated.get(0)).toBe(0);
		expect(repeated.get(0)).toBe(0);
		expect(repeated.get(0)).toBe(0);
		repeated.set(3, 3);
		expect([...repeated.keys()]).toStrictEqual([2, 0, 3]);
		repeated.set(4, 4).set(5, 5).set(6, 6);
		expect([...repeated.keys()]).toStrictEqual([4, 5, 6]);
	});

	it("overwrites without evicting and evicts at capacity one", () => {
		const cache = new LRUCache<number, string>(2);
		cache.set(1, "foo").set(2, "bar").set(2, "baz");
		expect(cache.size).toBe(2);
		expect([...cache.entries()]).toEqual([
			[1, "foo"],
			[2, "baz"],
		]);
		cache.set(1, "qux");
		expect([...cache.entries()]).toEqual([
			[2, "baz"],
			[1, "qux"],
		]);
		expect(cache.capacity).toBe(2);

		const one = new LRUCache(1).set(1, "a");
		one.set(1, "z").set(2, "b");
		expect([...one]).toEqual([[2, "b"]]);
	});

	it("iterates entries oldest first across every view", () => {
		const entries: [number, string][] = [
			[1, "a"],
			[2, "b"],
			[3, "c"],
		];
		const cache = new LRUCache<number, string>(3);
		for (const [key, value] of entries) cache.set(key, value);
		expect([...cache.keys()]).toStrictEqual([1, 2, 3]);
		expect([...cache.values()]).toStrictEqual(["a", "b", "c"]);
		expect([...cache.entries()]).toStrictEqual(entries);
		expect([...cache]).toStrictEqual(entries);
		cache.get(1);
		expect([...cache.keys()]).toStrictEqual([2, 3, 1]);
	});

	it("forEach visits the original pairs despite callback mutations", () => {
		const cache = new LRUCache<string, number | undefined>(3)
			.set("a", 1)
			.set("b", undefined)
			.set("c", 3);
		cache.get("a");
		const context = {};
		const seen: [string, number | undefined][] = [];
		cache.forEach(function (this: unknown, value, key, receiver) {
			expect(this).toBe(context);
			expect(receiver).toBe(cache);
			seen.push([key, value]);
			if (key === "b") {
				receiver.set("c", 30);
				receiver.delete("a");
				receiver.set("d", 4);
			}
		}, context);
		expect(seen).toStrictEqual([
			["b", undefined],
			["c", 3],
			["a", 1],
		]);
		expect([...cache]).toStrictEqual([
			["b", undefined],
			["c", 30],
			["d", 4],
		]);
		expect(() => cache.forEach(undefined as never)).toThrow(
			new TypeError("callback must be a function"),
		);
	});

	it("iterators and forEach walk a snapshot taken when they start", () => {
		const evicting = new LRUCache<string, number>(2).set("a", 1).set("b", 2);
		const iterator = evicting.entries();
		evicting.set("c", 3);
		expect([...iterator]).toEqual([
			["a", 1],
			["b", 2],
		]);

		const cache = new LRUCache<string, number>(8)
			.set("a", 1)
			.set("b", 2)
			.set("c", 3);
		const byKeys: string[] = [];
		for (const key of cache.keys()) {
			if (byKeys.length === 3)
				throw new Error("keys iteration revisited an entry");
			byKeys.push(key);
			cache.get(key);
		}
		const byEntries: string[] = [];
		for (const [key, value] of cache) {
			if (byEntries.length === 3)
				throw new Error("entries iteration revisited an entry");
			byEntries.push(key);
			cache.set(key, value + 1);
		}
		const byForEach: string[] = [];
		cache.forEach((_, key) => {
			if (byForEach.length === 3) throw new Error("forEach revisited an entry");
			byForEach.push(key);
			cache.get(key);
		});
		expect([byKeys, byEntries, byForEach]).toStrictEqual([
			["a", "b", "c"],
			["a", "b", "c"],
			["a", "b", "c"],
		]);
		expect([...cache]).toStrictEqual([
			["a", 2],
			["b", 3],
			["c", 4],
		]);
	});

	it("deletes a key without disturbing recency and clears every entry", () => {
		const cache = new LRUCache<number, number>(3);
		cache.set(1, 0).set(2, 0).set(3, 0);
		expect(cache.delete(2)).toBe(true);
		expect(cache.has(2)).toBe(false);
		expect(cache.delete(2)).toBe(false);
		expect([...cache.keys()]).toEqual([1, 3]);
		cache.set(4, 0);
		expect([...cache.keys()]).toEqual([1, 3, 4]);
		cache.clear();
		expect(cache.size).toBe(0);
		expect([...cache]).toEqual([]);
		expect(cache.get(1)).toBeUndefined();
		expect([...cache.set(5, 6)]).toEqual([[5, 6]]);
	});

	it("works through a forwarding Proxy", () => {
		const cache = new Proxy(new LRUCache<number, string | undefined>(2), {});
		cache.set(NaN, undefined).set(-0, "zero");
		expect(cache.peek(NaN)).toBeUndefined();
		expect(cache.has(NaN)).toBe(true);
		expect(cache.peek(0)).toBe("zero");
	});
});
