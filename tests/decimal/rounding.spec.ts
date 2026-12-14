import { throws } from "node:assert/strict";
import { describe, expect, it } from "vitest";
import {
	Decimal,
	type DivideOptions,
	type RoundingMode,
} from "../../src/decimal/index.ts";
import { d, seededRandom } from "./helpers.ts";

const MODES: RoundingMode[] = [
	"ceil",
	"floor",
	"expand",
	"trunc",
	"halfCeil",
	"halfFloor",
	"halfExpand",
	"halfTrunc",
	"halfEven",
];

/** `value` rounded to `digits` in every mode, keyed by mode. */
const everyMode = (value: string, digits: number) =>
	Object.fromEntries(
		MODES.map((mode) => [mode, d(value).round(digits, mode).toString()]),
	) as Record<RoundingMode, string>;

describe("rounding modes", () => {
	it("uses default divide and sqrt options when omitted", () => {
		Object.defineProperty(Object.prototype, "precision", {
			configurable: true,
			value: 1,
		});
		try {
			expect(d(1).divide(3).toString()).toBe(
				"0.3333333333333333333333333333333333",
			);
			expect(d(2).sqrt().toString()).toBe(
				"1.414213562373095048801688724209698",
			);
		} finally {
			Reflect.deleteProperty(Object.prototype, "precision");
		}
	});

	it("requires primitive numbers and strings without coercing settings", () => {
		const value = d(2);
		const coercible = {
			[Symbol.toPrimitive]() {
				throw new Error("settings must not be coerced");
			},
		};
		const wrongTypes = [null, true, 2n, Symbol(), coercible];
		for (const digits of [...wrongTypes, "2", Object(2)] as never[]) {
			expect(() => value.round(digits)).toThrow(TypeError);
			expect(() => value.toFixed(digits)).toThrow(TypeError);
			expect(() => value.divide(3, { precision: digits })).toThrow(TypeError);
			expect(() => value.sqrt({ precision: digits })).toThrow(TypeError);
		}
		for (const roundingMode of [...wrongTypes, 2, Object("ceil")] as never[]) {
			expect(() => value.round(0, roundingMode)).toThrow(TypeError);
			expect(() => value.toFixed(0, roundingMode)).toThrow(TypeError);
			expect(() => value.divide(3, { roundingMode })).toThrow(TypeError);
			expect(() => value.sqrt({ roundingMode })).toThrow(TypeError);
		}
	});

	it("defaults explicitly undefined settings", () => {
		const options = { precision: undefined, roundingMode: undefined };
		expect(d(1).divide(3, options).toString()).toBe(d(1).divide(3).toString());
		expect(d(2).sqrt(options).toString()).toBe(d(2).sqrt().toString());
		expect(d("2.5").round(undefined, undefined).toString()).toBe("2");
		expect(d("2.5").toFixed(undefined, undefined)).toBe("3");
	});

	it("rejects fractional and non-finite numeric settings with RangeError", () => {
		const value = d(2);
		for (const digits of [1.5, NaN, Infinity, -Infinity]) {
			expect(() => value.round(digits)).toThrow(RangeError);
			expect(() => value.toFixed(digits)).toThrow(RangeError);
			expect(() => value.divide(3, { precision: digits })).toThrow(RangeError);
			expect(() => value.sqrt({ precision: digits })).toThrow(RangeError);
		}
	});

	it("validates digits before the rounding mode", () => {
		expect(() => d(2).round(NaN, null as never)).toThrow(RangeError);
		expect(() => d(2).toFixed(-1, null as never)).toThrow(RangeError);
	});

	it("round ties and remainders as Intl.NumberFormat names them", () => {
		expect(everyMode("2.5", 0)).toEqual({
			ceil: "3",
			floor: "2",
			expand: "3",
			trunc: "2",
			halfCeil: "3",
			halfFloor: "2",
			halfExpand: "3",
			halfTrunc: "2",
			halfEven: "2",
		});
		expect(everyMode("-2.5", 0)).toEqual({
			ceil: "-2",
			floor: "-3",
			expand: "-3",
			trunc: "-2",
			halfCeil: "-2",
			halfFloor: "-3",
			halfExpand: "-3",
			halfTrunc: "-2",
			halfEven: "-2",
		});
		expect(everyMode("1.5", 0)).toEqual({
			ceil: "2",
			floor: "1",
			expand: "2",
			trunc: "1",
			halfCeil: "2",
			halfFloor: "1",
			halfExpand: "2",
			halfTrunc: "1",
			halfEven: "2",
		});
		expect(everyMode("-1.5", 0)).toEqual({
			ceil: "-1",
			floor: "-2",
			expand: "-2",
			trunc: "-1",
			halfCeil: "-1",
			halfFloor: "-2",
			halfExpand: "-2",
			halfTrunc: "-1",
			halfEven: "-2",
		});
		expect(everyMode("0.125", 2)).toEqual({
			ceil: "0.13",
			floor: "0.12",
			expand: "0.13",
			trunc: "0.12",
			halfCeil: "0.13",
			halfFloor: "0.12",
			halfExpand: "0.13",
			halfTrunc: "0.12",
			halfEven: "0.12",
		});
		expect(everyMode("-0.125", 0)).toEqual({
			ceil: "0",
			floor: "-1",
			expand: "-1",
			trunc: "0",
			halfCeil: "0",
			halfFloor: "0",
			halfExpand: "0",
			halfTrunc: "0",
			halfEven: "0",
		});
		expect(everyMode("2.6", 0)).toEqual({
			ceil: "3",
			floor: "2",
			expand: "3",
			trunc: "2",
			halfCeil: "3",
			halfFloor: "3",
			halfExpand: "3",
			halfTrunc: "3",
			halfEven: "3",
		});
		expect(Object.values(everyMode("2.5", 2))).toEqual(Array(9).fill("2.5"));
	});

	it("refuse an unknown mode, even when nothing needs rounding", () => {
		const bad = "halfUp" as RoundingMode;
		expect(() => d("1.9").round(0, bad)).toThrow(/roundingMode must be one of/);
		expect(() => d(1).round(2, bad)).toThrow(RangeError);
		expect(() => d(5).divide(2, { roundingMode: bad })).toThrow(RangeError);
		expect(() => d(2).sqrt({ roundingMode: bad })).toThrow(RangeError);
		expect(() => d(2).toFixed(1, bad)).toThrow(RangeError);
	});
});

