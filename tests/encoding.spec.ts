import { Buffer } from "node:buffer";
import { runInNewContext } from "node:vm";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
	type FromBase64Options,
	fromBase64,
	type ToBase64Options,
	toBase64,
} from "../src/encoding/base64.ts";
import { fromHex, toHex } from "../src/encoding/hex.ts";

type Input = string | ArrayBuffer | ArrayBufferView;
type Alphabet = "base64" | "base64url";

it("keeps the encoding signatures and optional fields", () => {
	expectTypeOf<ToBase64Options>().toEqualTypeOf<{
		alphabet?: Alphabet;
		omitPadding?: boolean;
	}>();
	expectTypeOf<FromBase64Options>().toEqualTypeOf<{ alphabet?: Alphabet }>();
	expectTypeOf(toBase64).toEqualTypeOf<
		(data: Input, options?: ToBase64Options) => string
	>();
	expectTypeOf(fromBase64).toEqualTypeOf<
		(text: string, options?: FromBase64Options) => Uint8Array
	>();
	expectTypeOf(toHex).toEqualTypeOf<(data: Input) => string>();
	expectTypeOf(fromHex).toEqualTypeOf<(text: string) => Uint8Array>();
});

it.each([
	["", "", ""],
	["f", "Zg==", "66"],
	["fo", "Zm8=", "666f"],
	["foo", "Zm9v", "666f6f"],
	["foob", "Zm9vYg==", "666f6f62"],
	["fooba", "Zm9vYmE=", "666f6f6261"],
	["foobar", "Zm9vYmFy", "666f6f626172"],
])("RFC 4648 section 10 for %j", (text, base64, hex) => {
	const bytes = new TextEncoder().encode(text);
	expect(toBase64(text)).toBe(base64);
	expect(fromBase64(base64)).toStrictEqual(bytes);
	expect(toHex(text)).toBe(hex);
	expect(fromHex(hex)).toStrictEqual(bytes);
});

it.each([
	["hi", "aGk=", "6869"],
	["é", "w6k=", "c3a9"],
	["😀", "8J+YgA==", "f09f9880"],
	["\ud800", "77+9", "efbfbd"],
	["\udfff", "77+9", "efbfbd"],
])("toBase64 and toHex encode %j as UTF-8", (text, base64, hex) => {
	expect(toBase64(text)).toBe(base64);
	expect(toHex(text)).toBe(hex);
});

it.each([
	["hex", toHex],
	["base64", toBase64],
] as const)(
	"matches Buffer across changing UTF-8 input sizes for %s",
	(format, encode) => {
		for (const text of [
			"é😀\ud800",
			"界😀\udfff".repeat(128),
			"界".repeat(16_384),
			"\ud800".padStart(16_385, "界"),
			"\udfff".padStart(32, "é"),
		]) {
			expect(encode(text)).toBe(Buffer.from(text).toString(format));
		}
	},
);

const bytes = new Uint8Array([0, 255]);
const padded = new Uint8Array([1, 2, 0, 255, 3]);
const shared = new Uint8Array(new SharedArrayBuffer(5));
shared.set(padded);

it.each<[string, Input]>([
	["Uint8Array", padded.subarray(2, 4)],
	["Uint16Array", new Uint16Array(padded.buffer, 2, 1)],
	["DataView", new DataView(padded.buffer, 2, 2)],
	["ArrayBuffer", bytes.buffer],
	["shared view", shared.subarray(2, 4)],
	["Buffer", Buffer.from(padded).subarray(2, 4)],
	["foreign buffer", runInNewContext("new Uint8Array([0, 255]).buffer")],
	[
		"foreign view",
		runInNewContext("new Uint8Array([1, 0, 255, 2]).subarray(1, 3)"),
	],
])("toBase64 and toHex use only the bytes of a %s", (_, input) => {
	expect(toBase64(input)).toBe("AP8=");
	expect(toHex(input)).toBe("00ff");
});

it("encodes empty views without including adjacent bytes", () => {
	const empty = padded.subarray(2, 2);
	expect(toBase64(empty)).toBe("");
	expect(toHex(empty)).toBe("");
});

it("encodes an out-of-bounds view of a shrunk buffer as empty", () => {
	const buffer = new ArrayBuffer(8, { maxByteLength: 8 });
	const view = new Uint8Array(buffer, 2, 4);
	buffer.resize(1);
	expect(toHex(view)).toBe("");
	expect(toBase64(view)).toBe("");
	expect(toBase64(view, { alphabet: "base64url" })).toBe("");
});

it("encodes the bytes of a DataView with an own constructor property", () => {
	const view = new DataView(padded.buffer, 2, 2);
	Object.defineProperty(view, "constructor", { value: Uint8Array });
	expect(toHex(view)).toBe("00ff");
	expect(toBase64(view)).toBe("AP8=");
});

const withOwn = <T extends object>(view: T, key: string, value: unknown) =>
	Object.defineProperty(view, key, { value });

