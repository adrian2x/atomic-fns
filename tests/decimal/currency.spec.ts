import { inspect } from "node:util";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
	Currency,
	Decimal,
	type DecimalInput,
	type DivideOptions,
	type RoundingMode,
} from "../../src/decimal/index.ts";
import { curry } from "../../src/function/index.ts";

const usd = (amount: string | number) => new Currency(amount, "USD");
const formatEnUS = (
	currency: string,
	options: Intl.NumberFormatOptions,
	value: number,
) =>
	new Intl.NumberFormat("en-US", {
		style: "currency",
		currency,
		...options,
	}).format(value);

describe("Currency", () => {
	it("accepts a Decimal subclass as an exact amount", () => {
		class Amount extends Decimal {}
		const price = new Currency(new Amount("-4.125"), "USD");
		expect(price.round().toString()).toBe("-4.12 USD");
		expect(price.format("en-US")).toBe("-$4.125");
	});

	it("holds an exact amount and an upper-case code", () => {
		const price = new Currency("12.50", "usd");
		expect(price.amount).toBeInstanceOf(Decimal);
		expect(price.amount.toString()).toBe("12.5");
		expect(price.currency).toBe("USD");
		expect(new Currency(new Decimal("1.5"), "EUR").amount.toString()).toBe(
			"1.5",
		);
		expect(new Currency(10n, "JPY").toString()).toBe("10 JPY");
		for (const [amount, code, expected] of [
			[new Decimal("19.990"), "uSd", "19.99 USD"],
			[0.1, "eur", "0.1 EUR"],
			[9007199254740993n, "JPY", "9007199254740993 JPY"],
			["-0", "zzz", "0 ZZZ"],
		] as const) {
			expect(new Currency(amount, code).toString(), code).toBe(expected);
		}
	});

	it("refuses a malformed code or amount", () => {
		for (const code of [
			"US",
			"USDX",
			"U$D",
			"",
			"１２３",
			" US",
			"USD ",
			"US1",
			"ÅBC",
			"A😀",
		]) {
			expect(() => new Currency(1, code), code).toThrow(RangeError);
		}
		for (const code of [5, null, ["USD"]]) {
			expect(() => new Currency(1, code as never), String(code)).toThrow(
				TypeError,
			);
		}
		expect(() => new Currency("abc", "USD")).toThrow(RangeError);
		expect(() => new Currency("2 dollars", "USD")).toThrow(RangeError);
		expect(() => new Currency(null as never, "USD")).toThrow(TypeError);
		expect(() => new Currency(false as never, "USD")).toThrow(TypeError);
	});

	it("repeats at most 40 units of a malformed code", () => {
		expect(() => new Currency(1, "X".repeat(41))).toThrow(
			`currency must be a three-letter ISO 4217 code, not "${"X".repeat(40)}"...`,
		);
	});

	it("keeps its amount and code read-only", () => {
		const price = usd(5);
		expect(() => {
			(price as { currency: string }).currency = "eur";
		}).toThrow(TypeError);
		expect(() => {
			(price as { amount: unknown }).amount = 5;
		}).toThrow(TypeError);
		expect(price.add(usd(1)).toString()).toBe("6 USD");
	});

	it("adds and subtracts amounts of the same currency exactly", () => {
		expect(usd("0.1").add(usd("0.2")).toString()).toBe("0.3 USD");
		expect(usd(10).subtract(usd("2.5")).toString()).toBe("7.5 USD");
		const augend = usd("0.1");
		const addend = new Currency("0.2", "usd");
		expect(augend.add(addend).toString()).toBe("0.3 USD");
		expect(augend.toString()).toBe("0.1 USD");
		expect(addend.toString()).toBe("0.2 USD");
	});

	it("flips and drops the sign", () => {
		expect(usd(5).negate().toString()).toBe("-5 USD");
		expect(usd(-5).abs().toString()).toBe("5 USD");
	});

	it("multiplies by a plain factor", () => {
		expect(usd("19.99").multiply(3).toString()).toBe("59.97 USD");
		expect(usd("19.99").multiply(3n).toString()).toBe("59.97 USD");
	});

	it("refuses a Currency as factor or divisor", () => {
		expect(() => usd(1).multiply(usd(2) as never)).toThrow(TypeError);
		expect(() => usd(1).divide(usd(2) as never)).toThrow(TypeError);
	});

	it("divides by a plain divisor to 34 significant digits", () => {
		expect(usd(1).divide(3).toString()).toBe(`0.${"3".repeat(34)} USD`);
		expect(
			usd(10).divide(3, { precision: 3, roundingMode: "ceil" }).toString(),
		).toBe("3.34 USD");
		expect(usd(10).divide(3).round().toString()).toBe("3.33 USD");
		expect(usd(1).divide("3").toString()).toBe(`0.${"3".repeat(34)} USD`);
		expect(usd("1.30").divide(2, { precision: 1 }).toString()).toBe("0.6 USD");
		expect(
			usd(2)
				.divide(new Decimal(3), { precision: 2, roundingMode: "trunc" })
				.toString(),
		).toBe("0.66 USD");
		expect(
			usd(1)
				.divide(3, { precision: null, roundingMode: null } as never)
				.toString(),
		).toBe(`0.${"3".repeat(34)} USD`);
		expect(() => usd(1).divide(0)).toThrow(RangeError);
		expect(() =>
			usd(1).divide(3, { roundingMode: "halfUp" as RoundingMode }),
		).toThrow(RangeError);
	});

	it("rounds to the ISO 4217 minor unit by default, half to even", () => {
		expect(usd("2.675").round().toString()).toBe("2.68 USD");
		expect(usd("2.665").round().toString()).toBe("2.66 USD");
		expect(new Currency("1234.5", "JPY").round().toString()).toBe("1234 JPY");
		expect(new Currency("1.2345", "BHD").round().toString()).toBe("1.234 BHD");
		expect(new Currency("1.23456", "CLF").round().toString()).toBe(
			"1.2346 CLF",
		);
		expect(usd("2.665").round(1, "halfExpand").toString()).toBe("2.7 USD");
		expect(usd("2.665").round(undefined, "halfExpand").toString()).toBe(
			"2.67 USD",
		);
		expect(usd("-0.005").round().toString()).toBe("0 USD");
		expect(new Currency("1.2345", "IQD").round().toString()).toBe("1.234 IQD");
		expect(new Currency(1250, "ZZZ").round(-2, "halfFloor").toString()).toBe(
			"1200 ZZZ",
		);
		expect(() => usd(1).round(10_001)).toThrow(RangeError);
		expect(() => usd(1).round(null as never)).toThrow(RangeError);
	});

	it("rounds by ISO 4217, not by the digits Intl displays", () => {
		expect(new Currency("12.345", "IQD").round().toString()).toBe("12.345 IQD");
		expect(new Currency("1999.99", "HUF").round().toString()).toBe(
			"1999.99 HUF",
		);
	});

	it("needs the digits for a code ISO 4217 gives no minor unit", () => {
		for (const code of ["XAU", "XXX", "QQQ"]) {
			expect(() => new Currency("1.5", code).round(), code).toThrow(
				`${code} has no ISO 4217 minor unit; pass the digits to round()`,
			);
		}
		expect(new Currency("1.2345", "XAU").round(2).toString()).toBe("1.23 XAU");
		expect(new Currency("1.2345", "XAU").format("en-US")).toBe(
			formatEnUS("XAU", { maximumFractionDigits: 20 }, 1.2345),
		);
	});

	it("refuses arithmetic and ordering across currencies", () => {
		const eur = new Currency(10, "EUR");
		for (const op of [
			() => usd(10).add(eur),
			() => usd(10).subtract(eur),
			() => usd(10).compare(eur),
			() => usd(10).lessThan(eur),
			() => usd(10).lessThanOrEqual(eur),
			() => usd(10).greaterThan(eur),
			() => usd(10).greaterThanOrEqual(eur),
			() => Currency.compare(usd(10), eur),
		]) {
			expect(op).toThrow(new RangeError("currency mismatch: USD and EUR"));
		}
		expect(() => Currency.compare(eur, usd(10))).toThrow(
			new RangeError("currency mismatch: EUR and USD"),
		);
		const amount = new Decimal(10) as never;
		for (const method of [
			"add",
			"subtract",
			"compare",
			"lessThan",
			"lessThanOrEqual",
			"greaterThan",
			"greaterThanOrEqual",
		] as const) {
			expect(() => usd(10)[method](amount), method).toThrow(TypeError);
		}
		expect(() => Currency.compare(usd(10), amount)).toThrow(TypeError);
		expect(() => usd(10).add(10 as never)).toThrow(TypeError);
		const lookalike = { compare: () => 0 };
		expect(() => Currency.compare(lookalike as never, usd(10))).toThrow(
			TypeError,
		);
	});

	it("compares amounts of one currency", () => {
		expect(usd(1).compare(usd("1.00"))).toBe(0);
		for (const [amount, less, equal, greater] of [
			[1, true, false, false],
			[2, false, true, false],
			[3, false, false, true],
		] as const) {
			expect([
				usd(amount).lessThan(usd(2)),
				usd(amount).lessThanOrEqual(usd(2)),
				usd(amount).greaterThan(usd(2)),
				usd(amount).greaterThanOrEqual(usd(2)),
			]).toStrictEqual([less, less || equal, greater, greater || equal]);
		}
		const sorted = [usd(5), usd("-1"), usd("2.5")].toSorted(Currency.compare);
		expect(sorted.map(String)).toEqual(["-1 USD", "2.5 USD", "5 USD"]);
		const exact = usd("9007199254740993");
		expect(exact.compare(new Currency("9007199254740992", "usd"))).toBe(1);
		expect(exact.equals(new Currency("9007199254740993.0", "usd"))).toBe(true);
	});

	it("sorts by amount, not by an overridden compare", () => {
		class Tied extends Currency {
			override compare(): 0 {
				return 0;
			}
		}
		const sorted = [new Tied(4, "USD"), new Tied(3, "USD")].toSorted(
			Currency.compare,
		);
		expect(sorted.map(String)).toEqual(["3 USD", "4 USD"]);
	});

	it("is equal only to the same amount in the same currency", () => {
		expect(usd(100).equals(usd("100.00000000000000000000"))).toBe(true);
		expect(usd(100).equals(new Currency(100, "EUR"))).toBe(false);
		expect(usd(100).equals(usd(101))).toBe(false);
		expect(usd(100).equals(new Decimal(100) as never)).toBe(false);
		expect(usd(100).equals(null as never)).toBe(false);
	});

	it("serializes as amount and code", () => {
		expect(JSON.stringify({ total: usd("9.90") })).toBe('{"total":"9.9 USD"}');
		expect(`${new Currency("1e100", "EUR")}`).toBe("1e+100 EUR");
		expect(usd("1e309").toString()).toBe("1e+309 USD");
	});

	it("shows amount and code when inspected", () => {
		expect(inspect(usd("12.50"))).toBe("Currency { 12.5 USD }");
		expect(inspect([new Currency("1e309", "EUR")])).toBe(
			"[ Currency { 1e+309 EUR } ]",
		);
	});

	it("refuses implicit conversion", () => {
		const price: unknown = usd(5);
		expect(() => usd(5).valueOf()).toThrow(TypeError);
		expect(() => Number(price)).toThrow(TypeError);
		expect(() => (price as number) + 1).toThrow(TypeError);
		expect(() => (price as number) < 6).toThrow(TypeError);
	});
});

