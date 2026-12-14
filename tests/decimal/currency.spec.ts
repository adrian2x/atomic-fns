import { throws } from "node:assert/strict";
import { inspect } from "node:util";
import { expect, expectTypeOf, it } from "vitest";
import {
	Currency,
	Decimal,
	type DecimalInput,
	type DivideOptions,
	type RoundingMode,
} from "../../src/decimal/index.ts";

it("pairs an exact amount with a normalized three-letter code", () => {
	const amount = new Decimal("19.990");
	for (const [input, code, expectedAmount, expectedCode] of [
		[amount, "uSd", "19.99", "USD"],
		[0.1, "eur", "0.1", "EUR"],
		[9007199254740993n, "JPY", "9007199254740993", "JPY"],
		["-0", "zzz", "0", "ZZZ"],
	] as const) {
		const money = new Currency(input, code);
		expect(money.amount.toString(), code).toBe(expectedAmount);
		expect(money.currency, code).toBe(expectedCode);
		if (input === amount) expect(money.amount).toBe(amount);
	}
	for (const code of ["", "US", "USDD", " US", "USD ", "US1", "ÅBC", "A😀"]) {
		throws(
			() => new Currency(1, code),
			{ constructor: RangeError },
			JSON.stringify(code),
		);
	}
	const invalidCodes: unknown[] = [undefined, null, 840, ["USD"]];
	for (const code of invalidCodes) {
		throws(
			() => new Currency(1, code as string),
			{ constructor: TypeError },
			JSON.stringify(code),
		);
	}
	throws(() => new Currency(false as unknown as DecimalInput, "USD"), {
		constructor: TypeError,
	});
	throws(() => new Currency("2 dollars", "USD"), { constructor: RangeError });
});

it("calculates exact amounts and preserves the currency", () => {
	const usd = (amount: DecimalInput) => new Currency(amount, "USD");
	const augend = usd("0.1");
	const addend = new Currency("0.2", "usd");
	for (const [label, calculate, expected] of [
		["add", () => augend.add(addend), "0.3 USD"],
		["subtract", () => usd(2).subtract(usd("2.5")), "-0.5 USD"],
		["multiply", () => usd("19.99").multiply(3n), "59.97 USD"],
		[
			"divide with default precision",
			() => usd(1).divide("3"),
			`0.${"3".repeat(34)} USD`,
		],
		[
			"divide a tie with default rounding",
			() => usd("1.30").divide(2, { precision: 1 }),
			"0.6 USD",
		],
		[
			"divide with precision and mode",
			() =>
				usd(2).divide(new Decimal(3), { precision: 2, roundingMode: "trunc" }),
			"0.66 USD",
		],
		["negate", () => usd(5).negate(), "-5 USD"],
		["absolute value", () => usd(-5).abs(), "5 USD"],
	] as const) {
		expect(calculate().toString(), label).toBe(expected);
	}
	expect(augend.toString()).toBe("0.1 USD");
	expect(addend.toString()).toBe("0.2 USD");
	for (const [label, calculate, error] of [
		[
			"currency factor",
			() => usd(1).multiply(usd(2) as unknown as DecimalInput),
			TypeError,
		],
		[
			"currency divisor",
			() => usd(1).divide(usd(2) as unknown as DecimalInput),
			TypeError,
		],
		["zero divisor", () => usd(1).divide(0), RangeError],
		[
			"null precision",
			() => usd(1).divide(3, { precision: null } as unknown as DivideOptions),
			TypeError,
		],
		[
			"unknown mode",
			() => usd(1).divide(3, { roundingMode: "halfUp" as RoundingMode }),
			RangeError,
		],
	] as const) {
		throws(calculate, { constructor: error }, label);
	}
});

it("returns a fresh base Currency and Decimal even for unchanged amounts", () => {
	class TaggedCurrency extends Currency {
		readonly label = "operand";
	}
	const zero = Object.assign(new Decimal(0), { invoice: "zero" });
	const amount = Object.assign(new Decimal("1.25"), { invoice: "charge" });
	const empty = new TaggedCurrency(zero, "USD");
	const charge = new TaggedCurrency(amount, "USD");
	for (const [label, calculate, expected] of [
		["add to zero", () => empty.add(charge), "1.25 USD"],
		["add zero", () => charge.add(empty), "1.25 USD"],
		["subtract zero", () => charge.subtract(empty), "1.25 USD"],
		["multiply by one", () => charge.multiply(1), "1.25 USD"],
		["divide zero", () => empty.divide(3), "0 USD"],
		["negate zero", () => empty.negate(), "0 USD"],
		["absolute value", () => charge.abs(), "1.25 USD"],
		["round unchanged", () => charge.round(), "1.25 USD"],
	] as const) {
		const result = calculate();
		const next = calculate();
		expect(result.toString(), label).toBe(expected);
		expect(result.constructor, label).toBe(Currency);
		expect(result, label).not.toHaveProperty("label");
		expect(result, label).not.toBe(next);
		expect(result.amount.constructor, label).toBe(Decimal);
		expect(result.amount, label).not.toHaveProperty("invoice");
		expect(result.amount, label).not.toBe(next.amount);
	}
	expect(charge.amount).toBe(amount);
	expect(empty.amount).toBe(zero);
});

