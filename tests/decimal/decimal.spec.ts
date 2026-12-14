import { inspect } from "node:util";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { Decimal } from "../../src/decimal/index.ts";
import { d, seededRandom } from "./helpers.ts";

const MAX_INPUT_LENGTH = 2 * Decimal.MAX_EXPONENT + Decimal.MAX_DIGITS + 32;

describe("fresh arithmetic results", () => {
	it("returns isolated base Decimals from shortcuts and calculations", () => {
		const annotation = Symbol("annotation");
		class Annotated extends Decimal {
			[annotation] = "operand";
		}
		const zero = new Annotated("-0");
		const value = new Annotated("1.25");
		const cases = [
			["add to zero", zero.add(value), "1.25"],
			["add zero", value.add(zero), "1.25"],
			["add two zeros", zero.add(zero), "0"],
			["add primitive to zero", zero.add("1.25"), "1.25"],
			["add", value.add(value), "2.5"],
			["subtract from zero", zero.subtract(value), "-1.25"],
			["subtract zero", value.subtract(zero), "1.25"],
			["subtract two zeros", zero.subtract(zero), "0"],
			["subtract", value.subtract(value), "0"],
			["multiply", value.multiply(value), "1.5625"],
			["divide zero", zero.divide(value, { precision: 1 }), "0"],
			["divide", value.divide(value), "1"],
			["remainder", value.remainder(value), "0"],
			["negate", value.negate(), "-1.25"],
			["negate zero", zero.negate(), "0"],
			["abs of a positive", value.abs(), "1.25"],
			["abs of zero", zero.abs(), "0"],
			["abs of a negative", new Annotated("-1.25").abs(), "1.25"],
			["unchanged round", value.round(2, "floor"), "1.25"],
			["unchanged round of zero", zero.round(), "0"],
			["round", value.round(1, "halfEven"), "1.2"],
			["sqrt of zero", zero.sqrt({ precision: 1 }), "0"],
			["sqrt", new Annotated("6.25").sqrt({ precision: 2 }), "2.5"],
		] as const;
		const seen = new Set<Decimal>([zero, value]);
		for (const [operation, result, expected] of cases) {
			expect.soft(seen.has(result), operation).toBe(false);
			seen.add(result);
			expect
				.soft(Object.getPrototypeOf(result), operation)
				.toBe(Decimal.prototype);
			expect.soft(Reflect.ownKeys(result), operation).toEqual([]);
			expect.soft(result.toString(), operation).toBe(expected);
			Object.assign(result, { [annotation]: operation });
		}
		expect(zero[annotation]).toBe("operand");
		expect(value[annotation]).toBe("operand");
	});
});