describe.each([
	{
		name: "divide",
		run: (options: DivideOptions) => d(2).divide(3, options),
		expected: "0.66",
	},
	{
		name: "sqrt",
		run: (options: DivideOptions) => d(2).sqrt(options),
		expected: "1.4",
	},
])("$name options", ({ run, expected }) => {
	it("rejects a null options bag", () => {
		expect(() => run(null as never)).toThrow(TypeError);
	});

	it("reads precision and roundingMode in order, once each", () => {
		const reads: string[] = [];
		expect(
			run({
				get precision() {
					reads.push("precision");
					return 2;
				},
				get roundingMode() {
					reads.push("roundingMode");
					return "trunc" as const;
				},
			}).toString(),
		).toBe(expected);
		expect(reads).toEqual(["precision", "roundingMode"]);
	});

	it("rejects invalid precision before reading roundingMode", () => {
		for (const [precision, error] of [
			[null, TypeError],
			[1.5, RangeError],
			[NaN, RangeError],
			[Infinity, RangeError],
			[0, RangeError],
			[10_001, RangeError],
		] as const) {
			expect(() =>
				run({
					precision: precision as number,
					get roundingMode(): never {
						throw new Error("roundingMode was read");
					},
				}),
			).toThrow(error);
		}
	});

	it("propagates getter exceptions by identity", () => {
		const precisionError = new Error("precision getter");
		const modeError = new Error("roundingMode getter");
		throws(
			() =>
				run({
					get precision(): never {
						throw precisionError;
					},
					get roundingMode(): never {
						throw modeError;
					},
				}),
			(error) => error === precisionError,
		);
		throws(
			() =>
				run({
					precision: 2,
					get roundingMode(): never {
						throw modeError;
					},
				}),
			(error) => error === modeError,
		);
	});
});

