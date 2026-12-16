import { inspect } from "node:util";
import { runInNewContext } from "node:vm";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
	Decimal,
	type DecimalInput,
	type DivideOptions,
	type RoundingMode,
} from "../../src/decimal/index.ts";
import { d } from "./helpers.ts";

const MAX_INPUT_LENGTH = 2 * Decimal.MAX_EXPONENT + Decimal.MAX_DIGITS + 32;

describe("construction", () => {
	it("compares large integer coefficients without losing low digits", () => {
		expect(d(10n ** 19n - 1n).compare("9999999999999999999.1")).toBe(-1);
		expect(d(2n ** 64n + 1n).compare(2n ** 64n)).toBe(1);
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
		expect(d(" +0012.500E-2\n").toString()).toBe("0.125");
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
		const existing = d("2.5");
		expect(new Decimal(existing).toString()).toBe("2.5");
		expect(new Decimal(existing)).not.toBe(existing);
		expect(d(9007199254740993n).toString()).toBe("9007199254740993");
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
			"1 2",
			"1_000",
			"1😀",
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
			Object.create(null),
			Object(1),
			Array(1),
			Uint8Array.of(1),
			new Map(),
			() => 1,
			[1].values(),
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
		expect(d(`0${max}0`).equals(`${max}e1`)).toBe(true);
		expect(() => d(`${max}9`)).toThrowError(
			new RangeError("result exceeds 10000 digits"),
		);
	});

	it("bounds the stored exponent, not the written one", () => {
		expect(d("10e-10001").equals("1e-10000")).toBe(true);
		expect(d("0.1e10001").equals("1e10000")).toBe(true);
		for (const bad of [
			"1e10001",
			"-1e10001",
			"1e-10001",
			"1.5e-10000",
			"1e1000000",
			"1e99999999999999999999",
		]) {
			expect(() => d(bad), bad).toThrow(
				new RangeError("exponent out of range"),
			);
		}
	});

	it("caps the input length", () => {
		expect(d(`${" ".repeat(MAX_INPUT_LENGTH - 1)}1`).toString()).toBe("1");
		expect(() => d("1".repeat(MAX_INPUT_LENGTH + 1))).toThrow(
			`decimal string longer than ${String(MAX_INPUT_LENGTH)} characters`,
		);
	});

	it("applies the exponent and digit limits to bigints after trimming zeros", () => {
		const power = 10n ** BigInt(Decimal.MAX_EXPONENT);
		expect(d(power).equals("1e10000")).toBe(true);
		expect(() => d(power * 10n)).toThrow(
			new RangeError("exponent out of range"),
		);
		expect(() => d(power + 1n)).toThrow(
			new RangeError("result exceeds 10000 digits"),
		);
	});

	it("applies to results, after normalizing", () => {
		expect(() => d("1e10000").add(1)).toThrow(
			new RangeError("result exceeds 10000 digits"),
		);
		expect(() => d("9".repeat(Decimal.MAX_DIGITS)).multiply(2)).toThrow(
			RangeError,
		);
		expect(() => d("1e10000").multiply(10)).toThrow(
			new RangeError("exponent out of range"),
		);
		expect(d("5e9999").multiply(2).equals("1e10000")).toBe(true);
		expect(
			d(1)
				.subtract("1e-10000")
				.equals(`0.${"9".repeat(Decimal.MAX_DIGITS)}`),
		).toBe(true);
	});
});

describe("arithmetic", () => {
	it("accepts a Decimal subclass as an operand", () => {
		class Amount extends Decimal {}
		expect(d(4).subtract(new Amount(3)).toString()).toBe("1");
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
		expect(d("19.99").multiply(-3n).toString()).toBe("-59.97");
		expect(d("1.25").subtract(d(2)).toString()).toBe("-0.75");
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
		expect(d("-7e10000").negate().toString()).toBe("7e+10000");
	});

	it("retains small addends when larger terms cancel", () => {
		expect(d("1e20").add("1e-9").subtract("1e20").toString()).toBe(
			"0.000000001",
		);
	});
});