it.each<[string, () => Input]>([
	[
		"null-prototype Uint8Array",
		() => Object.setPrototypeOf(new Uint8Array([0, 255]), null),
	],
	[
		"null-prototype DataView",
		() => Object.setPrototypeOf(new DataView(padded.buffer, 2, 2), null),
	],
	[
		"DataView with a lying prototype",
		() =>
			Object.setPrototypeOf(new DataView(padded.buffer, 2, 2), {
				buffer: new ArrayBuffer(5),
				byteOffset: 0,
				byteLength: 5,
			}),
	],
	[
		"DataView with an own byteOffset",
		() => withOwn(new DataView(padded.buffer, 2, 2), "byteOffset", 0),
	],
	[
		"DataView with an own byteLength",
		() => withOwn(new DataView(padded.buffer, 2, 2), "byteLength", 3),
	],
	[
		"Uint16Array with an own buffer",
		() =>
			withOwn(
				new Uint16Array(padded.buffer, 2, 1),
				"buffer",
				new ArrayBuffer(5),
			),
	],
])("toBase64 and toHex read the native byte range of a %s", (_, view) => {
	expect(toBase64(view())).toBe("AP8=");
	expect(toHex(view())).toBe("00ff");
});

it("encoders reject an object that only inherits from ArrayBuffer", () => {
	const counterfeit = Object.create(ArrayBuffer.prototype) as ArrayBuffer;
	expect(() => toHex(counterfeit)).toThrow(TypeError);
	expect(() => toBase64(counterfeit)).toThrow(TypeError);
});

it.each([
	{ data: 1 },
	{ data: null },
	{ data: [97] },
	{ data: { 0: 97, length: 1 } },
])("encoders reject $data", ({ data }) => {
	expect(() => toBase64(data as never)).toThrow(TypeError);
	expect(() => toHex(data as never)).toThrow(TypeError);
});

it.each([1, null, new String("0000")])(
	"decoders require primitive strings, received %j",
	(input) => {
		expect(() => fromBase64(input as never)).toThrow(TypeError);
		expect(() => fromHex(input as never)).toThrow(TypeError);
	},
);

describe("toBase64", () => {
	it.each<[ToBase64Options, string]>([
		[{}, "+/8="],
		[{ alphabet: "base64", omitPadding: false }, "+/8="],
		[{ alphabet: "base64", omitPadding: true }, "+/8"],
		[{ alphabet: "base64url" }, "-_8="],
		[{ alphabet: "base64url", omitPadding: true }, "-_8"],
	])("encodes with %j", (options, expected) => {
		expect(toBase64(new Uint8Array([251, 255]), options)).toBe(expected);
	});

	it("omits both padding characters", () => {
		expect(toBase64("f", { omitPadding: true })).toBe("Zg");
	});
});

it.each([
	null,
	{ alphabet: null, omitPadding: null },
	{ alphabet: undefined },
	false,
	5,
	"options",
])("uses standard base64 defaults for %j", (options) => {
	expect(toBase64(new Uint8Array([251, 255]), options as never)).toBe("+/8=");
	expect(fromBase64("+/8=", options as never)).toStrictEqual(
		new Uint8Array([251, 255]),
	);
});

it("rejects unknown alphabets", () => {
	const options = { alphabet: "hex" } as never;
	expect(() => toBase64("hi", options)).toThrow(TypeError);
	expect(() => fromBase64("aGk=", options)).toThrow(TypeError);
});

describe("fromBase64", () => {
	it.each<[string, Alphabet, number[]]>([
		["aGk=", "base64", [104, 105]],
		["aGk", "base64", [104, 105]],
		["+/8=", "base64", [251, 255]],
		["+/8", "base64", [251, 255]],
		["-_8=", "base64url", [251, 255]],
		["-_8", "base64url", [251, 255]],
		[" \tZ\ng\r=\f= ", "base64", [102]],
		["ab==", "base64", [0x69]],
		["ab", "base64", [0x69]],
		["abc=", "base64", [0x69, 0xb7]],
		["abc", "base64", [0x69, 0xb7]],
	])("decodes %j with %s", (text, alphabet, expected) => {
		expect(fromBase64(text, { alphabet })).toStrictEqual(
			new Uint8Array(expected),
		);
	});

	it("ignores unrelated decoder fields even for an incomplete final chunk", () => {
		const options = {
			alphabet: "base64url",
			lastChunkHandling: "strict",
			label: "token",
		} as const;
		expect(fromBase64("-_8", options)).toStrictEqual(
			new Uint8Array([251, 255]),
		);
	});

	it.each([
		"a",
		"abcdZ",
		"ab=",
		"abc==",
		"abcd=",
		"a===",
		"ab=c",
		"ab==ab",
		"a\vb",
		"a\u00a0b",
		"abé",
		"ab!",
		"-_",
	])("rejects malformed %j", (text) => {
		expect(() => fromBase64(text)).toThrow(SyntaxError);
	});

	it("rejects standard alphabet symbols in base64url", () => {
		expect(() => fromBase64("+/", { alphabet: "base64url" })).toThrow(
			SyntaxError,
		);
	});
});

it("toHex writes two lowercase digits per byte", () => {
	expect(toHex(new Uint8Array([0, 15, 255]))).toBe("000fff");
});

describe("fromHex", () => {
	it("reads either case", () => {
		expect(fromHex("00ff")).toStrictEqual(bytes);
		expect(fromHex("000fFF")).toStrictEqual(new Uint8Array([0, 15, 255]));
	});

	it.each(["abc", "zz", "0x00", " 00 ", "00\n0", "00gg"])(
		"rejects malformed %j",
		(text) => {
			expect(() => fromHex(text)).toThrow(SyntaxError);
		},
	);
});
