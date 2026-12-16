import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { DateTime } from "../../src/date/index.ts";

const utcGetters = [
	"getUTCFullYear",
	"getUTCMonth",
	"getUTCDate",
	"getUTCDay",
	"getUTCHours",
	"getUTCMinutes",
	"getUTCSeconds",
	"getUTCMilliseconds",
] as const;

function fields(value: DateTime) {
	return [
		value.getFullYear(),
		value.getMonth(),
		value.getDate(),
		value.getDay(),
		value.getHours(),
		value.getMinutes(),
		value.getSeconds(),
		value.getMilliseconds(),
	];
}

function nativeFields(date: Date) {
	return [
		date.getUTCFullYear(),
		date.getUTCMonth() + 1,
		date.getUTCDate(),
		date.getUTCDay(),
		date.getUTCHours(),
		date.getUTCMinutes(),
		date.getUTCSeconds(),
		date.getUTCMilliseconds(),
	];
}

describe("ISO input", () => {
	it("selects the mode from the suffix and normalizes offsets before reading fields", () => {
		for (const [input, iso] of [
			["2024-01-31", "2024-01-31T00:00:00.000"],
			["2024-01-31T09:30", "2024-01-31T09:30:00.000"],
			["2024-01-31T09:30:00-00:00", "2024-01-31T09:30:00.000"],
			["2024-01-31T09:30:00.1", "2024-01-31T09:30:00.100"],
			["+000000-02-29", "0000-02-29T00:00:00.000"],
			["2024-01-31T09:30Z", "2024-01-31T09:30:00.000Z"],
			["2024-01-31T09:30+00:00", "2024-01-31T09:30:00.000Z"],
			["2024-01-31T09:30:00.12Z", "2024-01-31T09:30:00.120Z"],
			["2024-01-01T00:30+02:00", "2023-12-31T22:30:00.000Z"],
			["2024-12-31T23:45:00.123-03:30", "2025-01-01T03:15:00.123Z"],
			["2024-01-31T09:30-00:01", "2024-01-31T09:31:00.000Z"],
			["0000-01-01T00:00+23:59", "-000001-12-31T00:01:00.000Z"],
			["9999-12-31T23:59-23:59", "+010000-01-01T23:58:00.000Z"],
		] as const) {
			const value = DateTime.parse(input);
			const utc = iso.endsWith("Z");
			expect(value.isUTC(), input).toBe(utc);
			expect(value.toISOString(), input).toBe(iso);
			expect(`${value.toISODate()}T${value.toISOTime()}`).toBe(iso);
			expect(fields(value), input).toEqual(
				nativeFields(new Date(utc ? iso : `${iso}Z`)),
			);
			expect(DateTime.parse(value.toISOString()).equals(value)).toBe(true);
		}
	});

	it("refuses instant reads on floating fields", () => {
		const value = DateTime.parse("2024-01-31T09:30-00:00");
		for (const key of [...utcGetters, "getTime", "toUTCString"] as const) {
			expect(() => value[key](), key).toThrow(TypeError);
		}
	});
});

