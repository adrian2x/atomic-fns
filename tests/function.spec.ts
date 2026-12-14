import { describe, expect, expectTypeOf, it } from "vitest";
import { LRUCache } from "../src/collections/index.ts";
import { memoize } from "../src/function/index.ts";

class Invoice {
	readonly id = 42;
}

const prices = new Map([["tea", 3]]);
const tags = new Set(["featured"]);
const page = {
	*[Symbol.iterator]() {
		yield "tea";
	},
};

describe("memoize", () => {
	it.each([
		{ name: "undefined", key: undefined, value: undefined },
		{ name: "null", key: null, value: null },
		{ name: "boolean", key: false, value: false },
		{ name: "signed zero", key: -0, repeat: 0, value: 0 },
		{ name: "NaN", key: NaN, value: NaN },
		{ name: "infinity", key: Infinity, value: false },
		{ name: "empty string", key: "", value: "" },
		{ name: "astral text", key: "tea 🍵", value: 3 },
		{ name: "bigint", key: 42n, value: 0n },
		{ name: "symbol", key: Symbol("invoice"), value: 42 },
		{ name: "record", key: { id: 42 }, value: "paid" },
		{
			name: "null-prototype record",
			key: Object.assign(Object.create(null), { id: 42 }),
			value: "paid",
		},
		{ name: "class instance", key: new Invoice(), value: "paid" },
		{ name: "empty array", key: [], value: 0 },
		{ name: "dense array", key: ["tea", "coffee"], value: 2 },
		{ name: "sparse array", key: new Array(2), value: 0 },
		{ name: "typed array", key: Uint8Array.of(42), value: 1 },
		{ name: "buffer", key: Uint8Array.of(42).buffer, value: 1 },
		{ name: "map", key: prices, value: 3 },
		{ name: "set", key: tags, value: true },
		{ name: "date", key: new Date("2026-01-01"), value: "new year" },
		{ name: "pattern", key: /tea/i, value: true },
		{ name: "function", key: () => "tea", value: "menu" },
		{ name: "iterable", key: page, value: 1 },
		{ name: "iterator", key: page[Symbol.iterator](), value: 1 },
		{ name: "promise", key: Promise.resolve("tea"), value: Promise.resolve(3) },
	])(
		"uses a $name first argument as the cache key",
		({ key, repeat = key, value }) => {
			let computations = 0;
			const quote = memoize((_: unknown, result: unknown) => {
				computations++;
				return result;
			});

			expect(quote(key, value)).toBe(value);
			expect(quote(repeat, "uncached")).toBe(value);
			expect(quote.cache.has(key)).toBe(true);
			expect(computations).toBe(1);
		},
	);

	it("keys records by identity unless a resolver says otherwise", () => {
		const quote = memoize((order: { drink: string }, price: number) => ({
			...order,
			price,
		}));
		const order = { drink: "tea" };
		const first = quote(order, 2);
		expect(quote(order, 4)).toBe(first);
		expect(quote({ ...order }, 3)).toEqual({ drink: "tea", price: 3 });
	});

	it("runs the resolver and computation with the receiver and arguments", () => {
		type Shop = { name: string; discount: number };
		const quote = memoize(
			function (this: Shop, drink: string, count: number) {
				return { drink, total: count * (3 - this.discount) };
			},
			function (this: Shop, drink: string, count: number) {
				return [this.name, drink, count].join(":");
			},
		);
		expectTypeOf<ThisParameterType<typeof quote>>().toEqualTypeOf<Shop>();
		expectTypeOf(quote).parameters.toEqualTypeOf<
			[drink: string, count: number]
		>();
		expectTypeOf(quote).returns.toEqualTypeOf<{
			drink: string;
			total: number;
		}>();

		const market = { name: "market", discount: 1, quote };
		const station = { name: "station", discount: 0, quote };
		const first = market.quote("tea", 2);
		expect(first).toEqual({ drink: "tea", total: 4 });
		expect(market.quote("tea", 2)).toBe(first);
		expect(market.quote("tea", 3)).toEqual({ drink: "tea", total: 6 });
		expect(market.quote("coffee", 2)).toEqual({ drink: "coffee", total: 4 });
		expect(station.quote("tea", 2)).toEqual({ drink: "tea", total: 6 });
		expect(quote.cache.get("market:tea:2")).toBe(first);
	});

	it("reads, writes and invalidates entries through the active cache", () => {
		const quote = memoize((_drink: string, price: number) => price);
		expect(quote("tea", 3)).toBe(3);
		const original = quote.cache;

		const specials = new LRUCache<unknown, number>(1);
		specials.set("tea", 2);
		quote.cache = specials;
		expect(quote("tea", 3)).toBe(2);
		expect(quote("coffee", 4)).toBe(4);
		expect(quote.cache.size).toBe(1);
		expect(quote.cache.get("coffee")).toBe(4);
		expect(quote.cache.delete("coffee")).toBe(true);
		expect(quote("coffee", 5)).toBe(5);
		quote.cache.clear();
		expect(quote("coffee", 6)).toBe(6);
		expect(original.get("tea")).toBe(3);
		expect(original.size).toBe(1);
	});

	it("propagates a custom cache write error", () => {
		const error = new RangeError("cache entry exceeds the size limit");
		class SizeLimitedCache extends Map<unknown, number> {
			override set(): never {
				throw error;
			}
		}

		const quote = memoize((drink: string) => drink.length);
		quote.cache = new SizeLimitedCache();

		expect(() => quote("tea")).toThrow(error);
	});

	it.each(["resolver", "callback"] as const)(
		"propagates a %s error without caching it",
		(source) => {
			const error = new RangeError("quote unavailable");
			let fail = true;
			let computed = false;
			const quote = memoize(
				(drink: string) => {
					computed = true;
					if (fail && source === "callback") throw error;
					return drink.length;
				},
				(drink) => {
					if (fail && source === "resolver") throw error;
					return drink;
				},
			);

			expect(() => quote("tea")).toThrow(error);
			expect(computed).toBe(source === "callback");
			expect(quote.cache.size).toBe(0);
			fail = false;
			expect(quote("tea")).toBe(3);
		},
	);

	it.each([
		["callback", () => memoize(undefined as never)],
		["resolver", () => memoize((name: string) => name, "name" as never)],
	] as const)("rejects a non-function %s", (_, create) => {
		expect(create).toThrow(TypeError);
	});
});
