import { throws } from "node:assert/strict";
import { inspect } from "node:util";
import { expect, expectTypeOf, it } from "vitest";
import {
	Decimal,
	type DecimalInput,
	type DivideOptions,
	type RoundingMode,
} from "../../src/decimal/index.ts";

it("reads exact inputs and rejects unsupported values", () => {
	const existing = new Decimal("1.25");
	for (const [label, input, expected] of [
		["Decimal", existing, "1.25"],
		["bigint", 1152921504606846976n, "1152921504606846976"],
		["shortest number representation", 2 ** 60, "1152921504606847000"],
		["fractional number", 0.1, "0.1"],
		["negative zero", -0, "0"],
		["sign, exponent and whitespace", " +0012.500E-2\n", "0.125"],
		["leading dot", "-.5", "-0.5"],
		["trailing dot", "5.", "5"],
	] as const) {
		const result = new Decimal(input);
		expect(result.toString(), label).toBe(expected);
		if (input === existing) expect(result).not.toBe(existing);
	}
	for (const input of [
		"",
		" ",
		"1 2",
		"0x10",
		"1_000",
		"1e",
		"1😀",
		"Infinity",
		NaN,
		Infinity,
		-Infinity,
	]) {
		throws(
			() => new Decimal(input),
			{ constructor: RangeError },
			JSON.stringify(String(input)),
		);
	}
	for (const [label, input] of [
		["undefined", undefined],
		["null", null],
		["boolean", true],
		["symbol", Symbol()],
		["record", { value: "1" }],
		["null-prototype record", Object.create(null) as object],
		["boxed number", Object(1) as object],
		["empty array", []],
		["array", [1]],
		["sparse array", Array(1)],
		["typed array", Uint8Array.of(1)],
		["buffer", new ArrayBuffer(1)],
		["map", new Map()],
		["set", new Set([1])],
		["date", new Date(0)],
		["regexp", /1/],
		["function", () => 1],
		["iterator", [1].values()],
		["promise", Promise.resolve(1)],
	] as const) {
		throws(
			() => new Decimal(input as DecimalInput),
			{ constructor: TypeError },
			label,
		);
	}
});

it("enforces the documented input and result bounds", () => {
	expect([
		Decimal.MAX_DIGITS,
		Decimal.MAX_EXPONENT,
		Decimal.MAX_PRECISION,
	]).toEqual([10_000, 10_000, 10_000]);
	const coefficient = "9".repeat(10_000);
	const padded = `${" ".repeat(30_031)}1`;
	for (const [label, input, expected] of [
		["coefficient limit", coefficient, coefficient],
		["string length limit", padded, "1"],
		["upper exponent", "1e10000", "1e+10000"],
		["lower exponent", "1e-10000", "1e-10000"],
		["normalized lower exponent", "10e-10001", "1e-10000"],
		["bigint exponent", 10n ** 10_000n, "1e+10000"],
	] as const) {
		expect(new Decimal(input).toString(), label).toBe(expected);
	}
	for (const [label, calculate] of [
		["oversized string", () => new Decimal(`${padded} `)],
		["oversized coefficient", () => new Decimal(`${coefficient}1`)],
		[
			"oversized bigint coefficient",
			() => new Decimal(BigInt(`${coefficient}1`)),
		],
		["oversized bigint exponent", () => new Decimal(10n ** 10_001n)],
		["upper exponent exceeded", () => new Decimal("1e10001")],
		["normalized lower exponent exceeded", () => new Decimal("1.5e-10000")],
		[
			"sum exceeds coefficient bound",
			() => new Decimal(coefficient).add("0.1"),
		],
		[
			"product exceeds exponent bound",
			() => new Decimal("1e10000").multiply(10),
		],
		["quotient below exponent bound", () => new Decimal("1e-9990").divide(3)],
		[
			"root below exponent bound",
			() => new Decimal("2e-10000").sqrt({ precision: 10_000 }),
		],
		[
			"rounding carry exceeds exponent bound",
			() => new Decimal(`${coefficient}e9999`).round(-10_000, "ceil"),
		],
	] as const) {
		throws(calculate, { constructor: RangeError }, label);
	}
});

