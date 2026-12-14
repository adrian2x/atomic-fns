import { throws } from "node:assert/strict";
import { expect, expectTypeOf, it } from "vitest";
import {
	type FormatBytesOptions,
	formatBytes,
	mean,
} from "../src/number/index.ts";

const max = Number.MAX_VALUE;
const tiny = Number.MIN_VALUE;

function* readings() {
	yield 2;
	yield 4;
}

it.each<[string, unknown, number | typeof TypeError]>([
	["dense array without modifying it", Object.freeze([4, 2, 8, 6]), 5],
	["empty array", [], NaN],
	["set", new Set([2, 4]), 3],
	[
		"map values",
		new Map([
			["morning", 2],
			["evening", 6],
		]).values(),
		4,
	],
	["generator", readings(), 3],
	["float typed array", new Float64Array([0.5, 1.5]), 1],
	["byte buffer", Buffer.from([2, 4]), 3],
	["positive finite overflow", [max, max], max],
	["negative finite overflow", [-max, -max], -max],
	["cancellation after finite overflow", [max, max, -max, -max], 0],
	["cancellation retains a small term", [1e16, 1, -1e16], 1 / 3],
	[
		"overflow and cancellation retain subnormal terms",
		[max, max, -max, -max, tiny, tiny, tiny, tiny, tiny],
		tiny,
	],
	["normal halfway rounds down to even", [1, 1 + Number.EPSILON], 1],
	["subnormal halfway rounds down to even", [0, tiny], 0],
	["subnormal halfway rounds up to even", [tiny, 2 * tiny], 2 * tiny],
	["a negative mean rounds to negative zero", [-tiny, 0], -0],
	["zero input has a positive zero mean", [-0], 0],
	["positive infinity", [max, max, Infinity], Infinity],
	["negative infinity", [max, max, -Infinity], -Infinity],
	["opposite infinities", [Infinity, -Infinity], NaN],
	["NaN among finite values", [1, NaN], NaN],
	["NaN alongside infinity", [Infinity, NaN], NaN],
	["null", null, TypeError],
	["undefined", undefined, TypeError],
	["boolean", false, TypeError],
	["number", 5, TypeError],
	["empty string iterable", "", NaN],
	["numeric string iterable", "12", TypeError],
	["astral string iterable", "📈", TypeError],
	["bigint", 1n, TypeError],
	["symbol", Symbol("reading"), TypeError],
	["array-like record", { length: 1, 0: 2 }, TypeError],
	["null-prototype record", Object.create(null), TypeError],
	["raw array buffer", new ArrayBuffer(8), TypeError],
	["map entries", new Map([["morning", 2]]), TypeError],
	["date", new Date(0), TypeError],
	["regexp", /2/, TypeError],
	["generator function", readings, TypeError],
	["promise", Promise.resolve([2, 4]), TypeError],
	["sparse array", Array<number>(2), TypeError],
	["mixed numeric and boolean elements", [1, true], TypeError],
	["bigint typed array", new BigInt64Array([2n, 4n]), TypeError],
	["invalid element after a non-finite number", [Infinity, null], TypeError],
])("mean handles %s", (_label, input, expected) => {
	const calculate = () => mean(input as Iterable<number>);
	if (typeof expected === "number") expect(calculate()).toBe(expected);
	else throws(calculate, { constructor: expected });
});

const binary = Object.freeze({ binary: true });

it.each<
	[
		string,
		[unknown, FormatBytesOptions?],
		string | typeof RangeError | typeof TypeError,
	]
>([
	["default SI scale", [1000], "1 kB"],
	["just below SI promotion", [999.49], "999 B"],
	["SI promotion by rounding", [999.5], "1 kB"],
	["below SI promotion after scaling", [999_499], "999 kB"],
	["SI promotion after scaling", [999_500], "1 MB"],
	["printed decimal tie", [1005], "1.01 kB"],
	["negative printed decimal tie", [-1005], "-1.01 kB"],
	["two-digit mantissa", [12_345_678], "12.3 MB"],
	["three-digit mantissa", [123_456_789], "123 MB"],
	["fractional byte", [0.5], "0.5 B"],
	["zero", [0], "0 B"],
	["negative zero", [-0], "0 B"],
	["negative magnitude that rounds to zero", [-0.001], "0 B"],
	["subnormal byte", [tiny], "0 B"],
	["gigabyte", [1e9], "1 GB"],
	["terabyte", [1e12], "1 TB"],
	["petabyte", [1e15], "1 PB"],
	["exabyte", [1e18], "1 EB"],
	["zettabyte", [1e21], "1 ZB"],
	["SI unit cap", [1e30], "1,000,000 YB"],
	["IEC below promotion", [1023, binary], "1,023 B"],
	["IEC promotion by rounding", [1023.5, binary], "1 KiB"],
	["IEC power of 1024", [1536, binary], "1.5 KiB"],
	["IEC promotion after scaling", [1_048_575, binary], "1 MiB"],
	["gibibyte", [2 ** 30, binary], "1 GiB"],
	["tebibyte", [2 ** 40, binary], "1 TiB"],
	["pebibyte", [2 ** 50, binary], "1 PiB"],
	["exbibyte", [2 ** 60, binary], "1 EiB"],
	["zebibyte", [2 ** 70, binary], "1 ZiB"],
	["IEC unit cap", [2 ** 90, binary], "1,024 YiB"],
	[
		"locale tag with explicit SI",
		[1536, { locale: "de", binary: false }],
		"1,54 kB",
	],
	[
		"locale list with IEC",
		[1536, { locale: ["de", "en-US"], binary: true }],
		"1,5 KiB",
	],
	["locale object", [1234567, { locale: new Intl.Locale("de") }], "1,23 MB"],
	["invalid locale option", [1536, { locale: "" }], RangeError],
	["NaN", [NaN], RangeError],
	["positive infinity", [Infinity], RangeError],
	["negative infinity", [-Infinity], RangeError],
	["numeric string", ["1536"], TypeError],
	["empty string", [""], TypeError],
	["astral string", ["📦"], TypeError],
	["bigint", [1536n], TypeError],
	["boolean", [true], TypeError],
	["null", [null], TypeError],
	["undefined", [undefined], TypeError],
	["symbol", [Symbol("bytes")], TypeError],
	["record", [{ size: 1536 }], TypeError],
	["null-prototype record", [Object.create(null)], TypeError],
	["date", [new Date(0)], TypeError],
	["regexp", [/1536/], TypeError],
	["array", [[1536]], TypeError],
	["sparse array", [Array<number>(1)], TypeError],
	["typed array", [new Uint8Array([0])], TypeError],
	["raw array buffer", [new ArrayBuffer(8)], TypeError],
	["map", [new Map([["size", 1536]])], TypeError],
	["set", [new Set([1536])], TypeError],
	["function", [() => 1536], TypeError],
	["iterator", [readings()], TypeError],
	["promise", [Promise.resolve(1536)], TypeError],
])("formatBytes handles %s", (_label, [input, options], expected) => {
	const format = () => formatBytes(input as number, options);
	if (typeof expected === "string") expect(format()).toBe(expected);
	else throws(format, { constructor: expected });
});

it("types the public number helpers and byte formatting options", () => {
	expectTypeOf<typeof mean>().toEqualTypeOf<
		(values: Iterable<number>) => number
	>();
	expectTypeOf<typeof formatBytes>().toEqualTypeOf<
		(n: number, options?: FormatBytesOptions) => string
	>();
	expectTypeOf<FormatBytesOptions>().toEqualTypeOf<{
		locale?: Intl.LocalesArgument;
		binary?: boolean;
	}>();
});