describe("construction", () => {
	it("counts coefficient digits on both sides of the 64-bit boundary", () => {
		for (const value of [2n ** 64n - 1n, 2n ** 64n, 2n ** 64n + 1n]) {
			expect(d(value).compare(10n ** 19n)).toBe(1);
			expect(d(value).compare(2n * 10n ** 19n)).toBe(-1);
			expect(d(-value).divide(value).toString()).toBe("-1");
		}
	});

	it("counts coefficient digits without rounding up to a power of ten", () => {
		expect(d(10n ** 19n - 1n).compare("9999999999999999999.1")).toBe(-1);
	});

	it("reads decimal strings, with or without exponent", () => {
		expect(d("1e3").toString()).toBe("1000");
		expect(d("1E3").toString()).toBe("1000");
		expect(d("  +1.5  ").toString()).toBe("1.5");
		expect(d(".5").toString()).toBe("0.5");
		expect(d("-.5").toString()).toBe("-0.5");
		expect(d("5.").toString()).toBe("5");
		expect(d("007").toString()).toBe("7");
		expect(d(" +.5e1 ").toString()).toBe("5");
		expect(d("-1.5E+3").toString()).toBe("-1500");
		expect(d("1234e-2").toString()).toBe("12.34");
		expect(d("1.2345678901234567890123e5").toString()).toBe(
			"123456.78901234567890123",
		);
	});

	it("reads every spelling of zero as 0", () => {
		for (const zero of [
			"0",
			"+0",
			"-0",
			" 0",
			"0.",
			".0",
			"0.000",
			"0e5",
			"-0e-5",
			"0e99999999",
		]) {
			expect(d(zero).toString()).toBe("0");
		}
	});

	it("reads a number through its shortest round-trip string", () => {
		expect(d(0.1).toString()).toBe("0.1");
		expect(d(0.1).add(0.2).toString()).toBe("0.3");
		expect(d(-0).toString()).toBe("0");
		expect(d(1e21).toString()).toBe("1000000000000000000000");
		expect(d(1.5e-7).toString()).toBe("0.00000015");
		expect(d(Number.MAX_VALUE).toNumber()).toBe(Number.MAX_VALUE);
		expect(d(Number.MIN_VALUE).toNumber()).toBe(Number.MIN_VALUE);
		expect(d(5e-324).toString()).toBe("5e-324");
	});

	it("reads a bigint and another Decimal", () => {
		expect(d(2n ** 64n).toString()).toBe("18446744073709551616");
		expect(d(-10n).toString()).toBe("-10");
		expect(new Decimal(d("2.5")).toString()).toBe("2.5");
	});

	it("refuses malformed strings and non-finite numbers with RangeError", () => {
		for (const bad of [
			"",
			" ",
			"abc",
			"1.2.3",
			"1,000",
			"--1",
			".",
			"e5",
			"1e",
			"1e1.5",
			"0x10",
		]) {
			expect(() => d(bad), bad).toThrow(RangeError);
		}
		expect(() => d("Infinity")).toThrow(/invalid decimal string: "Infinity"/);
		for (const bad of [
			Number.NaN,
			Number.POSITIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
		]) {
			expect(() => d(bad)).toThrow(RangeError);
		}
	});

	it("refuses other types with TypeError", () => {
		for (const bad of [
			null,
			undefined,
			true,
			{},
			[],
			[5],
			new Date(5),
			Symbol("x"),
		]) {
			expect(() => new Decimal(bad as never)).toThrow(TypeError);
		}
	});

	it("cuts long bad input in the error message", () => {
		const bad = `${"1".repeat(40)}x`;
		expect(() => d(bad)).toThrow(
			`invalid decimal string: "${"1".repeat(40)}"...`,
		);
		expect(() => d(`${"x".repeat(39)}😀`)).toThrow(
			`invalid decimal string: "${"x".repeat(39)}"...`,
		);
	});

	it("rejects malformed strings near the input limit", () => {
		const shapes = (n: number) => [
			`${"1".repeat(n)}x`,
			`.${"1".repeat(n - 1)}x`,
			`-${"1".repeat(n - 1)}x`,
			`${"1".repeat(n - 2)}.x`,
			`${"1".repeat(n - 2)}ex`,
			`${" ".repeat(n)}x`,
			`${" ".repeat(Math.floor(n / 2))}1${" ".repeat(Math.ceil(n / 2) - 2)}x`,
		];
		for (const bad of shapes(MAX_INPUT_LENGTH - 1)) {
			expect(() => d(bad)).toThrow(RangeError);
		}
	});
});

describe("bounds", () => {
	it("exposes them as read-only statics", () => {
		expect(Decimal.MAX_DIGITS).toBe(10_000);
		expect(Decimal.MAX_EXPONENT).toBe(10_000);
		expect(Decimal.MAX_PRECISION).toBe(10_000);
		for (const name of ["MAX_DIGITS", "MAX_EXPONENT", "MAX_PRECISION"]) {
			expect(Reflect.set(Decimal, name, 5)).toBe(false);
		}
	});

	it("counts significant digits, so trailing and leading zeros are free", () => {
		const max = "9".repeat(Decimal.MAX_DIGITS);
		expect(d(max).toPlainString()).toBe(max);
		expect(d(`1${"0".repeat(10_000)}`).equals("1e10000")).toBe(true);
		expect(d(`0.${"0".repeat(9_999)}1`).equals("1e-10000")).toBe(true);
		expect(() => d(`${max}9`)).toThrowError(
			new RangeError("result exceeds 10000 digits"),
		);
	});

	it("bounds the stored exponent, not the written one", () => {
		expect(d("10e-10001").equals("1e-10000")).toBe(true);
		expect(d("0.1e10001").equals("1e10000")).toBe(true);
		expect(d(`${"7".repeat(10_000)}e10000`).toString()).toBe(
			`7.${"7".repeat(9999)}e+19999`,
		);
		for (const bad of [
			"1e10001",
			"-1e10001",
			"1e-10001",
			"1e1000000",
			`1e${"9".repeat(400)}`,
		]) {
			expect(() => d(bad), bad).toThrow("exponent out of range");
		}
	});

	it("caps the input length", () => {
		expect(() => d("1".repeat(MAX_INPUT_LENGTH + 1))).toThrow(
			`decimal string longer than ${String(MAX_INPUT_LENGTH)} characters`,
		);
	});

	it("refuses bigints past every Decimal", () => {
		expect(() => d(10n ** 30_000n)).toThrow("exponent out of range");
		expect(() => d(10n ** 30_000n + 1n)).toThrow("result exceeds 10000 digits");
		expect(d(10n ** 10_000n).equals("1e10000")).toBe(true);
	});

	it("applies to results, after normalizing", () => {
		expect(() => d("1e9999").add("1e-9999")).toThrow(
			"result exceeds 10000 digits",
		);
		expect(() => d("9".repeat(5001)).multiply("9".repeat(5000))).toThrow(
			RangeError,
		);
		expect(() => d("1e10000").multiply(10)).toThrow("exponent out of range");
		expect(
			d(5n ** 10_000n)
				.multiply(2n ** 10_000n)
				.equals("1e10000"),
		).toBe(true);
		expect(
			d(1)
				.subtract("1e-10000")
				.equals(`0.${"9".repeat(10_000)}`),
		).toBe(true);
		expect(
			d("1e9999")
				.subtract(`${"9".repeat(9999)}.9`)
				.equals("0.1"),
		).toBe(true);
	});
});

