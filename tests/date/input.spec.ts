import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { describe, expect, expectTypeOf, it } from "vitest";
import { DateTime } from "../../src/date/index.ts";

const date = Object.freeze({ year: 2000, month: 2, day: 29 });
const full = Object.freeze({
	...date,
	hour: 23,
	minute: 59,
	second: 58,
	millisecond: 123,
});

it("types the public input forms and comparison result", () => {
	expectTypeOf<ConstructorParameters<typeof DateTime>>().toEqualTypeOf<
		[
			fields: {
				year: number;
				month: number;
				day: number;
				hour?: number;
				minute?: number;
				second?: number;
				millisecond?: number;
			},
			options?: { utc?: boolean } | undefined,
		]
	>();
	expectTypeOf<typeof DateTime.parse>().parameters.toEqualTypeOf<[string]>();
	expectTypeOf<typeof DateTime.fromDate>().parameters.toEqualTypeOf<[Date]>();
	expectTypeOf<typeof DateTime.compare>().parameters.toEqualTypeOf<
		[DateTime, DateTime]
	>();
	expectTypeOf<typeof DateTime.compare>().returns.toEqualTypeOf<-1 | 0 | 1>();
	expectTypeOf<DateTime["equals"]>().parameters.toEqualTypeOf<[DateTime]>();
	expectTypeOf<DateTime["toDate"]>().parameters.toEqualTypeOf<
		[options?: { utc: true } | undefined]
	>();
	expectTypeOf<DateTime["toJSON"]>().parameters.toEqualTypeOf<
		[key?: string | undefined]
	>();
	expectTypeOf<DateTime["valueOf"]>().returns.toBeNever();
	expectTypeOf<keyof Parameters<DateTime["with"]>[0]>().toEqualTypeOf<
		keyof typeof full
	>();
	expectTypeOf<
		keyof Parameters<DateTime["add"]>[0]
	>().toEqualTypeOf<`${keyof typeof full}s`>();
	type Patch = Parameters<DateTime["with"]>[0];
	type Step = Parameters<DateTime["add"]>[0];
	expectTypeOf<{}>().not.toExtend<Patch>();
	expectTypeOf<{}>().not.toExtend<Step>();
	expectTypeOf<{ month: number }>().toExtend<Patch>();
	expectTypeOf<{ month: number; minute: number }>().toExtend<Patch>();
	expectTypeOf<{ days: number }>().toExtend<Step>();
	expectTypeOf<{ days: number; minutes: number }>().toExtend<Step>();
});