describe("comparison", () => {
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
		expect(d("9007199254740992").compare(9007199254740993n)).toBe(-1);
		expect(d("-1e-10000").compare("-2e-10000")).toBe(1);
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

	it("sorts by value, not by an overridden compare", () => {
		class Tied extends Decimal {
			override compare(): 0 {
				return 0;
			}
		}
		expect(
			[new Tied(4), new Tied(3)].toSorted(Decimal.compare).map(String),
		).toEqual(["3", "4"]);
	});

	it("converts the other argument as the constructor does", () => {
		expect(() => d(1).compare("x")).toThrow(RangeError);
		expect(() => d(1).equals(Number.NaN)).toThrow(RangeError);
		expect(() => d(1).lessThan(null as never)).toThrow(TypeError);
	});

	it("orders positive and negative values at extreme exponents", () => {
		const values = ["1e9999", "1e-9999", "-1e9999", "-1e-9999"].map(d);
		expect(values.toSorted(Decimal.compare).map(String)).toStrictEqual([
			"-1e+9999",
			"-1e-9999",
			"1e-9999",
			"1e+9999",
		]);
		expect(d(1200n).compare("12e2")).toBe(0);
	});
});

describe("conversion", () => {
	it("formats cross-realm Intl.Locale values with their intrinsic tags", () => {
		const locale = runInNewContext('new Intl.Locale("de-DE")') as Intl.Locale;
		expect(d("1234.5").toLocaleString(locale)).toBe("1.234,5");
		expect(d("1234.5").toLocaleString([locale, "en-US"])).toBe("1.234,5");
	});

	it("normalizes locale names and rejects oversized lists", () => {
		expect(d("1234.5").toLocaleString(["DE-de", "de-DE"])).toBe("1.234,5");
		expect(d(1).toLocaleString(new Array<string>(256))).toBe(
			d(1).toLocaleString(),
		);
		expect(() => d(1).toLocaleString(new Array<string>(257))).toThrow(
			RangeError,
		);

		// 32 seven-character tags plus 31 separators total 255 characters.
		const locales = new Array<string>(32).fill("de-Latn");
		expect(d("1234.5").toLocaleString(locales)).toBe("1.234,5");
		expect(() => d(1).toLocaleString([...locales, "en"])).toThrow(RangeError);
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
		expect(d("1e65").toPlainString()).toBe(`1${"0".repeat(65)}`);
		expect(d("-1e-66").toPlainString()).toBe(`-0.${"0".repeat(65)}1`);
		expect(d("-12.5").toPlainString()).toBe("-12.5");
		expect(d(0).toPlainString()).toBe("0");
	});

	it("reads every printed form back to the same value", () => {
		for (const shape of ["0", "1e65", "-1.5e-70", "12.34567890123456789"]) {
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
	});

	it("returns a bigint for an integer and refuses a fraction", () => {
		expect(d("1.2e3").toBigInt()).toBe(1200n);
		expect(d("-7").toBigInt()).toBe(-7n);
		expect(d(0).toBigInt()).toBe(0n);
		expect(d("9.007199254740993e15").toBigInt()).toBe(9007199254740993n);
		expect(() => d("1.5").toBigInt()).toThrow(RangeError);
		expect(() => d(`1.${"1".repeat(39)}`).toBigInt()).toThrow(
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
		expect(() => Number(value)).toThrow(TypeError);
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

describe("unchanged results", () => {
	class Tagged extends Decimal {
		tag = "operand";
	}
	const tagged = new Tagged("2.5");
	const zero = new Tagged(0);
	it.each([
		["add zero", () => tagged.add(0), tagged],
		["zero plus operand", () => d(0).add(tagged), tagged],
		["subtract zero", () => tagged.subtract(0), tagged],
		["abs of a non-negative value", () => tagged.abs(), tagged],
		["round at its own scale", () => tagged.round(1), tagged],
		["round past its own scale", () => tagged.round(3), tagged],
		["divide zero", () => zero.divide(3), zero],
		["sqrt zero", () => zero.sqrt(), zero],
	])("%s returns the same instance", (_name, run, expected) => {
		expect(run()).toBe(expected);
	});

	it.each([
		["zero minus operand", () => d(0).subtract(tagged), "-2.5"],
		["multiply by one", () => tagged.multiply(1), "2.5"],
		["remainder below divisor", () => tagged.remainder(3), "2.5"],
		["negate zero", () => zero.negate(), "0"],
	])("%s returns a new base Decimal", (_name, run, expected) => {
		const result = run();
		expect(result).not.toBe(tagged);
		expect(result).not.toBe(zero);
		expect(Object.getPrototypeOf(result)).toBe(Decimal.prototype);
		expect(result.toString()).toBe(expected);
	});
});

describe("toFixed sign", () => {
	it.each([
		["-0.004", 2, "-0.00"],
		["-0.4", 0, "-0"],
		["0.004", 2, "0.00"],
		["-0", 2, "0.00"],
		["0", 0, "0"],
		["-0.005", 2, "-0.01"],
	])("%s.toFixed(%i) is %s", (value, digits, expected) => {
		expect(d(value).toFixed(digits)).toBe(expected);
	});

	it("keeps the sign under an explicit mode, while round returns 0", () => {
		expect(d("-0.5").toFixed(0, "halfEven")).toBe("-0");
		expect(d("-0.5").round().toString()).toBe("0");
	});
});

describe("divide and sqrt options", () => {
	it.each([
		[{}, "0.3333333333333333333333333333333333"],
		[
			{ precision: undefined, roundingMode: undefined },
			"0.3333333333333333333333333333333333",
		],
		[
			{ precision: null, roundingMode: null },
			"0.3333333333333333333333333333333333",
		],
		[{ precision: 3 }, "0.333"],
		[{ precision: 3, roundingMode: "ceil" }, "0.334"],
	])("divide(3, %o)", (options, expected) => {
		expect(
			d(1)
				.divide(3, options as never)
				.toString(),
		).toBe(expected);
	});

	it.each([
		[{ precision: Number.POSITIVE_INFINITY }, RangeError],
		[{ precision: "3" }, RangeError],
		[{ roundingMode: "up" }, RangeError],
		[{ roundingMode: 1 }, RangeError],
		[5, TypeError],
		[null, TypeError],
	])("rejects %o", (options, error) => {
		expect(() => d(1).divide(3, options as never)).toThrow(error);
		expect(() => d(2).sqrt(options as never)).toThrow(error);
	});
});

describe("types", () => {
	it("exposes the Decimal signatures", () => {
		expectTypeOf<DecimalInput>().toEqualTypeOf<
			Decimal | string | bigint | number
		>();
		expectTypeOf<DivideOptions>().toEqualTypeOf<{
			precision?: number;
			roundingMode?: RoundingMode;
		}>();
		expectTypeOf(Decimal).constructorParameters.toEqualTypeOf<[DecimalInput]>();
		expectTypeOf(Decimal.compare).toEqualTypeOf<
			(a: DecimalInput, b: DecimalInput) => -1 | 0 | 1
		>();
		expectTypeOf<Decimal["compare"]>().toEqualTypeOf<
			(other: DecimalInput) => -1 | 0 | 1
		>();
		expectTypeOf<Decimal["divide"]>().toEqualTypeOf<
			(other: DecimalInput, options?: DivideOptions) => Decimal
		>();
		expectTypeOf<Decimal["sqrt"]>().toEqualTypeOf<
			(options?: DivideOptions) => Decimal
		>();
		expectTypeOf<Decimal["round"]>().toEqualTypeOf<
			(digits?: number, mode?: RoundingMode) => Decimal
		>();
		expectTypeOf<Decimal["toFixed"]>().toEqualTypeOf<
			(digits?: number, mode?: RoundingMode) => string
		>();
		expectTypeOf<Decimal["toBigInt"]>().returns.toEqualTypeOf<bigint>();
		expectTypeOf<Decimal["valueOf"]>().returns.toEqualTypeOf<never>();
	});
});