it("calculates exact sums, differences, products and signed remainders", () => {
	for (const [input, method, operand, expected] of [
		[0.1, "add", "0.2", "0.3"],
		["1e65", "add", 1, `1${"0".repeat(64)}1`],
		["1.25", "subtract", new Decimal(2), "-0.75"],
		["1.25", "subtract", "1.25", "0"],
		["19.99", "multiply", -3n, "-59.97"],
		["-7.5", "remainder", "2", "-1.5"],
		["7.5", "remainder", -2, "1.5"],
		[1, "remainder", "0.3", "0.1"],
	] as const) {
		expect(
			new Decimal(input)[method](operand).toString(),
			`${input} ${method} ${operand}`,
		).toBe(expected);
	}
	for (const method of ["divide", "remainder"] as const) {
		throws(
			() => new Decimal(1)[method]("-0"),
			{ constructor: RangeError },
			method,
		);
	}
});

it("returns fresh base values for arithmetic and rounding", () => {
	class TaggedDecimal extends Decimal {
		readonly label = "operand";
	}
	const zero = new TaggedDecimal(0);
	const value = Object.assign(new Decimal("1.25"), { label: "operand" });
	for (const [label, calculate, expected] of [
		["add to zero", () => zero.add(value), "1.25"],
		["add zero", () => value.add(zero), "1.25"],
		["subtract zero", () => value.subtract(zero), "1.25"],
		["subtract from zero", () => zero.subtract(value), "-1.25"],
		["multiply by one", () => value.multiply(1), "1.25"],
		["divide zero", () => zero.divide(3), "0"],
		["remainder below divisor", () => value.remainder(2), "1.25"],
		["absolute value", () => value.abs(), "1.25"],
		["negate", () => value.negate(), "-1.25"],
		["negate zero", () => zero.negate(), "0"],
		["round unchanged", () => value.round(2), "1.25"],
		["square root of zero", () => zero.sqrt(), "0"],
	] as const) {
		const result = calculate();
		expect(result.toString(), label).toBe(expected);
		expect(result.constructor, label).toBe(Decimal);
		expect(result, label).not.toHaveProperty("label");
		expect(result, label).not.toBe(calculate());
	}
	expect(value.negate().abs().toString()).toBe("1.25");
	expect(value.toString()).toBe("1.25");
	expect(zero.toString()).toBe("0");
});

it("divides and takes roots to the requested significant precision", () => {
	for (const [label, calculate, expected] of [
		["terminating quotient", () => new Decimal(1).divide(8), "0.125"],
		[
			"recurring quotient rounded up",
			() => new Decimal(2).divide(3),
			`0.${"6".repeat(33)}7`,
		],
		[
			"small recurring quotient",
			() => new Decimal("1e-30").divide(3, { precision: 3 }),
			`0.${"0".repeat(30)}333`,
		],
		[
			"precision at the limit",
			() => new Decimal(1).divide(3, { precision: 10_000 }),
			`0.${"3".repeat(10_000)}`,
		],
		[
			"quotient at the lower exponent bound",
			() => new Decimal("1e-9990").divide(3, { precision: 10 }),
			"3.333333333e-9991",
		],
		[
			"half-even quotient with an odd lower neighbor",
			() =>
				new Decimal(7).divide(2, { precision: 1, roundingMode: "halfEven" }),
			"4",
		],
		[
			"carry through nines",
			() => new Decimal("9.99").divide(1, { precision: 2 }),
			"10",
		],
		[
			"default root precision",
			() => new Decimal(2).sqrt(),
			"1.414213562373095048801688724209698",
		],
		["exact scaled root", () => new Decimal("6.25e-6").sqrt(), "0.0025"],
		[
			"half-even root with an odd lower neighbor",
			() =>
				new Decimal("12.25").sqrt({ precision: 1, roundingMode: "halfEven" }),
			"4",
		],
		[
			"root just above the tie",
			() => new Decimal("6.250000000000000001").sqrt({ precision: 1 }),
			"3",
		],
		[
			"root just below the tie",
			() => new Decimal("6.249999999999999999").sqrt({ precision: 1 }),
			"2",
		],
	] as const) {
		expect(calculate().toString(), label).toBe(expected);
	}
	const root = new Decimal("0.5").sqrt({
		precision: 10_000,
		roundingMode: "trunc",
	});
	const units = BigInt(root.toFixed(10_000).slice(2));
	const scaledHalf = 10n ** 20_000n / 2n;
	expect(units ** 2n <= scaledHalf).toBe(true);
	expect((units + 1n) ** 2n > scaledHalf).toBe(true);
	throws(() => new Decimal(-1).sqrt(), { constructor: RangeError });
});

