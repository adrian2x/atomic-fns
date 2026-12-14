import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { toBase64, toHex } from "../src/encoding/index.ts";

/** RFC 4648 section 10. */
it.each([
	["", "", ""],
	["f", "Zg==", "66"],
	["fo", "Zm8=", "666f"],
	["foo", "Zm9v", "666f6f"],
	["foob", "Zm9vYg==", "666f6f62"],
	["fooba", "Zm9vYmE=", "666f6f6261"],
	["foobar", "Zm9vYmFy", "666f6f626172"],
])("encodes the RFC 4648 vector %j", (text, base64, hex) => {
	expect(toBase64(text)).toBe(base64);
	expect(toHex(text)).toBe(hex);
});

it.each([
	["é", "w6k=", "c3a9"],
	["😀", "8J+YgA==", "f09f9880"],
	["\uD800", "77+9", "efbfbd"],
])("encodes %j as UTF-8", (text, base64, hex) => {
	expect(toBase64(text)).toBe(base64);
	expect(toHex(text)).toBe(hex);
});

describe("toBase64 options", () => {
	it("selects the alphabet and omits padding only for true", () => {
		const bytes = Uint8Array.of(251, 255);
		expect(toBase64(bytes)).toBe("+/8=");
		expect(toBase64(bytes, { alphabet: "base64url" })).toBe("-_8=");
		expect(toBase64(bytes, { alphabet: "base64url", omitPadding: true })).toBe(
			"-_8",
		);
		expect(toBase64("f", { omitPadding: true })).toBe("Zg");
		expect(toBase64("f", { omitPadding: false })).toBe("Zg==");
		expect(toBase64("f", { omitPadding: "true" } as never)).toBe("Zg==");
	});

	it("keeps the existing nullish defaults", () => {
		expect(toBase64("hi", null as never)).toBe("aGk=");
		expect(toBase64("hi", { alphabet: null, omitPadding: null } as never)).toBe(
			"aGk=",
		);
	});

	it("rejects invalid alphabets without coercion or reading omitPadding", () => {
		const toString = vi.fn(() => {
			throw new RangeError("unexpected coercion");
		});
		const readOmitPadding = vi.fn(() => true);
		expect(() => toBase64("hi", { alphabet: "hex" as never })).toThrow(
			TypeError,
		);
		expect(() =>
			toBase64("hi", {
				alphabet: { toString } as never,
				get omitPadding() {
					return readOmitPadding();
				},
			}),
		).toThrow(TypeError);
		expect(toString).not.toHaveBeenCalled();
		expect(readOmitPadding).not.toHaveBeenCalled();
	});
});

it("encodes raw bytes from buffers, typed arrays and bounded DataViews", () => {
	const bytes = Uint8Array.of(0, 15, 251, 255, 0, 0);
	expect(toHex(bytes)).toBe("000ffbff0000");
	expect(toBase64(bytes.buffer)).toBe("AA/7/wAA");
	for (const view of [
		new Uint16Array(bytes.buffer, 2, 1),
		new DataView(bytes.buffer, 2, 2),
	]) {
		expect(toHex(view)).toBe("fbff");
		expect(toBase64(view)).toBe("+/8=");
	}
});

it("ignores own and inherited overrides on input views", () => {
	class TypedView extends Uint8Array {}
	const readOverride = vi.fn(() => {
		throw new Error("read overridden view property");
	});
	const overrides = {
		buffer: { get: readOverride },
		byteOffset: { get: readOverride },
		byteLength: { get: readOverride },
		toBase64: { get: readOverride },
		toHex: { get: readOverride },
	};
	Object.defineProperties(TypedView.prototype, overrides);
	const { buffer } = Uint8Array.of(0, 5, 6);
	const typed = Object.defineProperty(
		new TypedView(buffer, 1, 1),
		"byteLength",
		{
			value: 0,
		},
	);
	const data = new DataView(buffer, 1, 1);
	Object.setPrototypeOf(data, Object.create(DataView.prototype, overrides));
	for (const view of [typed, data]) {
		expect(toHex(view)).toBe("05");
		expect(toBase64(view)).toBe("BQ==");
	}
	expect(readOverride).not.toHaveBeenCalled();
});

it("accepts foreign buffers and views with a custom buffer tag", () => {
	const { buffer, view } = runInNewContext(`
		const { buffer } = Uint8Array.of(0, 5, 6);
		Object.defineProperty(buffer, Symbol.toStringTag, { value: "custom" });
		({ buffer, view: new DataView(buffer, 1, 1) });
	`) as { buffer: ArrayBuffer; view: DataView };
	expect(toHex(buffer)).toBe("000506");
	expect(toBase64(buffer)).toBe("AAUG");
	expect(toHex(view)).toBe("05");
	expect(toBase64(view)).toBe("BQ==");
});

it("encodes a shared buffer and the byte range of a shared view", () => {
	const buffer = new SharedArrayBuffer(4);
	new Uint8Array(buffer).set([0, 251, 255, 0]);
	const view = new DataView(buffer, 1, 2);
	expect(Reflect.apply(toHex, undefined, [buffer])).toBe("00fbff00");
	expect(Reflect.apply(toBase64, undefined, [buffer])).toBe("APv/AA==");
	expect(toHex(view)).toBe("fbff");
	expect(toBase64(view, { alphabet: "base64url", omitPadding: true })).toBe(
		"-_8",
	);
});

it("rejects values that are neither strings nor bytes", () => {
	expect(() => toHex(1 as never)).toThrow(TypeError);
	expect(() => toBase64(1 as never)).toThrow(TypeError);
});

it.each(["ArrayBuffer", "SharedArrayBuffer"])(
	"rejects a fake %s before reading its length",
	(tag) => {
		const fake = {
			[Symbol.toStringTag]: tag,
			get length(): never {
				throw new Error("read fake length");
			},
		};
		expect(() => toHex(fake as never)).toThrow(TypeError);
		expect(() => toBase64(fake as never)).toThrow(TypeError);
	},
);

it("digests shared WebAssembly storage when the constructor is hidden", () => {
	const script = `
		import assert from "node:assert/strict";
		Reflect.deleteProperty(globalThis, "SharedArrayBuffer");
		const { digest } = await import(process.argv[1]);
		const buffer = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer;
		const view = new Uint8Array(buffer);
		view[0] = 5;
		assert.equal(await digest("SHA-256", buffer), await digest("SHA-256", view));
	`;
	execFileSync(
		process.execPath,
		[
			"--input-type=module",
			"-e",
			script,
			new URL("../src/hash/digest.ts", import.meta.url).href,
		],
		{ stdio: "pipe" },
	);
});