describe("divide", () => {
	it("rounds to 34 significant digits by default, half to even", () => {
		expect(d(1).divide(3).toString()).toBe(`0.${"3".repeat(34)}`);
		expect(d(2).divide(3).toString()).toBe(`0.${"6".repeat(33)}7`);
		expect(d(11).divide(3).toString()).toBe(`3.${"6".repeat(32)}7`);
		expect(d("0.1").divide(3).toString()).toBe(`0.0${"3".repeat(34)}`);
		expect(d(1000).divide("0.3").toString()).toBe(`3333.${"3".repeat(30)}`);
		expect(d("1e10000").divide(3).toString()).toBe(`3.${"3".repeat(33)}e+9999`);
	});

	it("keeps the scale of small quotients and the digits of exact ones", () => {
		expect(d("1e-30").divide(1).toString()).toBe(`0.${"0".repeat(29)}1`);
		expect(d("1e-30").divide(3).toString()).toBe(
			`0.${"0".repeat(30)}${"3".repeat(34)}`,
		);
		expect(d(1).divide(8).toString()).toBe("0.125");
		expect(
			d(`1${"0".repeat(30)}`)
				.divide(`1${"0".repeat(30)}`)
				.toString(),
		).toBe("1");
		expect(
			d(1)
				.divide(2n ** 15_000n)
				.toString(),
		).toBe("3.548665303440282824232502561095699e-4516");
	});

	it("takes a significant-digit precision and a rounding mode", () => {
		expect(d(1).divide(3, { precision: 30 }).toString()).toBe(
			`0.${"3".repeat(30)}`,
		);
		expect(
			d(2).divide(3, { precision: 2, roundingMode: "trunc" }).toString(),
		).toBe("0.66");
		expect(d("0.125").divide(1, { precision: 2 }).toString()).toBe("0.12");
		expect(
			d(10).divide(3, { precision: 2, roundingMode: "ceil" }).toString(),
		).toBe("3.4");
		expect(d(-7).divide(2, { precision: 1 }).toString()).toBe("-4");
		expect(d("9.99").divide(1, { precision: 2 }).toString()).toBe("10");
		expect(
			d(1).divide(9, { precision: 1, roundingMode: "expand" }).toString(),
		).toBe("0.2");
	});

	it("refuses a zero divisor, a precision out of range and options that are not an object", () => {
		expect(() => d(1).divide(0)).toThrow("division by zero");
		for (const precision of [0, -1, 1.5, 10_001, Number.NaN]) {
			expect(() => d(1).divide(3, { precision }), String(precision)).toThrow(
				RangeError,
			);
		}
		expect(() => d(1).divide(8, { precision: 10_001 })).toThrow(
			new RangeError("precision must be an integer from 1 to 10000"),
		);
		expect(() => d(1).divide(3, 2 as never)).toThrow(
			new TypeError("options must be an object"),
		);
	});

	it("bounds the rounded result, not an estimate", () => {
		const third = d(1).divide(3, { precision: 10_000 });
		expect(third.multiply(2).equals(`0.${"6".repeat(10_000)}`)).toBe(true);
		expect(third.divide(4).toString()).toBe(`0.08${"3".repeat(33)}`);
		expect(() => d("1e10000").divide("0.1")).toThrow("exponent out of range");
		expect(() => d("1e-10000").divide(10)).toThrow("exponent out of range");
		expect(() => d("0.1").divide("1e10000")).toThrow("exponent out of range");
		expect(() => d("1e-9990").divide(3)).toThrow("exponent out of range");
		expect(d("1e-9990").divide(3, { precision: 10 }).toString()).toBe(
			"3.333333333e-9991",
		);
	});

	it("divides coprime operands at the digit bound", () => {
		let [previous, current] = [0n, 1n];
		const threshold = 10n ** 9999n;
		while (current < threshold) {
			[previous, current] = [current, previous + current];
		}
		expect(d(current).divide(previous).toString()).toBe(
			"1.618033988749894848204586834365638",
		);
	});

	it("matches exact division on 5000 terminating quotients", () => {
		const rand = seededRandom(0xdec15d1);
		for (let n = 0; n < 5000; n++) {
			const a = BigInt((rand() % 10_000) + 1) * (rand() & 1 ? -1n : 1n);
			const twos = rand() % 20;
			const fives = rand() % 12;
			const m = Math.max(twos, fives);
			const b = 2n ** BigInt(twos) * 5n ** BigInt(fives);
			const exact = `${String(a * 2n ** BigInt(m - twos) * 5n ** BigInt(m - fives))}e-${String(m)}`;
			expect(d(a).divide(b).equals(exact)).toBe(true);
		}
	});
});

