import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { nanoid, uniqueId, uuid, uuidv7 } from "../src/id/index.ts";

const V4 =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const V7 =
	/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Web Crypto whose `getRandomValues` fills every byte with `byte`. */
function constantCrypto(byte: number) {
	return {
		getRandomValues: (array: Uint8Array<ArrayBuffer>) => array.fill(byte),
	};
}

/** The 48-bit Unix millisecond prefix of a v7 UUID. */
function timeOf(id: string): number {
	return Number.parseInt(id.replace(/-/g, "").slice(0, 12), 16);
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe("uniqueId", () => {
	it("counts from one across public imports and ignores extra arguments", async () => {
		expectTypeOf(uniqueId).parameters.toEqualTypeOf<[]>();
		expectTypeOf(uniqueId).returns.toEqualTypeOf<string>();
		const { uniqueId: fromRoot } = await import("../src/index.ts");
		expect(uniqueId()).toBe("1");
		expect(fromRoot()).toBe("2");
		const inputs = [
			["user_"],
			[""],
			[undefined],
			[null],
			[1],
			[Symbol("prefix")],
			[Object.create(null)],
			["user_", 1, null],
		];
		for (const [index, args] of inputs.entries()) {
			expect(Reflect.apply(uniqueId, undefined, args)).toBe(String(index + 3));
		}
		const url = new URL("../src/id/uniqueId.ts", import.meta.url);
		const copy = await import(`${url.href}?copy=second`);
		expect(copy.uniqueId()).toBe("11");
		expect(uniqueId()).toBe("12");
	});
});

describe("uuid", () => {
	it("is a v4 UUID", () => {
		const id = uuid();
		expect(id).toMatch(V4);
		expect(uuid()).not.toBe(id);
	});

	it("sets the version and variant when only getRandomValues is available", () => {
		vi.stubGlobal("crypto", constantCrypto(0xff));
		expect(uuid()).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
	});
});

describe("uuidv7", () => {
	it("orders ids across sequence exhaustion, clock changes and failed calls", async () => {
		// Start before the first timestamp even when other specs share this worker.
		vi.resetModules();
		const { uuidv7 } = await import("../src/id/index.ts");
		vi.useFakeTimers({ now: -1 });
		vi.stubGlobal("crypto", constantCrypto(0xff));
		expect(uuidv7).toThrow(RangeError);

		vi.setSystemTime(0);
		let last = uuidv7();
		expect(last).toBe("00000000-0000-77ff-bfff-ffffffffffff");
		for (let i = 0; i < 2048; i++) {
			const current = uuidv7();
			if (current <= last) expect.fail(`${current} did not sort after ${last}`);
			last = current;
		}
		expect(last).toBe("00000000-0000-7fff-bfff-ffffffffffff");
		const borrowed = uuidv7();
		expect(borrowed).toBe("00000000-0001-7000-bfff-ffffffffffff");
		expect(borrowed > last).toBe(true);

		vi.setSystemTime(1_700_000_000_000);
		const first = uuidv7();
		expect(first).toMatch(V7);
		expect(timeOf(first)).toBe(1_700_000_000_000);
		const second = uuidv7();
		vi.setSystemTime(1_699_999_999_000);
		const third = uuidv7();
		expect(first < second && second < third).toBe(true);
		vi.setSystemTime(1_700_000_000_001);
		vi.stubGlobal("crypto", constantCrypto(0));
		const next = uuidv7();
		expect(timeOf(next)).toBe(1_700_000_000_001);
		expect(next > third).toBe(true);
		vi.setSystemTime(2 ** 48);
		expect(uuidv7).toThrow(RangeError);
		vi.setSystemTime(1_700_000_000_000);
		expect(uuidv7()).toBe("018bcfe5-6801-7001-8000-000000000000");
	});
});

describe("without Web Crypto", () => {
	it("throws TypeError from every random id", () => {
		vi.stubGlobal("crypto", undefined);
		expect(() => uuid()).toThrow(TypeError);
		expect(() => uuidv7()).toThrow(TypeError);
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