it("applies every mode to positive and negative exact ties", () => {
	const ties = {
		ceil: ["3", "-2"],
		floor: ["2", "-3"],
		expand: ["3", "-3"],
		trunc: ["2", "-2"],
		halfCeil: ["3", "-2"],
		halfFloor: ["2", "-3"],
		halfExpand: ["3", "-3"],
		halfTrunc: ["2", "-2"],
		halfEven: ["2", "-2"],
	} as const satisfies Record<RoundingMode, readonly [string, string]>;
	for (const [mode, [positive, negative]] of Object.entries(ties)) {
		const roundingMode = mode as RoundingMode;
		for (const [input, numerator, expected] of [
			["2.5", 5, positive],
			["-2.5", -5, negative],
		] as const) {
			const d = new Decimal(input);
			expect(
				d.round(0, roundingMode).toString(),
				`round ${input} ${mode}`,
			).toBe(expected);
			expect(d.toFixed(0, roundingMode), `toFixed ${input} ${mode}`).toBe(
				expected,
			);
			expect(
				new Decimal(numerator)
					.divide(2, { precision: 1, roundingMode })
					.toString(),
				`divide ${input} ${mode}`,
			).toBe(expected);
		}
		expect(
			new Decimal("6.25").sqrt({ precision: 1, roundingMode }).toString(),
			`sqrt ${mode}`,
		).toBe(positive);
	}
	expect(new Decimal("2.5").round().toString()).toBe("2");
	expect(new Decimal("3.5").round(0, "halfEven").toString()).toBe("4");
	expect(new Decimal("-0.5").round().toString()).toBe("0");
	expect(new Decimal("2.51").round().toString()).toBe("3");
	expect(new Decimal(1250).round(-2).toString()).toBe("1200");
	expect(new Decimal("1.5e10000").round(-10_000).toString()).toBe("2e+10000");
	expect(new Decimal("1e-10000").round(10_000).toString()).toBe("1e-10000");
});

it("defaults omitted option fields and rejects invalid settings", () => {
	for (const [method, calculate] of [
		["divide", (options?: DivideOptions) => new Decimal(5).divide(2, options)],
		["sqrt", (options?: DivideOptions) => new Decimal("6.25").sqrt(options)],
	] as const) {
		expect(
			calculate({ precision: undefined, roundingMode: undefined }).toString(),
			method,
		).toBe("2.5");
		expect(calculate({ precision: 1 }).toString(), method).toBe("2");
		expect(calculate({ roundingMode: "ceil" }).toString(), method).toBe("2.5");
		for (const [label, options, error] of [
			["null options", null, TypeError],
			["non-object options", 1, TypeError],
			["null precision", { precision: null }, TypeError],
			["string precision", { precision: "2" }, TypeError],
			["null mode", { roundingMode: null }, TypeError],
			["numeric mode", { roundingMode: 1 }, TypeError],
			["unknown mode", { roundingMode: "halfUp" }, RangeError],
			["zero precision", { precision: 0 }, RangeError],
			[
				"invalid precision before invalid mode",
				{ precision: 0, roundingMode: null },
				RangeError,
			],
			["fractional precision", { precision: 1.5 }, RangeError],
			["infinite precision", { precision: Infinity }, RangeError],
			["precision above the limit", { precision: 10_001 }, RangeError],
		] as const) {
			throws(
				() => calculate(options as DivideOptions),
				{ constructor: error },
				`${method} ${label}`,
			);
		}
	}
	const d = new Decimal("1.25");
	for (const method of ["round", "toFixed"] as const) {
		for (const [label, digits, mode, error] of [
			["null digits", null, undefined, TypeError],
			["string digits", "2", undefined, TypeError],
			["fractional digits", 1.5, undefined, RangeError],
			["NaN digits", NaN, undefined, RangeError],
			[
				"digits below the limit",
				method === "round" ? -10_001 : -1,
				undefined,
				RangeError,
			],
			["digits above the limit", 10_001, undefined, RangeError],
			["null mode", 0, null, TypeError],
			["unknown mode", 0, "halfUp", RangeError],
		] as const) {
			throws(
				() => d[method](digits as number, mode as RoundingMode),
				{ constructor: error },
				`${method} ${label}`,
			);
		}
	}
});

it("orders exact values and returns the matching predicates", () => {
	for (const [input, other, order, predicates] of [
		[
			"9007199254740992",
			9007199254740993n,
			-1,
			[false, true, true, false, false],
		],
		["-1.10", "-1.1", 0, [true, false, true, false, true]],
		["-1e-10000", "-2e-10000", 1, [false, false, false, true, true]],
		["-0", 0, 0, [true, false, true, false, true]],
	] as const) {
		const d = new Decimal(input);
		const label = `${input} vs ${other}`;
		expect(Decimal.compare(input, other), label).toBe(order);
		expect(d.compare(other), label).toBe(order);
		expect(
			[
				d.equals(other),
				d.lessThan(other),
				d.lessThanOrEqual(other),
				d.greaterThan(other),
				d.greaterThanOrEqual(other),
			],
			label,
		).toEqual(predicates);
	}
	class TiedDecimal extends Decimal {
		override compare(): 0 {
			return 0;
		}
	}
	expect(
		[new TiedDecimal(4), new TiedDecimal(3)].sort(Decimal.compare).map(String),
	).toEqual(["3", "4"]);
	throws(() => Decimal.compare(1, NaN), { constructor: RangeError });
	throws(() => new Decimal(1).equals(null as unknown as DecimalInput), {
		constructor: TypeError,
	});
});