describe("remainder", () => {
	it("keeps the sign of the dividend, as % does", () => {
		expect(d("7.5").remainder(2).toString()).toBe("1.5");
		expect(d("-7.5").remainder(2).toString()).toBe("-1.5");
		expect(d("7.5").remainder(-2).toString()).toBe("1.5");
		expect(d("1").remainder("0.3").toString()).toBe("0.1");
		expect(d("0.5").remainder(3).toString()).toBe("0.5");
		expect(d(6).remainder(3).toString()).toBe("0");
		expect(d("1e9999").remainder(7).toString()).toBe(String(10n ** 9999n % 7n));
	});

	it("refuses a zero divisor", () => {
		expect(() => d(1).remainder(0)).toThrow("division by zero");
	});
});

describe("round", () => {
	it("rounds to fractional digits, or to tens with a negative count", () => {
		expect(d("2.5").round().toString()).toBe("2");
		expect(d("1.2345").round(2).toString()).toBe("1.23");
		expect(d(15).round(-1).toString()).toBe("20");
		expect(d(-15).round(-1, "halfExpand").toString()).toBe("-20");
		expect(d(-15).round(-1, "halfTrunc").toString()).toBe("-10");
		expect(d("1234").round(-2).toString()).toBe("1200");
	});

	it("rounds to zero or one unit when the unit is far above the value", () => {
		for (const mode of MODES) {
			const got = d("1.5").round(-5, mode).toString();
			expect(got).toBe(mode === "expand" || mode === "ceil" ? "100000" : "0");
		}
	});

	it("refuses digits out of range and a result past the exponent bound", () => {
		for (const digits of [1.5, -10_001, 10_001, -3e8]) {
			expect(() => d("1.5").round(digits), String(digits)).toThrow(RangeError);
		}
		expect(() => d("1.5").round(10_001)).toThrow(
			new RangeError("digits must be an integer from -10000 to 10000"),
		);
		expect(() =>
			d(`${"9".repeat(Decimal.MAX_DIGITS)}e9999`).round(-10_000, "ceil"),
		).toThrow("exponent out of range");
	});

	it("rounds a value at the digit cap when the result fits", () => {
		const max = d("9".repeat(Decimal.MAX_DIGITS));
		expect(max.round(0).equals(max)).toBe(true);
		expect(
			d(`0.${"9".repeat(Decimal.MAX_DIGITS)}`)
				.round(0)
				.toString(),
		).toBe("1");
	});
});