describe("arithmetic", () => {
	it("subtracts the stored value of a Decimal subclass", () => {
		class Overridden extends Decimal {
			override negate(): Decimal {
				return d(100);
			}
		}
		expect(d(4).subtract(new Overridden(3)).toString()).toBe("1");
		expect(Decimal.prototype.abs.call(new Overridden(-3)).toString()).toBe("3");
	});

	it("subtracts without calling a subclass add override", () => {
		class Overridden extends Decimal {
			override add(): Decimal {
				return d(100);
			}
		}
		expect(new Overridden(4).subtract(3).toString()).toBe("1");
	});

	it("adds, subtracts and multiplies exactly", () => {
		expect(d("50000000000").add("0.00000000000000000005").toString()).toBe(
			"50000000000.00000000000000000005",
		);
		expect(d("0.1").add("0.1").add("0.1").toString()).toBe("0.3");
		expect(d("1").subtract("0.0000000000000000001").toString()).toBe(
			"0.9999999999999999999",
		);
		expect(
			d("0.0000000000000000000025")
				.multiply("400000000000000000000")
				.toString(),
		).toBe("1");
		expect(d("1.5").multiply(-2).toString()).toBe("-3");
		expect(d(2).add(1n).toString()).toBe("3");
	});

	it("prints a zero result as 0", () => {
		expect(d("100").subtract("100").toString()).toBe("0");
		expect(d("1.5").subtract("1.5").toString()).toBe("0");
		expect(d("1000").multiply(0).toString()).toBe("0");
		expect(d(0).negate().toString()).toBe("0");
	});

	it("negates and takes the absolute value", () => {
		expect(d("5").negate().toString()).toBe("-5");
		expect(d("-1.50").negate().toString()).toBe("1.5");
		expect(d("-1.5").abs().toString()).toBe("1.5");
		expect(d("1.5").abs().toString()).toBe("1.5");
		const widest = d(
			`-${"7".repeat(Decimal.MAX_DIGITS)}e${String(Decimal.MAX_EXPONENT)}`,
		);
		expect(widest.negate().toString()).toBe(`7.${"7".repeat(9999)}e+19999`);
		expect(widest.negate().negate().equals(widest)).toBe(true);
	});

	it("keeps small addends in running totals", () => {
		let total = d(0);
		for (let i = 0; i < 1400; i++) total = total.add(i % 2 ? "1e-9" : "1e9980");
		expect(total.toPlainString()).toBe(`7${"0".repeat(9982)}.0000007`);
	});
});