describe("construction", () => {
	it("defaults to floating midnight and copies the input", () => {
		expect(DateTime.length).toBe(1);
		const fields = { year: 2000, month: 2, day: 29 };
		const value = new DateTime(fields);
		fields.day = 1;
		expect(value.isUTC()).toBe(false);
		expect(value.toISOString()).toBe("2000-02-29T00:00:00.000");
		for (const options of [undefined, {}, { utc: false }]) {
			expect(new DateTime(date, options).equals(value)).toBe(true);
		}
		expect(new DateTime({ year: 2024, month: 3, day: 3 }).getDay()).toBe(0);
	});

	it.each([false, true])("reads all frozen fields with utc=%s", (utc) => {
		const value = new DateTime(full, Object.freeze({ utc }));
		expect(value.isUTC()).toBe(utc);
		expect([
			value.getFullYear(),
			value.getMonth(),
			value.getDate(),
			value.getDay(),
		]).toEqual([2000, 2, 29, 2]);
		expect([
			value.getHours(),
			value.getMinutes(),
			value.getSeconds(),
			value.getMilliseconds(),
		]).toEqual([23, 59, 58, 123]);
	});

	it("keeps literal years across the native century pivot and expanded ISO forms", () => {
		for (const [year, text] of [
			[-1, "-000001"],
			[0, "0000"],
			[7, "0007"],
			[99, "0099"],
			[100, "0100"],
			[10000, "+010000"],
		] as const) {
			const value = new DateTime({ year, month: 1, day: 1 });
			expect(value.getFullYear()).toBe(year);
			expect(value.toISODate()).toBe(`${text}-01-01`);
		}
	});

	it("normalizes negative zero in fields and edits", () => {
		const value = new DateTime({
			year: -0,
			month: 1,
			day: 1,
			hour: -0,
			minute: -0,
			second: -0,
			millisecond: -0,
		});
		for (const copy of [
			value,
			value.with({ year: -0 }),
			value.add({ days: -0 }),
		]) {
			expect(copy.getFullYear()).toBe(0);
			expect(copy.getHours()).toBe(0);
			expect(copy.getMinutes()).toBe(0);
			expect(copy.getSeconds()).toBe(0);
			expect(copy.getMilliseconds()).toBe(0);
		}
	});

	it("rejects invalid Gregorian dates and clock fields", () => {
		const value = new DateTime(date);
		for (const fields of [
			{ year: 1900, day: 29 },
			{ year: 2100, day: 29 },
			{ year: -271822 },
			{ year: 275761 },
			{ month: 0 },
			{ month: 13 },
			{ day: 0 },
			{ day: 30 },
			{ month: 4, day: 31 },
			{ hour: -1 },
			{ hour: 24 },
			{ minute: -1 },
			{ minute: 60 },
			{ second: -1 },
			{ second: 60 },
			{ millisecond: -1 },
			{ millisecond: 1000 },
		]) {
			expect(() => new DateTime({ ...date, ...fields })).toThrow(RangeError);
			expect(() => value.with(fields)).toThrow(RangeError);
		}
	});
});

it("requires a complete, valid ISO date and an unambiguous clock and suffix", () => {
	for (const text of [
		"",
		"2024",
		"2024-01",
		"24-01-31",
		"2024-1-31",
		"2024-01-3",
		"2024/01/31",
		"２０２４-01-31",
		"2024-W05-3",
		"Wed, 31 Jan 2024 09:30:00 GMT",
		"1969-12-31T23:59:59.1239Z",
		"-000000-01-01",
		"+2024-01-31",
		"010000-01-01",
		"-00001-01-01",
		"2024-01-31Z",
		"2024-01-31+00:00",
		"2024-01-31-00:00",
		"09:30",
		" 2024-01-31",
		"2024-01-31 ",
		"2024-01-31\n",
		"2024-01-31 09:30",
		"2024-01-31t09:30",
		"2024-02-30T00:00+01:00",
		"2023-02-29",
		"2024-00-01",
		"2024-13-01",
		"2024-01-00",
		"2025-01-01[Bad/IANA/00]",
		"2024-01-31[u-ca=hebrew]",
	])
		assert.throws(() => DateTime.parse(text), RangeError, text);
	for (const clock of [
		"09",
		"9:30",
		"09:3",
		"09:30:0",
		"09:30z",
		"24:00",
		"09:60",
		"09:30:60",
		"09:30:60.5",
		"09:30:61",
		"09:30.1",
		"09:30:01.",
		"09:30:01.1200",
		"09:30:01,123",
		"09:30[America/New_York]",
		"09:30Z[u-ca=iso8601]",
		"09:30Zmore",
		"09:30+24:00",
		"09:30+01:60",
		"09:30+0200",
		"09:30+2:00",
		"09:30-01",
		"09:30ZZ",
		"09:30Z+00:00",
		"09:30+01:00Z",
	])
		assert.throws(
			() => DateTime.parse(`2024-01-31T${clock}`),
			RangeError,
			clock,
		);
});