describe("toFixed", () => {
	it("rounds the stored value without calling a subclass round override", () => {
		class Overridden extends Decimal {
			override round(): Decimal {
				return d(100);
			}
		}
		expect(new Overridden("1.25").toFixed(1)).toBe("1.3");
	});

	it("formats and serializes the stored value despite subclass overrides", () => {
		class Overridden extends Decimal {
			override toPlainString(): string {
				return "100";
			}

			override toNumber(): number {
				return Infinity;
			}
		}
		const value = new Overridden("1.25");
		expect(value.toFixed(2)).toBe("1.25");
		expect(value.toString()).toBe("1.25");
		expect(JSON.stringify(value)).toBe('"1.25"');
		expect(value.toLocaleString("de-DE")).toBe("1,25");
	});

	it("pads or rounds to exactly the given digits, half away from zero", () => {
		expect(d("2.5").toFixed()).toBe("3");
		expect(d("-2.5").toFixed()).toBe("-3");
		expect(d("1.005").toFixed(2)).toBe("1.01");
		expect(d("3").toFixed(2)).toBe("3.00");
		expect(d("0.1").toFixed(3)).toBe("0.100");
		expect(d("1e21").toFixed(1)).toBe(`1${"0".repeat(21)}.0`);
		expect(d("-0.4").toFixed()).toBe("-0");
		expect(d("2.5").toFixed(0, "halfEven")).toBe("2");
	});

	it("preserves the sign of a negative input that rounds to zero", () => {
		expect(d("-0.004").toFixed(2)).toBe("-0.00");
		expect(d("-0.006").toFixed(2)).toBe("-0.01");
		expect(d("0.004").toFixed(2)).toBe("0.00");
		expect(d("-0").toFixed(2)).toBe("0.00");
		expect(d(-0).toFixed()).toBe("0");
	});

	it.each([
		["ceil", "-0"],
		["floor", "-1"],
		["expand", "-1"],
		["trunc", "-0"],
		["halfCeil", "-0"],
		["halfFloor", "-1"],
		["halfExpand", "-1"],
		["halfTrunc", "-0"],
		["halfEven", "-0"],
	] as const)("formats a negative tie in %s mode", (mode, expected) => {
		const value = d("-0.5");
		expect(value.toFixed(0, mode)).toBe(expected);
		const rounded = value.round(0, mode);
		expect(rounded.toString()).toBe(expected === "-0" ? "0" : expected);
		expect(rounded.toNumber()).toBe(expected === "-0" ? 0 : -1);
	});

	it("keeps the fixed sign and scale at the precision limit", () => {
		const digits = Decimal.MAX_PRECISION;
		const value = d(`-1e-${String(digits)}`);
		expect(value.toFixed(digits - 1)).toBe(`-0.${"0".repeat(digits - 1)}`);
		expect(value.toFixed(digits)).toBe(`-0.${"0".repeat(digits - 1)}1`);
	});

	it("refuses digits out of range", () => {
		expect(() => d(1).toFixed(-1)).toThrow(
			new RangeError("digits must be an integer from 0 to 10000"),
		);
		expect(() => d(1).toFixed(10_001)).toThrow(RangeError);
	});
});