describe("Currency format", () => {
	it("accepts inherited and non-enumerable Intl options", () => {
		const options = Object.create(
			{ maximumFractionDigits: 2 },
			{ currencySign: { value: "accounting" } },
		) as Intl.NumberFormatOptions;
		expect(usd("-0.125").format("en-US", options)).toBe("($0.13)");
	});

	it("uses halfExpand at the implicit fraction cap despite roundingMode alone", () => {
		const amount = usd("1.234567890123456789012");
		expect(amount.format("en-US", { roundingMode: "ceil" })).toBe(
			"$1.23456789012345678901",
		);
		expect(
			amount.format("en-US", {
				roundingMode: "ceil",
				maximumFractionDigits: 20,
			}),
		).toBe("$1.23456789012345678902");
		expect(() =>
			amount.format("en-US", { roundingMode: "invalid" as never }),
		).toThrow(RangeError);
		expect(usd("1.123456789012345678905").format("en-US")).toBe(
			"$1.12345678901234567891",
		);
	});

	it("keeps the amount exact, up to 20 fraction digits", () => {
		expect(usd(0).format("en-US")).toBe("$0.00");
		expect(usd("0.1234").format("en-US")).toBe("$0.1234");
		expect(usd(1).divide(3).format("en-US")).toBe("$0.33333333333333333333");
		expect(new Currency(1.5, "JPY").format("en-US")).toBe("¥1.5");
		expect(usd("1e-21").format("en-US")).toBe("$0.00");
		expect(usd("123456789012345678901234567890.25").format("en-US")).toBe(
			"$123,456,789,012,345,678,901,234,567,890.25",
		);
	});

	it("formats with a single locale when bound and curried", () => {
		const price = usd(2);
		expect(curry(price.format.bind(price))("en-US")).toBe("$2.00");
	});

	it("follows the locale and Intl options", () => {
		expect(new Currency("1234.5", "EUR").format("de-DE")).toBe(
			"1.234,50\u00a0€",
		);
		expect(usd("0.125").format("en-US", { maximumFractionDigits: 2 })).toBe(
			"$0.13",
		);
		expect(usd(5).format("en-US", { currencyDisplay: "name" })).toBe(
			"5.00 US dollars",
		);
		expect(usd(-5).format("en-US", { currencySign: "accounting" })).toBe(
			"($5.00)",
		);
		expect(usd("1.5").format("en-US", { minimumFractionDigits: 3 })).toBe(
			"$1.500",
		);
		expect(usd("1.23456").format("en-US", { minimumFractionDigits: 3 })).toBe(
			"$1.23456",
		);
		const wide = { minimumFractionDigits: 25 };
		expect(usd(1).format("en-US", wide)).toBe(formatEnUS("USD", wide, 1));
		expect(
			usd("1234.5678").format("en-US", { maximumSignificantDigits: 3 }),
		).toBe("$1,230");
		expect(usd(1).format("en-US", { minimumSignificantDigits: 4 })).toBe(
			"$1.000",
		);
	});

	it("leaves rounding increments, notation and significant digits to Intl", () => {
		const swiss = { roundingIncrement: 5 } as const;
		expect(new Currency(1.03, "CHF").format("de-CH", swiss)).toBe(
			new Intl.NumberFormat("de-CH", {
				style: "currency",
				currency: "CHF",
				...swiss,
			}).format(1.03),
		);
		for (const notation of ["compact", "scientific", "engineering"] as const) {
			expect(usd(1234567).format("en-US", { notation })).toBe(
				formatEnUS("USD", { notation }, 1234567),
			);
		}
		const significant = {
			maximumSignificantDigits: 3,
			roundingPriority: "morePrecision",
		} as const;
		expect(usd(1234.5678).format("en-US", significant)).toBe(
			formatEnUS("USD", significant, 1234.5678),
		);
		const least = {
			minimumSignificantDigits: 2,
			roundingPriority: "lessPrecision",
		} as const;
		expect(usd("1.23456").format("en-US", least)).toBe(
			formatEnUS("USD", least, 1.23456),
		);
	});

	it("always formats as this currency", () => {
		const options = { style: "decimal", currency: "EUR" } as const;
		expect(usd(5).format("en-US", options)).toBe("$5.00");
		expect(options).toEqual({ style: "decimal", currency: "EUR" });
	});

	it("answers toLocaleString the same way", () => {
		expect(new Currency(5, "GBP").toLocaleString("en-GB")).toBe("£5.00");
		expect(
			usd("2.5").toLocaleString("en-US", { maximumFractionDigits: 0 }),
		).toBe(usd("2.5").format("en-US", { maximumFractionDigits: 0 }));
		expect(
			new Currency("2.5", "GBP").toLocaleString(new Intl.Locale("en-GB"), {
				maximumFractionDigits: 0,
			}),
		).toBe("£3");
	});

	it("refuses amounts Intl would show as infinity, and overlong locales", () => {
		expect(
			usd(String(Number.MAX_VALUE)).format("en-US").startsWith("$179,769"),
		).toBe(true);
		expect(() => usd("1e309").format("en-US")).toThrow(RangeError);
		expect(() => usd("-1e400").toLocaleString()).toThrow(RangeError);
		expect(() => usd(1).format("a".repeat(256))).toThrow(/255/);
		expect(() => usd(1).format(Array<string>(257))).toThrow(RangeError);
		expect(() => usd(1).format("en_US")).toThrow(RangeError);
		expect(() => usd("1e-400").toLocaleString("en-US")).toThrow(RangeError);
	});
});