describe("comparison", () => {
	it("uses stored values for Decimal equality and ordering", () => {
		class Overridden extends Decimal {
			override compare(): -1 | 0 | 1 {
				return 0;
			}
		}
		const value = new Overridden(3);
		expect(value.equals(2)).toBe(false);
		expect(value.lessThan(4)).toBe(true);
		expect(value.lessThanOrEqual(2)).toBe(false);
		expect(value.greaterThan(2)).toBe(true);
		expect(value.greaterThanOrEqual(4)).toBe(false);
	});

	it("compare refuses a receiver that is not a Decimal", () => {
		expect(() => Decimal.prototype.compare.call("5" as never, 3)).toThrow(
			TypeError,
		);
	});

	it("orders by value, whatever the written form", () => {
		expect(d("1.10").compare("1.1")).toBe(0);
		expect(d("-2").compare(1)).toBe(-1);
		expect(
			d("0.00000000000000000000255").compare("0.0000000000000000000025"),
		).toBe(1);
		expect(d("-0.001").compare("-0.01")).toBe(1);
		expect(d("1e-9999").compare("1e9999")).toBe(-1);
		expect(d(0).compare("-0")).toBe(0);
		expect(d("0.1").compare(0.1)).toBe(0);
		expect(d(2n ** 60n).compare(2 ** 60)).toBe(-1);
		expect(d(2 ** 60).toString()).toBe("1152921504606847000");
	});

	it("answers the relational methods", () => {
		const a = d("0.0000000000000000000025");
		const b = d("0.00000000000000000000255");
		expect(a.lessThan(b)).toBe(true);
		expect(a.lessThanOrEqual(a)).toBe(true);
		expect(a.lessThanOrEqual(b)).toBe(true);
		expect(b.lessThanOrEqual(a)).toBe(false);
		expect(b.greaterThan(a)).toBe(true);
		expect(b.greaterThanOrEqual("0.00000000000000000000255")).toBe(true);
		expect(b.greaterThanOrEqual(a)).toBe(true);
		expect(a.greaterThanOrEqual(b)).toBe(false);
		expect(a.greaterThan(b)).toBe(false);
		expect(d("2.50").equals("2.5")).toBe(true);
		expect(d("2.5").equals(2.51)).toBe(false);
	});

	it("sorts with the static compare", () => {
		const values = ["10", "9", "-1e3", "9.5", "0.1e2"].map((s) => d(s));
		expect(values.toSorted(Decimal.compare).map(String)).toEqual([
			"-1000",
			"9",
			"9.5",
			"10",
			"10",
		]);
		expect(Decimal.compare("1", 2)).toBe(-1);
	});

	it("converts the other argument as the constructor does", () => {
		expect(() => d(1).compare("x")).toThrow(RangeError);
		expect(() => d(1).equals(Number.NaN)).toThrow(RangeError);
		expect(() => d(1).lessThan(null as never)).toThrow(TypeError);
	});

	it("agrees with scaling on 1,000 seeded pairs", () => {
		const rand = seededRandom(0xdec23c3);
		const scaled = (i: bigint, e: number, k: number) =>
			e > k ? i * 10n ** BigInt(e - k) : i;
		for (let n = 0; n < 1000; n++) {
			const ai = BigInt(rand()) - 2_147_483_648n;
			const bi = BigInt(rand() % 1000) - 500n;
			const ae = (rand() % 81) - 40;
			const be = (rand() % 81) - 40;
			const low = Math.min(ae, be);
			const x = scaled(ai, ae, low);
			const y = scaled(bi, be, low);
			expect(
				d(`${String(ai)}e${String(ae)}`).compare(`${String(bi)}e${String(be)}`),
			).toBe(x < y ? -1 : x > y ? 1 : 0);
		}
	});

	it("orders extreme exponents and wide coefficients", () => {
		const values = ["1e9999", "1e-9999", "-1e9999", "-1e-9999"].map(d);
		expect(values.toSorted(Decimal.compare).map(String)).toStrictEqual([
			"-1e+9999",
			"-1e-9999",
			"1e-9999",
			"1e+9999",
		]);
		const wide = [d(`1${"9".repeat(9999)}`), d(`2${"9".repeat(9999)}`)];
		expect(wide[0].compare(wide[1])).toBe(-1);
	});

	it("compares bigints with trailing zeros within the exponent bound", () => {
		expect(
			d(12_345_678_901n * 10n ** 10_000n).compare(
				12_345_678_901n * 10n ** 10_000n,
			),
		).toBe(0);
	});
});

