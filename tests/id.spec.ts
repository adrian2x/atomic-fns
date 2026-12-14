import { afterEach, describe, expect, it, vi } from "vitest";
import { nanoid } from "../src/id/index.ts";

const urlAlphabet =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

function alphabetFrom(first: number, count: number): string {
	return String.fromCodePoint(
		...Array.from({ length: count }, (_, offset) => first + offset),
	);
}

describe("nanoid", () => {
	it.each<[string, Parameters<typeof nanoid>, number]>([
		["defaults", [], 21],
		["minimum size and default alphabet", [1, undefined], 1],
		["default size and decimal digits", [undefined, "0123456789"], 21],
		["maximum size and two astral symbols", [1024, "😀😃"], 1024],
		["mixed three-symbol alphabet", [8, "Qé😀"], 8],
		["256 astral symbols", [8, alphabetFrom(0x1f300, 256)], 8],
	])("generates an ID with %s", (_name, args, length) => {
		const id = nanoid(...args);
		const alphabet = new Set(args[1] ?? urlAlphabet);

		expect(typeof id).toBe("string");
		const symbols = [...id];
		expect(symbols).toHaveLength(length);
		expect(symbols.filter((symbol) => !alphabet.has(symbol))).toEqual([]);
	});

	it.each<[string, unknown[], new () => Error]>([
		["size zero", [0], RangeError],
		["negative zero size", [-0], RangeError],
		["negative size", [-1], RangeError],
		["fractional size", [1.5], RangeError],
		["size above 1024", [1025], RangeError],
		["NaN size", [NaN], RangeError],
		["infinite size", [Infinity], RangeError],
		["numeric string size", ["8"], TypeError],
		["null size", [null], TypeError],
		["boolean size", [true], TypeError],
		["bigint size", [8n], TypeError],
		["symbol size", [Symbol("size")], TypeError],
		["array size", [[8]], TypeError],
		["null alphabet", [8, null], TypeError],
		["numeric alphabet", [8, 12], TypeError],
		["symbol alphabet", [8, Symbol("a")], TypeError],
		["array alphabet", [8, ["a", "b"]], TypeError],
		["empty alphabet", [8, ""], RangeError],
		["one astral symbol", [8, "😀"], RangeError],
		["duplicate astral symbol", [8, "😀a😀"], RangeError],
		["lone high surrogate", [8, "ab\uD800"], RangeError],
		["lone low surrogate", [8, "ab\uDC00"], RangeError],
		["257 distinct symbols", [8, alphabetFrom(0x100, 257)], RangeError],
	])("rejects %s", (_name, args, error) => {
		expect(() => Reflect.apply(nanoid, undefined, args)).toThrow(
			expect.objectContaining({ constructor: error }),
		);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("gives each symbol equal weight with uniformly distributed bytes", () => {
		let next = 0;
		vi.stubGlobal("crypto", {
			getRandomValues(bytes: Uint8Array) {
				for (let i = 0; i < bytes.length; i++) bytes[i] = next++ % 256;
				return bytes;
			},
		});
		const symbols = [...nanoid(768, "Qé😀")];
		const hasDistinctPair = symbols.some(
			(s, i) => i % 2 === 1 && s !== symbols[i - 1],
		);
		expect(hasDistinctPair).toBe(true);
		for (const symbol of "Qé😀")
			expect(symbols.filter((s) => s === symbol)).toHaveLength(256);
	});

	it.each([
		["absent", undefined],
		["missing getRandomValues", {}],
	])("throws TypeError when Web Crypto is %s", (_name, crypto) => {
		vi.stubGlobal("crypto", crypto);
		expect(() => nanoid()).toThrow(
			expect.objectContaining({ constructor: TypeError }),
		);
	});
});