describe("fresh results", () => {
	class Tagged extends Currency {
		tag = "operand";
	}
	const tagged = new Tagged("2.5", "USD");
	const zero = new Tagged(0, "USD");
	it.each([
		["add zero", () => tagged.add(usd(0)), "2.5 USD"],
		["add to zero", () => zero.add(tagged), "2.5 USD"],
		["subtract zero", () => tagged.subtract(zero), "2.5 USD"],
		["abs", () => tagged.abs(), "2.5 USD"],
		["round unchanged", () => tagged.round(), "2.5 USD"],
		["multiply by one", () => tagged.multiply(1), "2.5 USD"],
		["divide zero", () => zero.divide(3), "0 USD"],
		["negate zero", () => zero.negate(), "0 USD"],
	])(
		"%s returns a base Currency with a base Decimal",
		(_name, run, expected) => {
			const result = run();
			expect(result).not.toBe(run());
			expect(result).not.toBe(tagged);
			expect(result).not.toBe(zero);
			expect(Object.getPrototypeOf(result)).toBe(Currency.prototype);
			expect(Object.getPrototypeOf(result.amount)).toBe(Decimal.prototype);
			expect(result.amount).not.toBe(tagged.amount);
			expect(result.amount).not.toBe(zero.amount);
			expect(Object.hasOwn(result, "tag")).toBe(false);
			expect(result.toString()).toBe(expected);
		},
	);
});

describe("types", () => {
	it("exposes the Currency signatures", () => {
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
});