describe("sqrt", () => {
	it("rounds the true root to 34 significant digits by default", () => {
		expect(d(2).sqrt().toString()).toBe("1.414213562373095048801688724209698");
		expect(d(10).sqrt().toString()).toBe("3.162277660168379331998893544432719");
		expect(d(154448).sqrt().toString()).toBe(
			"392.9987277333095896545449188193973",
		);
		expect(d("9008856.40103").sqrt().toString()).toBe(
			"3001.475703888005820750674532832112",
		);
		expect(d("0.000000000000271").sqrt().toString()).toBe(
			"0.0000005205766033928148023641551664622255",
		);
		expect(d("6.25").sqrt().toString()).toBe("2.5");
		expect(d(0).sqrt().toString()).toBe("0");
		expect(d("1e-40").sqrt().toString()).toBe("0.00000000000000000001");
		expect(d("1e10000").sqrt().toString()).toBe("1e+5000");
	});

	it("takes a significant-digit precision and a rounding mode", () => {
		expect(d(2).sqrt({ precision: 5 }).toString()).toBe("1.4142");
		expect(d("6.25").sqrt({ precision: 1 }).toString()).toBe("2");
		expect(
			d("6.25").sqrt({ precision: 1, roundingMode: "halfExpand" }).toString(),
		).toBe("3");
		expect(d(99).sqrt({ precision: 1 }).toString()).toBe("10");
		for (const mode of MODES) {
			const expected = mode === "ceil" || mode === "expand" ? "2" : "1";
			expect(d(2).sqrt({ precision: 1, roundingMode: mode }).toString()).toBe(
				expected,
			);
			expect(
				d("1.01").sqrt({ precision: 1, roundingMode: mode }).toString(),
			).toBe(expected);
		}
		expect(
			d("1.96101").sqrt({ precision: 2, roundingMode: "expand" }).toString(),
		).toBe("1.5");
		expect(
			d("250559e-10")
				.sqrt({ precision: 1, roundingMode: "halfTrunc" })
				.toString(),
		).toBe("0.005");
		expect(
			d(`1.${"0".repeat(49)}1`)
				.sqrt({ roundingMode: "ceil" })
				.toString(),
		).toBe(`1.${"0".repeat(32)}1`);
	});

	it("refuses a precision out of range and options that are not an object", () => {
		for (const precision of [0, 1.5, 10_001]) {
			expect(() => d(2).sqrt({ precision }), String(precision)).toThrow(
				RangeError,
			);
		}
		expect(() => d(4).sqrt({ precision: 10_001 })).toThrow(
			new RangeError("precision must be an integer from 1 to 10000"),
		);
		expect(() => d(2).sqrt(5 as never)).toThrow(
			new TypeError("options must be an object"),
		);
	});

	it("converges whatever the digit count", () => {
		expect(
			d(`1${"0".repeat(70)}1`)
				.sqrt()
				.toString(),
		).toBe("316227766016837933199889354443271900");
		expect(
			d(`1${"0".repeat(70)}1`)
				.sqrt({ precision: 56 })
				.toString(),
		).toBe("316227766016837933199889354443271853.37195551393252168269");
		expect(d("1234567890".repeat(8)).sqrt({ precision: 60 }).toString()).toBe(
			"3513641828820144253111222381699882939174.84087723940033681655",
		);
		const digits = "1".repeat(9999);
		const root = d(`${digits}.1`)
			.sqrt({ precision: 5000, roundingMode: "trunc" })
			.toBigInt();
		const n = BigInt(`${digits}1`);
		expect(10n * root * root <= n && 10n * (root + 1n) * (root + 1n) > n).toBe(
			true,
		);
	});

	it.each([
		["0.5", 10_000, 5n * 10n ** 19_999n],
		["2", 9999, 2n * 10n ** 19_998n],
		["2e10000", 4999, 2n * 10n ** 19_998n],
	] as const)("reaches the digit bound for %s", (value, places, radicand) => {
		const printed = d(value)
			.sqrt({ precision: 10_000, roundingMode: "trunc" })
			.toPlainString();
		expect(printed.split(".")[1]).toHaveLength(places);
		const root = BigInt(printed.replace(".", ""));
		expect(
			root * root <= radicand && (root + 1n) * (root + 1n) > radicand,
		).toBe(true);
	});

	it("throws when the last digit of the rounded root falls below the exponent bound", () => {
		expect(d("2e-10000").sqrt({ precision: 5001 }).toString()).toMatch(
			/^1\.41421356\d{4992}e-5000$/,
		);
		expect(() => d("2e-10000").sqrt({ precision: 5002 })).toThrow(
			"exponent out of range",
		);
	});

	it("refuses a negative value", () => {
		for (const value of [-1, "-0.5"]) {
			expect(() => d(value).sqrt()).toThrow("square root of a negative number");
		}
	});
});