describe("record and argument validation", () => {
	const value = new DateTime(full);

	it("reads only own enumerable string data keys, including on null-prototype records", () => {
		function record<const T extends object>(fields: T): T {
			return Object.freeze(
				Object.defineProperty(
					Object.assign(Object.create(null), fields, { [Symbol("extra")]: 1 }),
					"extra",
					{ value: true },
				),
			);
		}
		const utc = new DateTime(record(full), record({ utc: true }));
		expect(utc.isUTC()).toBe(true);
		expect(
			utc
				.with(record({ day: 28 }))
				.add(record({ days: 1 }))
				.equals(utc),
		).toBe(true);
		expect(value.toDate(record({ utc: true })).getTime()).toBe(utc.getTime());
		const inherited = runInNewContext(`
			Object.assign(Object.prototype, {day: 29, hour: 12, days: 4, utc: true, extra: true});
			[{year: 2000, month: 2}, {year: 2000, month: 2, day: 1}, {}, {minute: 1}, {minutes: 1}]
		`);
		const [missing, fields, options, patch, step] = inherited;
		expect(() => new DateTime(missing)).toThrow(TypeError);
		const local = new DateTime(fields, options);
		expect(local.toISOString()).toBe("2000-02-01T00:00:00.000");
		expect(local.with(patch).add(step).toISOString()).toBe(
			"2000-02-01T00:02:00.000",
		);
		expect(() => local.toDate(options)).toThrow(TypeError);
		expect(() => Reflect.apply(local.with, local, [record({})])).toThrow(
			TypeError,
		);
		expect(() => Reflect.apply(local.add, local, [record({})])).toThrow(
			TypeError,
		);
	});

	it("does not evaluate accessors or coerce field values", () => {
		let reads = 0;
		const get = () => {
			reads++;
			return 1;
		};
		const accessor = (key: string) =>
			Object.defineProperty({}, key, { enumerable: true, get });
		expect(() => new DateTime(Object.assign(accessor("hour"), date))).toThrow(
			TypeError,
		);
		expect(() => new DateTime(date, accessor("utc"))).toThrow(TypeError);
		expect(() => Reflect.apply(value.toDate, value, [accessor("utc")])).toThrow(
			TypeError,
		);
		expect(() =>
			Reflect.apply(value.with, value, [accessor("minute")]),
		).toThrow(TypeError);
		expect(() =>
			Reflect.apply(value.add, value, [accessor("minutes")]),
		).toThrow(TypeError);
		const coercible = { valueOf: get, toString: get };
		expect(() => Reflect.apply(DateTime.parse, undefined, [coercible])).toThrow(
			TypeError,
		);
		expect(() =>
			Reflect.construct(DateTime, [{ ...date, hour: coercible }]),
		).toThrow(TypeError);
		expect(() =>
			Reflect.apply(value.with, value, [{ hour: coercible }]),
		).toThrow(TypeError);
		expect(() =>
			Reflect.apply(value.add, value, [{ hours: coercible }]),
		).toThrow(TypeError);
		expect(reads).toBe(0);
	});

	it("requires the date and every nonoptional argument", () => {
		for (const fields of [
			{},
			{ month: 1, day: 1 },
			{ year: 1, day: 1 },
			{ year: 1, month: 1 },
		]) {
			expect(() => Reflect.construct(DateTime, [fields])).toThrow(TypeError);
		}
		expect(() => Reflect.construct(DateTime, [])).toThrow(TypeError);
		for (const method of [
			DateTime.parse,
			DateTime.fromDate,
			DateTime.compare,
			value.equals,
			value.with,
			value.add,
		]) {
			expect(() => Reflect.apply(method, value, [])).toThrow(TypeError);
		}
		expect(() => Reflect.apply(DateTime.compare, undefined, [value])).toThrow(
			TypeError,
		);
	});

	it("rejects non-records, boxed values and foreign brands without coercion", () => {
		class Unrelated {
			year = 2024;
			month = 1;
			day = 1;
		}
		const nonRecords = [
			null,
			true,
			1,
			-0,
			NaN,
			Infinity,
			1n,
			Symbol("date"),
			[],
			[2000, 2, 29],
			Array(2),
			new Uint8Array(1),
			new ArrayBuffer(1),
			() => 1,
			Object("2024-01-01"),
			Object(1),
			Object(false),
			new Unrelated(),
			new Map(),
			new Set(),
			/date/,
			[1].values(),
			Promise.resolve(1),
			value,
		];
		for (const input of [...nonRecords, "", "2024-01-01", "📅", new Date(0)]) {
			assert.throws(() => Reflect.construct(DateTime, [input]), TypeError);
			assert.throws(
				() => Reflect.construct(DateTime, [date, input]),
				TypeError,
			);
			for (const method of [value.with, value.add, value.toDate]) {
				assert.throws(
					() => Reflect.apply(method, value, [input]),
					TypeError,
					method.name,
				);
			}
		}
		for (const input of [...nonRecords, date, new Date(0)]) {
			assert.throws(
				() => Reflect.apply(DateTime.parse, undefined, [input]),
				TypeError,
			);
		}
		for (const input of [...nonRecords, date, "2024-01-01"]) {
			assert.throws(
				() => Reflect.apply(DateTime.fromDate, undefined, [input]),
				TypeError,
			);
		}
	});

	it("distinguishes omitted values from invalid keys, units and explicit undefined", () => {
		for (const input of [
			undefined,
			"1",
			false,
			1n,
			null,
			Object(1),
			Symbol("number"),
		]) {
			expect(() =>
				Reflect.construct(DateTime, [{ ...date, hour: input }]),
			).toThrow(TypeError);
			expect(() =>
				Reflect.apply(value.with, value, [{ minute: input }]),
			).toThrow(TypeError);
			expect(() =>
				Reflect.apply(value.add, value, [{ minutes: input }]),
			).toThrow(TypeError);
		}
		for (const key of ["minute", "second", "millisecond"]) {
			expect(() => value.with({ hour: 0, [key]: undefined })).toThrow(
				TypeError,
			);
		}
		for (const extra of [
			{ utc: true },
			{ microsecond: 1 },
			{ nanosecond: 1 },
			{ days: 1 },
			{ extra: 1 },
		]) {
			expect(() => new DateTime({ ...date, ...extra })).toThrow(TypeError);
			expect(() => value.with({ day: 1, ...extra })).toThrow(TypeError);
		}
		for (const step of [
			{},
			{ day: 1 },
			{ weeks: 1 },
			{ utc: true },
			{ microseconds: 1 },
			{ nanoseconds: 1 },
			{ days: 1, extra: 1 },
		]) {
			expect(() => Reflect.apply(value.add, value, [step])).toThrow(TypeError);
		}
		expect(() => Reflect.apply(value.with, value, [{}])).toThrow(TypeError);
	});

	it("accepts only a boolean constructor flag and only true for explicit export", () => {
		const invalid = [
			{ utc: undefined },
			{ utc: "true" },
			{ utc: 1 },
			{ utc: null },
			{ utc: Object(true) },
			{ local: true },
			{ utc: true, extra: 1 },
		];
		for (const options of invalid)
			expect(() => Reflect.construct(DateTime, [date, options])).toThrow(
				TypeError,
			);
		for (const source of [value, new DateTime(full, { utc: true })]) {
			for (const options of [...invalid, {}, { utc: false }]) {
				expect(() => Reflect.apply(source.toDate, source, [options])).toThrow(
					TypeError,
				);
			}
		}
	});

	it("distinguishes invalid numbers from wrong types", () => {
		for (const n of [
			1.5,
			NaN,
			Infinity,
			-Infinity,
			Number.MAX_SAFE_INTEGER + 1,
			Number.MIN_SAFE_INTEGER - 1,
		]) {
			expect(() => new DateTime({ ...date, hour: n })).toThrow(RangeError);
			expect(() => value.with({ hour: n })).toThrow(RangeError);
			expect(() => value.add({ hours: n })).toThrow(RangeError);
		}
	});
});