describe("conversion", () => {
	it("reports fractional bigint conversion using the stored value", () => {
		class Overridden extends Decimal {
			override toString(): string {
				throw new TypeError("override");
			}
		}
		expect(() => new Overridden("1.5").toBigInt()).toThrow(
			new RangeError('"1.5" is not an integer'),
		);
	});

	it("serializes and inspects a Decimal subclass using its stored value", () => {
		class Overridden extends Decimal {
			override toString(): string {
				return "100";
			}
		}
		const value = new Overridden(3);
		expect(JSON.stringify(value)).toBe('"3"');
		expect(inspect(value)).toBe("Decimal { 3 }");
	});

	it("formats cross-realm Intl.Locale values with their intrinsic tags", () => {
		const locale = runInNewContext('new Intl.Locale("de-DE")') as Intl.Locale;
		Object.defineProperty(locale, "toString", { value: () => "en-US" });
		expect(d("1234.5").toLocaleString(locale)).toBe("1.234,5");
		expect(d("1234.5").toLocaleString([locale, "en-US"])).toBe("1.234,5");
	});

	it("reads locale indices without calling the supplied map method", () => {
		const locales = Object.assign(["de-DE"], { map: () => ["ar-EG"] });
		expect(d("1234.5").toLocaleString(locales)).toBe("1.234,5");
	});

	it("bounds locale lists before and during indexed traversal", () => {
		let hasCalls = 0;
		const overlong = new Proxy(new Array<string>(100_000), {
			has(target, key) {
				hasCalls++;
				return Reflect.has(target, key);
			},
		});
		expect(() => d(1).toLocaleString(overlong)).toThrow(/255/);
		expect(hasCalls).toBe(0);

		const firstTooLong = ["a".repeat(255), "en-US"];
		Object.defineProperty(firstTooLong, "1", {
			get() {
				throw new Error("read after locale length limit");
			},
		});
		expect(() => d(1).toLocaleString(firstTooLong)).toThrow(RangeError);
	});

	it("uses the same locale length snapshot for the bound and traversal", () => {
		let coercions = 0;
		let hasCalls = 0;
		const locales = new Proxy([] as string[], {
			get(target, key, receiver) {
				if (key === "length") {
					return { valueOf: () => (coercions++ === 0 ? 0 : 1_000) };
				}
				return Reflect.get(target, key, receiver);
			},
			has(target, key) {
				hasCalls++;
				return Reflect.has(target, key);
			},
		});
		d(1).toLocaleString(locales);
		expect(hasCalls).toBe(0);
		expect(coercions).toBe(1);
	});

	it("truncates the locale array length before reading entries", () => {
		const locales = new Proxy(["not a tag"], {
			get(target, key, receiver) {
				return key === "length" ? 0.5 : Reflect.get(target, key, receiver);
			},
		});
		expect(d(1).toLocaleString(locales)).toBe(d(1).toLocaleString());
	});

	it("delegates locale canonicalization to Intl.NumberFormat", () => {
		const canonicalize = vi.spyOn(Intl, "getCanonicalLocales");
		try {
			expect(d("1234.5").toLocaleString(["DE-de", "de-DE"])).toBe("1.234,5");
			expect(canonicalize).not.toHaveBeenCalled();
		} finally {
			canonicalize.mockRestore();
		}
	});

	it("checks the exact magnitude against Number.MAX_VALUE for Intl", () => {
		const max = BigInt(Number.MAX_VALUE);
		const options = {
			notation: "scientific",
			maximumSignificantDigits: 21,
		} as const;
		expect(d(max).toLocaleString("en-US", options)).toBe(
			"1.79769313486231570815E308",
		);
		expect(d(-max).toLocaleString("en-US", options)).toBe(
			"-1.79769313486231570815E308",
		);
		for (const overflow of [max + 1n, -max - 1n, "1.7976931348623158e308"]) {
			expect(() => d(overflow).toLocaleString("en-US", options)).toThrow(
				RangeError,
			);
		}
	});

	it("prints plain while that pads at most 64 zeros, then scientific", () => {
		expect(d("1e64").toString()).toBe(`1${"0".repeat(64)}`);
		expect(d("1e65").toString()).toBe("1e+65");
		expect(d("-25e64").toString()).toBe(`-25${"0".repeat(64)}`);
		expect(d("25e65").toString()).toBe("2.5e+66");
		expect(d("1e-65").toString()).toBe(`0.${"0".repeat(64)}1`);
		expect(d("1e-66").toString()).toBe("1e-66");
		expect(d("-12e-66").toString()).toBe(`-0.${"0".repeat(64)}12`);
		expect(d("12e-67").toString()).toBe("1.2e-66");
	});

	it("expands any value with toPlainString", () => {
		expect(d("1e10000").toPlainString()).toBe(`1${"0".repeat(10_000)}`);
		expect(d("-1e-10000").toPlainString()).toBe(`-0.${"0".repeat(9999)}1`);
		expect(d("-12.5").toPlainString()).toBe("-12.5");
		expect(d(0).toPlainString()).toBe("0");
	});

	it("reads every printed form back to the same value", () => {
		for (const shape of [
			"0",
			"1e65",
			"-1.5e-70",
			"1e10000",
			"1e-10000",
			`${"7".repeat(10_000)}e10000`,
			`-${"7".repeat(10_000)}e-10000`,
		]) {
			const value = d(shape);
			expect(d(value.toString()).equals(value)).toBe(true);
			expect(d(value.toPlainString()).equals(value)).toBe(true);
			expect(d(JSON.parse(JSON.stringify(value)) as string).equals(value)).toBe(
				true,
			);
		}
	});

	it("serializes as its string in JSON and template literals", () => {
		expect(JSON.stringify({ price: d("1.50") })).toBe('{"price":"1.5"}');
		expect(`${d("2.5")}`).toBe("2.5");
	});

	it("returns the nearest number", () => {
		for (const s of [
			"0.1",
			"123.456",
			"1e9999",
			"-1.5e-9999",
			"1.00000000000000011102230246251565404236316680908203126",
			"2.47032822920623272089e-324",
			"1.797693134862315807937289714053e308",
		]) {
			expect(d(s).toNumber(), s).toBe(Number(s));
		}
		const next = seededRandom(0x5eed);
		const rand = () => next() >>> 8;
		for (let n = 0; n < 2000; n++) {
			const digits = Array.from(
				{ length: 18 + (rand() % 30) },
				() => rand() % 10,
			).join("");
			const s = `${String(1 + (rand() % 9))}.${digits}e${String((rand() % 600) - 300)}`;
			expect(d(s).toNumber()).toBe(Number(s));
		}
	});

	it("returns a bigint for an integer and refuses a fraction", () => {
		expect(d("1.2e3").toBigInt()).toBe(1200n);
		expect(d("-7").toBigInt()).toBe(-7n);
		expect(d(0).toBigInt()).toBe(0n);
		expect(() => d("1.5").toBigInt()).toThrow(RangeError);
		expect(() => d(`1.${"1".repeat(9999)}`).toBigInt()).toThrow(
			`"1.${"1".repeat(38)}"... is not an integer`,
		);
	});

	it("formats with Intl.NumberFormat without losing digits", () => {
		expect(
			d("12345678901234567.25").toLocaleString("en-US", {
				maximumFractionDigits: 2,
			}),
		).toBe("12,345,678,901,234,567.25");
		expect(d("1234.5678").toLocaleString("de-DE")).toBe("1.234,568");
		expect(d("0.5").toLocaleString("en-US", { style: "percent" })).toBe("50%");
		expect(
			d(String(Number.MAX_VALUE)).toLocaleString("en-US").length,
		).toBeGreaterThan(300);
		expect(() => d("1e309").toLocaleString()).toThrow(RangeError);
		expect(() => d("-1e400").toLocaleString()).toThrow(RangeError);
		expect(() =>
			d("1.5e-330").toLocaleString("en-US", { notation: "scientific" }),
		).toThrow(RangeError);
		expect(
			d("5e-324").toLocaleString("en-US", { notation: "scientific" }),
		).toBe("5E-324");
		expect(d(0).toLocaleString("en-US")).toBe("0");
	});

	it("reads locales as Intl does", () => {
		expect(d("1234.5").toLocaleString(["de-DE", "en-US"])).toBe("1.234,5");
		expect(d("1234.5").toLocaleString(new Intl.Locale("de-DE"))).toBe(
			"1.234,5",
		);
		expect(
			d("1234.5").toLocaleString([new Intl.Locale("de-DE"), "en-US"]),
		).toBe("1.234,5");
		expect(d("1234.5").toLocaleString([])).toBe(
			new Intl.NumberFormat().format(1234.5),
		);
		expect(() => d(1).toLocaleString("a".repeat(256))).toThrow(/255/);
		expect(() => d(1).toLocaleString(Array(64).fill("en-US"))).toThrow(/255/);
		expect(() => d(1).toLocaleString("not a tag")).toThrow(RangeError);
		for (const bad of [null, 5, [5], [null], ["en-US", {}]]) {
			expect(() => d(1).toLocaleString(bad as never)).toThrow(TypeError);
		}
	});

	it("refuses implicit conversion", () => {
		const value: unknown = d(5);
		expect(() => d(5).valueOf()).toThrow(TypeError);
		expect(() => (value as number) + 1).toThrow(TypeError);
		expect(() => (value as number) < 6).toThrow(TypeError);
	});

	it("shows its value when inspected", () => {
		expect(inspect(d("1.50"))).toBe("Decimal { 1.5 }");
		expect(inspect({ total: d("-1e100") })).toBe(
			"{ total: Decimal { -1e+100 } }",
		);
	});
});