it("rounds to the ISO minor unit by default and supports explicit digits and modes", () => {
	for (const [input, code, digits, mode, expected] of [
		["2.665", "USD", undefined, undefined, "2.66 USD"],
		["2.665", "USD", undefined, "halfExpand", "2.67 USD"],
		["-0.005", "USD", undefined, undefined, "0 USD"],
		["1234.5", "JPY", undefined, undefined, "1234 JPY"],
		["1.2345", "IQD", undefined, undefined, "1.234 IQD"],
		["1.23455", "CLF", undefined, undefined, "1.2346 CLF"],
		["1.235", "XAU", 2, undefined, "1.24 XAU"],
		["1250", "ZZZ", -2, "halfFloor", "1200 ZZZ"],
	] as const) {
		expect(
			new Currency(input, code).round(digits, mode).toString(),
			`${code} ${digits} ${mode}`,
		).toBe(expected);
	}
	for (const code of ["XAU", "ZZZ"]) {
		throws(
			() => new Currency(1, code).round(),
			{ constructor: RangeError },
			code,
		);
	}
	const value = new Currency(1, "USD");
	throws(() => value.round(null as unknown as number), {
		constructor: TypeError,
	});
	throws(() => value.round(10_001), { constructor: RangeError });
});

it("orders equal-code amounts and rejects incompatible operands", () => {
	const value = new Currency("9007199254740993", "USD");
	for (const [input, order, predicates] of [
		["9007199254740994", -1, [false, true, true, false, false]],
		["9007199254740993.0", 0, [true, false, true, false, true]],
		["9007199254740992", 1, [false, false, false, true, true]],
	] as const) {
		const other = new Currency(input, "usd");
		expect(Currency.compare(value, other), input).toBe(order);
		expect(value.compare(other), input).toBe(order);
		expect(
			[
				value.equals(other),
				value.lessThan(other),
				value.lessThanOrEqual(other),
				value.greaterThan(other),
				value.greaterThanOrEqual(other),
			],
			input,
		).toEqual(predicates);
	}
	for (const [label, other, error] of [
		["different currency", new Currency(value.amount, "EUR"), RangeError],
		["plain amount", value.amount as unknown as Currency, TypeError],
	] as const) {
		for (const method of [
			"add",
			"subtract",
			"compare",
			"lessThan",
			"lessThanOrEqual",
			"greaterThan",
			"greaterThanOrEqual",
		] as const) {
			throws(
				() => value[method](other),
				{ constructor: error },
				`${method} ${label}`,
			);
		}
		throws(() => Currency.compare(value, other), { constructor: error }, label);
		throws(() => Currency.compare(other, value), { constructor: error }, label);
		expect(value.equals(other), label).toBe(false);
	}
	class TiedCurrency extends Currency {
		override compare(): 0 {
			return 0;
		}
	}
	expect(
		[new TiedCurrency(4, "USD"), new TiedCurrency(3, "USD")]
			.sort(Currency.compare)
			.map(String),
	).toEqual(["3 USD", "4 USD"]);
});

