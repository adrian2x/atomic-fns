import { describe, expect, it } from "vitest";
import { Decimal, type RoundingMode } from "../../src/decimal/index.ts";
import { d } from "./helpers.ts";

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
	it("preserves RangeError for invalid digits and modes", () => {
		const value = d(2);
		expect(() => value.round("2" as never)).toThrow(RangeError);
		expect(() => value.toFixed("2" as never)).toThrow(RangeError);
		expect(() => value.round(0, 2 as never)).toThrow(RangeError);
		expect(() => value.toFixed(0, 2 as never)).toThrow(RangeError);
		expect(() => value.toFixed(1.5)).toThrow(RangeError);
		for (const method of ["round", "toFixed"] as const) {
			expect(() => value[method](null as never), method).toThrow(RangeError);
			expect(() => value[method](Number.NaN), method).toThrow(RangeError);
			expect(() => value[method](0, null as never), method).toThrow(RangeError);
		}
	});

	it("preserves the default sqrt precision and mode for nullish option fields", () => {
		const options = { precision: null, roundingMode: null } as never;
		expect(d(2).sqrt(options).toString()).toBe(d(2).sqrt().toString());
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

	it("round ties in toFixed, divide and sqrt as round does", () => {
		const positive = everyMode("2.5", 0);
		const negative = everyMode("-2.5", 0);
		for (const mode of MODES) {
			const options = { precision: 1, roundingMode: mode };
			expect(d("2.5").toFixed(0, mode), mode).toBe(positive[mode]);
			expect(d("-2.5").toFixed(0, mode), mode).toBe(negative[mode]);
			expect(d(5).divide(2, options).toString(), mode).toBe(positive[mode]);
			expect(d(-5).divide(2, options).toString(), mode).toBe(negative[mode]);
			expect(d("6.25").sqrt(options).toString(), mode).toBe(positive[mode]);
		}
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
		expect(d(1).divide("1e70").toString()).toBe("1e-70");
		expect(
			d(1).divide(3, { precision: Decimal.MAX_PRECISION }).toString(),
		).toBe(`0.${"3".repeat(Decimal.MAX_PRECISION)}`);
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
		expect(() => d(1).divide(0)).toThrow(new RangeError("division by zero"));
		expect(() => d(1).divide("-0")).toThrow(new RangeError("division by zero"));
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
		expect(
			d(1).divide(8, { precision: Decimal.MAX_PRECISION }).toString(),
		).toBe("0.125");
		expect(() => d("1e10000").divide("0.1")).toThrow(
			new RangeError("exponent out of range"),
		);
		expect(() => d("1e-10000").divide(10)).toThrow(
			new RangeError("exponent out of range"),
		);
		expect(() => d("0.1").divide("1e10000")).toThrow(
			new RangeError("exponent out of range"),
		);
		expect(() => d("1e-9990").divide(3)).toThrow(
			new RangeError("exponent out of range"),
		);
		expect(d("1e-9990").divide(3, { precision: 10 }).toString()).toBe(
			"3.333333333e-9991",
		);
	});

	it("divides signed bigint operands exactly when their quotient terminates", () => {
		for (const [a, b, expected] of [
			[-7n, 8n, "-0.875"],
			[3n, -25n, "-0.12"],
			[11n, 40n, "0.275"],
			[0n, 3n, "0"],
		] as const) {
			expect(d(a).divide(b).toString()).toBe(expected);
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
		expect(d("1e99").remainder(7).toString()).toBe("6");
	});

	it("refuses a zero divisor", () => {
		expect(() => d(1).remainder(0)).toThrow(new RangeError("division by zero"));
		expect(() => d(1).remainder("-0")).toThrow(
			new RangeError("division by zero"),
		);
	});
});

describe("round", () => {
	it("rounds to fractional digits, or to tens with a negative count", () => {
		expect(d("2.5").round().toString()).toBe("2");
		expect(d("2.51").round().toString()).toBe("3");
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
		expect(() => d("99e9999").round(-10_000, "ceil")).toThrow(
			new RangeError("exponent out of range"),
		);
	});

	it("carries rounding across a power of ten", () => {
		expect(d("0.999").round(0).toString()).toBe("1");
		expect(d("1e10000").round(0).toString()).toBe("1e+10000");
		expect(d("1.5e10000").round(-10_000).toString()).toBe("2e+10000");
		expect(d("1e-10000").round(10_000).toString()).toBe("1e-10000");
	});
});

describe("toFixed", () => {
	it("pads or rounds to exactly the given digits, half away from zero", () => {
		expect(d("2.5").toFixed()).toBe("3");
		expect(d("-2.5").toFixed()).toBe("-3");
		expect(d("1.005").toFixed(2)).toBe("1.01");
		expect(d("3").toFixed(2)).toBe("3.00");
		expect(d("0.1").toFixed(3)).toBe("0.100");
		expect(d("1e21").toFixed(1)).toBe(`1${"0".repeat(21)}.0`);
		expect(d("2.5").toFixed(0, "halfEven")).toBe("2");
		expect(d(1).toFixed(10_000)).toBe(`1.${"0".repeat(10_000)}`);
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
		expect(d("6.25e-6").sqrt().toString()).toBe("0.0025");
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
		expect(
			d("12.25").sqrt({ precision: 1, roundingMode: "halfEven" }).toString(),
		).toBe("4");
		expect(d("6.250000000000000001").sqrt({ precision: 1 }).toString()).toBe(
			"3",
		);
		expect(d("6.249999999999999999").sqrt({ precision: 1 }).toString()).toBe(
			"2",
		);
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

	it("rounds long coefficients at default and explicit precision", () => {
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
		expect(d(0).sqrt({ precision: Decimal.MAX_PRECISION }).toString()).toBe(
			"0",
		);
	});

	it("throws when the last digit of the rounded root falls below the exponent bound", () => {
		expect(d("2e-10000").sqrt({ precision: 5001 }).toString()).toMatch(
			/^1\.41421356\d{4992}e-5000$/,
		);
		expect(() => d("2e-10000").sqrt({ precision: 5002 })).toThrow(
			new RangeError("exponent out of range"),
		);
	});

	it("refuses a negative value", () => {
		for (const value of [-1, "-0.5"]) {
			expect(() => d(value).sqrt()).toThrow(
				new RangeError("square root of a negative number"),
			);
		}
	});
});
