import { afterEach, describe, expect, it, vi } from "vitest";
import { nanoid } from "../src/id/index.ts";

/** Web Crypto whose `getRandomValues` fills every byte with `byte`. */
function constantCrypto(byte: number) {
	return {
		getRandomValues: (array: Uint8Array<ArrayBuffer>) => array.fill(byte),
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("without Web Crypto", () => {
	it("throws TypeError from nanoid", () => {
		vi.stubGlobal("crypto", undefined);
		expect(() => nanoid()).toThrow(TypeError);
	});
});

describe("nanoid", () => {
	it("draws 21 URL-safe characters by default", () => {
		const id = nanoid();
		expect(id).toMatch(/^[A-Za-z0-9_-]{21}$/);
		expect(nanoid()).not.toBe(id);
	});

	it("takes a size and an alphabet, code points included", () => {
		expect(nanoid(8, "0123456789")).toMatch(/^\d{8}$/);
		const emoji = [...nanoid(10, "😀😃")];
		expect(emoji).toHaveLength(10);
		expect(emoji.every((c) => c === "😀" || c === "😃")).toBe(true);
		expect(nanoid(1)).toHaveLength(1);
	});

	it("takes an alphabet of 256 code points", () => {
		const alphabet = String.fromCodePoint(
			...Array.from({ length: 256 }, (_, i) => 0x1f300 + i),
		);
		const id = [...nanoid(4, alphabet)];
		expect(id).toHaveLength(4);
		for (const c of id) expect(alphabet).toContain(c);
	});

	it("draws every alphabet index and rejects out-of-range indices", () => {
		const bytes = [0, 3, 1, 255, 2, 4, 7, 5, 6];
		let offset = 0;
		vi.stubGlobal("crypto", {
			getRandomValues: (array: Uint8Array<ArrayBuffer>) => {
				for (let i = 0; i < array.length; i++)
					array[i] = bytes[offset++ % bytes.length];
				return array;
			},
		});
		expect(nanoid(6, "abc")).toBe("abcabc");
		vi.stubGlobal("crypto", constantCrypto(0));
		expect(nanoid(1024, "ab")).toBe("a".repeat(1024));
	});

	it("refuses sizes and alphabets out of range", () => {
		for (const size of [0, -1, 1.5, 1025, NaN])
			expect(() => nanoid(size)).toThrow(RangeError);
		expect(() => nanoid(5, "a")).toThrow(RangeError);
		expect(() => nanoid(5, "aab")).toThrow(RangeError);
		expect(() =>
			nanoid(
				5,
				String.fromCharCode(
					...Array.from({ length: 257 }, (_, i) => 0x100 + i),
				),
			),
		).toThrow(RangeError);
		expect(() => nanoid(5, "ab".repeat(300))).toThrow(RangeError);
		expect(() => nanoid(5, "ab\uD800")).toThrow(RangeError);
	});

	it("refuses a size or an alphabet of the wrong type", () => {
		expect(() => nanoid("8" as never)).toThrow(TypeError);
		expect(() => nanoid(null as never)).toThrow(TypeError);
		for (const alphabet of [1, ["a", "b"]]) {
			expect(() => nanoid(5, alphabet as never)).toThrowError(
				new TypeError("alphabet must be a string"),
			);
		}
	});
});