it("uses the stored currency and honors display and precision options", () => {
	for (const [label, input, code, options, expected] of [
		["minor unit padding", 0, "USD", undefined, "$0.00"],
		["preserves extra fraction digits", "0.125", "USD", undefined, "$0.125"],
		[
			"retains digits beyond Number precision",
			"12345678901234567.25",
			"USD",
			undefined,
			"$12,345,678,901,234,567.25",
		],
		[
			"default cap rounds half away from zero",
			"1.123456789012345678905",
			"USD",
			undefined,
			"$1.12345678901234567891",
		],
		[
			"rounding mode alone uses default cap",
			"1.234567890123456789012",
			"USD",
			{ roundingMode: "ceil" },
			"$1.23456789012345678901",
		],
		[
			"explicit cap and mode",
			"1.234567890123456789012",
			"USD",
			{ roundingMode: "ceil", maximumFractionDigits: 20 },
			"$1.23456789012345678902",
		],
		[
			"inherited fraction limit",
			"0.125",
			"USD",
			Object.create({ maximumFractionDigits: 2 }) as Intl.NumberFormatOptions,
			"$0.13",
		],
		[
			"minimum fraction digits",
			"1.25",
			"USD",
			{ minimumFractionDigits: 3 },
			"$1.250",
		],
		[
			"minimum above default cap",
			1,
			"USD",
			{ minimumFractionDigits: 25 },
			`$1.${"0".repeat(25)}`,
		],
		[
			"maximum significant digits",
			"1234.5678",
			"USD",
			{ maximumSignificantDigits: 3 },
			"$1,230",
		],
		[
			"minimum significant digits",
			1,
			"USD",
			{ minimumSignificantDigits: 4 },
			"$1.000",
		],
		[
			"minimum significant digits with priority",
			"1.23456",
			"USD",
			{ minimumSignificantDigits: 2, roundingPriority: "lessPrecision" },
			"$1.23",
		],
		["cash increment", 1.03, "CHF", { roundingIncrement: 5 }, "CHF\u00a01.05"],
		["compact notation", 1234567, "USD", { notation: "compact" }, "$1.2M"],
		[
			"scientific notation",
			12345,
			"USD",
			{ notation: "scientific" },
			"$1.235E4",
		],
		[
			"engineering notation",
			12345,
			"USD",
			{ notation: "engineering" },
			"$12.345E3",
		],
		["accounting", -5, "USD", { currencySign: "accounting" }, "($5.00)"],
		["currency name", 5, "USD", { currencyDisplay: "name" }, "5.00 US dollars"],
		[
			"forced currency style and unit",
			5,
			"USD",
			{ style: "decimal", currency: "EUR" },
			"$5.00",
		],
	] as const) {
		expect(new Currency(input, code).format("en-US", options), label).toBe(
			expected,
		);
	}
	expect(new Currency("1234.5", "EUR").format("de-DE")).toBe("1.234,50\u00a0€");
	expect(
		new Currency("2.5", "GBP").toLocaleString(new Intl.Locale("en-GB"), {
			maximumFractionDigits: 0,
		}),
	).toBe("£3");
	const value = new Currency(1, "USD");
	for (const [label, format] of [
		["overflow", () => new Currency("1e309", "USD").format("en-US")],
		["underflow", () => new Currency("1e-400", "USD").toLocaleString("en-US")],
		["malformed tag", () => value.format("en_US")],
		["overlong locale list", () => value.format(Array<string>(257))],
		[
			"invalid rounding mode",
			() => value.format("en-US", { roundingMode: "halfUp" as RoundingMode }),
		],
	] as const) {
		throws(format, { constructor: RangeError }, label);
	}
});

it("exposes exact strings to JSON and inspection and rejects numeric coercion", () => {
	const price = new Currency("9007199254740993.50", "USD");
	expect(String(price)).toBe("9007199254740993.5 USD");
	expect(JSON.stringify({ price })).toBe('{"price":"9007199254740993.5 USD"}');
	expect(inspect(price)).toBe("Currency { 9007199254740993.5 USD }");
	throws(() => price.valueOf(), { constructor: TypeError });
	throws(() => Number(price), { constructor: TypeError });
	throws(() => (price as unknown as number) + 1, { constructor: TypeError });
});

it("exposes Currency type contracts", () => {
	expectTypeOf(Currency).constructorParameters.toEqualTypeOf<
		[DecimalInput, string]
	>();
	expectTypeOf<Pick<Currency, "amount" | "currency">>().toEqualTypeOf<{
		readonly amount: Decimal;
		readonly currency: string;
	}>();
	expectTypeOf(Currency.compare).toEqualTypeOf<
		(a: Currency, b: Currency) => -1 | 0 | 1
	>();
	expectTypeOf<Currency["compare"]>().toEqualTypeOf<
		(other: Currency) => -1 | 0 | 1
	>();
	expectTypeOf<Currency["add" | "subtract"]>().toEqualTypeOf<
		(other: Currency) => Currency
	>();
	expectTypeOf<Currency["multiply"]>().toEqualTypeOf<
		(factor: DecimalInput) => Currency
	>();
	expectTypeOf<Currency["divide"]>().toEqualTypeOf<
		(divisor: DecimalInput, options?: DivideOptions) => Currency
	>();
	expectTypeOf<Currency["round"]>().toEqualTypeOf<
		(digits?: number, mode?: RoundingMode) => Currency
	>();
	expectTypeOf<Currency["format" | "toLocaleString"]>().toEqualTypeOf<
		(
			locales?: Intl.LocalesArgument,
			options?: Intl.NumberFormatOptions,
		) => string
	>();
	expectTypeOf<Currency["valueOf"]>().returns.toEqualTypeOf<never>();
});