describe("native Date interchange", () => {
	it("preserves UTC instants, getters and serialized bytes through both exports", () => {
		for (const text of [
			"1969-12-31T23:59:59.999Z",
			"1970-01-01T00:00Z",
			"2024-01-31T09:30Z",
			"2024-02-29T00:01:02.120Z",
			"2000-01-02T03:04:05.007Z",
			"0000-02-29T00:00Z",
			"0007-01-01T00:00:00.004Z",
			"0099-12-31T23:59:59.999Z",
			"0100-01-01T00:00Z",
			"-000001-01-01T00:00Z",
			"+010000-01-01T23:59:59.999Z",
			"-271821-04-20T00:00Z",
			"+275760-09-13T00:00Z",
			"2024-01-01T00:30+02:00",
			"2024-12-31T23:45:00-03:30",
		]) {
			const date = new Date(text);
			const value = DateTime.fromDate(date);
			const expected = nativeFields(date);
			expect(value.isUTC()).toBe(true);
			expect(value.equals(DateTime.parse(text)), text).toBe(true);
			expect(fields(value)).toEqual(expected);
			expect(utcGetters.map((key) => value[key]())).toEqual(expected);
			expect(value.getTime()).toBe(date.getTime());
			expect(value.toISOString()).toBe(date.toISOString());
			expect(value.toUTCString()).toBe(date.toUTCString());
			expect(value.toJSON()).toBe(date.toJSON());
			expect(JSON.stringify(value)).toBe(JSON.stringify(date));
			expect(value.toDate().getTime()).toBe(date.getTime());
			expect(value.toDate({ utc: true }).getTime()).toBe(date.getTime());
		}
	});

	it("copies the native instant independently of later mutations on either side", () => {
		const source = new Date(123);
		const value = DateTime.fromDate(source);
		source.setTime(456);
		const copy = value.toDate();
		expect(copy.getTime()).toBe(123);
		copy.setTime(789);
		expect(value.getTime()).toBe(123);
		expect(value.toDate()).not.toBe(copy);
		expect(value.toDate().getTime()).toBe(123);
		expect(source.getTime()).toBe(456);
	});

	it("uses native local construction by default and preserves literal years 0-99", () => {
		for (const [year, day] of [
			[0, 29],
			[7, 28],
			[99, 28],
			[2024, 29],
		] as const) {
			const native = new Date(2000, 1, day, 9, 30, 5, 123);
			native.setFullYear(year, 1, day);
			const value = new DateTime({
				year,
				month: 2,
				day,
				hour: 9,
				minute: 30,
				second: 5,
				millisecond: 123,
			});
			const iso = value.toISOString();
			const local = value.toDate();
			expect(local.getTime(), iso).toBe(native.getTime());
			expect(value.toDate(undefined).getTime()).toBe(native.getTime());
			expect(value.toDate()).not.toBe(local);
			expect(DateTime.fromDate(local).toISOString()).toBe(native.toISOString());
			expect(value.toDate({ utc: true }).toISOString()).toBe(`${iso}Z`);
			expect(value.isUTC()).toBe(false);
			expect(value.toISOString()).toBe(iso);
		}
	});

	it("assigns UTC only within the inclusive native range", () => {
		const limit = 8_640_000_000_000_000;
		for (const [text, ms] of [
			["-271821-04-20T00:00", -limit],
			["+275760-09-13T00:00", limit],
		] as const) {
			expect(DateTime.parse(text).toDate({ utc: true }).getTime()).toBe(ms);
		}
		for (const text of [
			"-271821-04-19T00:00:00.001",
			"-271821-04-19T23:59:59.999",
			"+275760-09-13T00:00:00.001",
			"+275760-09-13T23:59:59.999",
		]) {
			const value = DateTime.parse(text);
			expect(() => value.toDate({ utc: true }), text).toThrow(RangeError);
			expect(value.toISOString()).toBe(text);
		}
	});

	it("imports foreign and derived Dates without consulting overrides", () => {
		class Derived extends Date {}
		for (const key of [
			...utcGetters,
			"getTime",
			"valueOf",
			"getFullYear",
			"getMonth",
			"getDate",
			"getDay",
			"getHours",
			"getMinutes",
			"getSeconds",
			"getMilliseconds",
		]) {
			Object.defineProperty(Derived.prototype, key, {
				value() {
					throw new Error(key);
				},
			});
		}
		const foreign: Date = runInNewContext("new Date(-1)");
		for (const date of [foreign, new Derived("2000-02-29T23:59:58.123Z")]) {
			const value = DateTime.fromDate(date);
			expect(value.getTime()).toBe(Date.prototype.getTime.call(date));
			expect(value.toISOString()).toBe(Date.prototype.toISOString.call(date));
		}
		expect(() => DateTime.fromDate(new Derived(NaN))).toThrow(RangeError);
	});

	it("requires a valid Date and imports only the milliseconds it still holds", () => {
		const limit = 8_640_000_000_000_000;
		for (const ms of [NaN, -limit - 1, limit + 1]) {
			expect(() => DateTime.fromDate(new Date(ms))).toThrow(RangeError);
		}
		for (const input of [
			"1",
			1.9,
			-1.9,
			{ getTime: () => 0 },
			Object.create(Date.prototype),
			new Proxy(new Date(0), {}),
		]) {
			expect(() =>
				Reflect.apply(DateTime.fromDate, undefined, [input]),
			).toThrow(TypeError);
		}
		expect(DateTime.fromDate(new Date(-1.9)).getTime()).toBe(-1);
	});
});