it("converts to canonical, plain, fixed and integral forms", () => {
	const paddedWhole = `1${"0".repeat(64)}`;
	const paddedFraction = `0.${"0".repeat(64)}1`;
	for (const [input, canonical, plain] of [
		["1e64", paddedWhole, paddedWhole],
		["1e65", "1e+65", `${paddedWhole}0`],
		["1e-65", paddedFraction, paddedFraction],
		["-1.5e-66", "-1.5e-66", `-0.${"0".repeat(65)}15`],
	] as const) {
		const d = new Decimal(input);
		expect(d.toString(), input).toBe(canonical);
		expect(d.toPlainString(), input).toBe(plain);
	}
	for (const [input, digits, mode, expected] of [
		["2.5", undefined, undefined, "3"],
		["1.005", 2, undefined, "1.01"],
		["3", 2, undefined, "3.00"],
		["-0.004", 2, undefined, "-0.00"],
		["-0.4", undefined, undefined, "-0"],
		["-0.5", 0, "halfEven", "-0"],
		["0.004", 2, undefined, "0.00"],
		["-0", 2, undefined, "0.00"],
		["1e65", 1, undefined, `${paddedWhole}0.0`],
		["1", 10_000, undefined, `1.${"0".repeat(10_000)}`],
	] as const) {
		expect(
			new Decimal(input).toFixed(digits, mode),
			`${input} at ${digits} digits`,
		).toBe(expected);
	}
	for (const [input, expected] of [
		["9007199254740993", 9007199254740992],
		["1e400", Infinity],
		["-1e-400", -0],
	] as const) {
		expect(new Decimal(input).toNumber(), input).toBe(expected);
	}
	expect(new Decimal("9.007199254740993e15").toBigInt()).toBe(
		9007199254740993n,
	);
	throws(() => new Decimal("1.01").toBigInt(), { constructor: RangeError });
});

it("formats exact locale output and checks formatting bounds", () => {
	const exact = new Decimal("12345678901234567.25");
	expect(exact.toLocaleString("en-US", { maximumFractionDigits: 2 })).toBe(
		"12,345,678,901,234,567.25",
	);
	expect(exact.toLocaleString([new Intl.Locale("de-DE"), "en-US"])).toBe(
		"12.345.678.901.234.567,25",
	);
	expect(
		new Decimal(BigInt(Number.MAX_VALUE)).toLocaleString("en-US", {
			notation: "scientific",
		}),
	).toBe("1.798E308");
	const locales: string[] = Array(251);
	locales[0] = "en-US";
	expect(new Decimal(1).toLocaleString(locales)).toBe("1");
	locales.length++;
	for (const [label, format, error] of [
		["overflow", () => new Decimal("1e309").toLocaleString(), RangeError],
		[
			"above exact Number.MAX_VALUE",
			() => new Decimal(BigInt(Number.MAX_VALUE) + 1n).toLocaleString(),
			RangeError,
		],
		["underflow", () => new Decimal("1e-400").toLocaleString(), RangeError],
		["malformed tag", () => exact.toLocaleString("en_US"), RangeError],
		["overlong locale list", () => exact.toLocaleString(locales), RangeError],
		[
			"non-locale value",
			() => exact.toLocaleString(null as unknown as Intl.LocalesArgument),
			TypeError,
		],
	] as const) {
		throws(format, { constructor: error }, label);
	}
});

it("exposes exact strings to JSON and inspection and rejects numeric coercion", () => {
	const d = new Decimal("9007199254740993.50");
	expect(String(d)).toBe("9007199254740993.5");
	expect(JSON.stringify({ d })).toBe('{"d":"9007199254740993.5"}');
	expect(inspect(d)).toBe("Decimal { 9007199254740993.5 }");
	throws(() => d.valueOf(), { constructor: TypeError });
	throws(() => Number(d), { constructor: TypeError });
	throws(() => (d as unknown as number) + 1, { constructor: TypeError });
});

it("exposes Decimal type contracts", () => {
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
