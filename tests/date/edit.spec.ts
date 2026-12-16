import { describe, expect, it } from "vitest";
import { DateTime } from "../../src/date/index.ts";

const moves = [
	["2024-12-31T09:30", { days: 1 }, "2025-01-01T09:30"],
	["0000-01-01", { days: -1 }, "-000001-12-31"],
	["0000-01-31", { months: -1 }, "-000001-12-31"],
	["-000001-12-31", { months: 14 }, "0001-02-28"],
	["0001-03-31", { months: -13 }, "0000-02-29"],
	["1582-10-04", { days: 1 }, "1582-10-05"],
	["1900-02-28", { days: 1 }, "1900-03-01"],
	["2000-03-01", { days: -1 }, "2000-02-29"],
	["9999-12-31", { days: 1 }, "+010000-01-01"],
	["+010000-01-01", { years: -1 }, "9999-01-01"],
	["2023-01-31", { months: 1 }, "2023-02-28"],
	["2024-03-31", { months: -1 }, "2024-02-29"],
	["2024-02-29", { years: 1 }, "2025-02-28"],
	["2024-02-29", { years: -1 }, "2023-02-28"],
	["2024-02-29", { years: 1, months: 1 }, "2025-03-29"],
	["2024-01-31", { months: 2 }, "2024-03-31"],
	["2024-01-31T23:59:59.999", { months: 1, milliseconds: 1 }, "2024-03-01"],
	["2024-01-31T23:59", { months: 1, days: 1, minutes: 1 }, "2024-03-02"],
	["2024-03-01", { days: -1 }, "2024-02-29"],
	["2024-03-01", { milliseconds: -1 }, "2024-02-29T23:59:59.999"],
	[
		"2024-12-31T23:59:59",
		{ hours: 1, minutes: 1, seconds: 1 },
		"2025-01-01T01:01",
	],
	["2024-03-01", { hours: -25 }, "2024-02-28T23:00"],
	["2024-03-01", { minutes: -61 }, "2024-02-29T22:59"],
	["2024-03-01", { seconds: -61 }, "2024-02-29T23:58:59"],
	[
		"2024-03-01",
		{ hours: 0, minutes: -1441, seconds: -86400 },
		"2024-02-27T23:59",
	],
	[
		"2024-03-01",
		{ days: -1, hours: -1, minutes: -1, seconds: -1, milliseconds: -1 },
		"2024-02-28T22:58:58.999",
	],
] as const;

function canonical(text: string, suffix: string): string {
	if (!text.includes("T")) return `${text}T00:00:00.000${suffix}`;
	if (text.includes(".")) return text + suffix;
	return text + (text.split(":").length === 2 ? ":00.000" : ".000") + suffix;
}

describe.each([false, true])("editing with utc=%s", (utc) => {
	const suffix = utc ? "Z" : "";
	const january = new DateTime({ year: 2024, month: 1, day: 31 }, { utc });

	it("applies the entire patch before validating and clamps only an omitted day", () => {
		const leap = january.with({ month: 2 });
		expect(leap.toISODate()).toBe("2024-02-29");
		expect(january.with({ year: 2023, month: 2 }).toISODate()).toBe(
			"2023-02-28",
		);
		expect(leap.with({ year: 2025 }).toISODate()).toBe("2025-02-28");
		const patch = Object.freeze({
			year: 2000,
			month: 2,
			day: 29,
			hour: 23,
			minute: 5,
			second: 6,
			millisecond: 7,
		});
		const edited = january.with(patch);
		expect(edited).not.toBe(january);
		expect(edited.isUTC()).toBe(utc);
		expect(edited.toISOString()).toBe(`2000-02-29T23:05:06.007${suffix}`);
		expect(edited.with({ year: 0 }).toISODate()).toBe("0000-02-29");
		expect(edited.with({ year: 7 }).toISODate()).toBe("0007-02-28");
		expect(edited.with({ second: 0 }).toISOTime()).toBe(
			`23:05:00.007${suffix}`,
		);
		expect(edited.with({ hour: 0 }).toISOTime()).toBe(`00:05:06.007${suffix}`);
		expect(
			edited.with({ minute: 0, second: 0, millisecond: 0 }).toISOTime(),
		).toBe(`23:00:00.000${suffix}`);
		for (const bad of [{ month: 2, day: 31 }, { day: 0 }, { month: 13 }]) {
			expect(() => january.with(Object.freeze(bad))).toThrow(RangeError);
		}
		expect(january.toISOString()).toBe(`2024-01-31T00:00:00.000${suffix}`);
	});

	it("allocates even on unchanged fields and zero steps", () => {
		for (const copy of [
			january.with(Object.freeze({ day: 31 })),
			january.add({ years: 0 }),
			january.add({ months: 0 }),
			january.add({ days: 0 }),
			january.add({ hours: 0 }),
			january.add({ minutes: -0 }),
			january.add({ seconds: 0 }),
			january.add({ milliseconds: 0 }),
		]) {
			expect(copy).not.toBe(january);
			expect(copy.equals(january)).toBe(true);
		}
	});

	it("combines calendar units before balancing signed days and clock fields", () => {
		for (const [start, step, expected] of moves) {
			const before = canonical(start, suffix);
			const value = DateTime.parse(before);
			const result = value.add(Object.freeze(step));
			expect(result.toISOString(), `${start} + ${JSON.stringify(step)}`).toBe(
				canonical(expected, suffix),
			);
			expect(result.isUTC()).toBe(utc);
			expect(value.toISOString()).toBe(before);
		}
	});

	it("agrees with UTC setters on simple clock carries", () => {
		const date = new Date("2024-01-31T23:59:59.999Z");
		const result = january
			.with({ hour: 23, minute: 59, second: 59, millisecond: 999 })
			.add({ milliseconds: 1 });
		date.setUTCMilliseconds(date.getUTCMilliseconds() + 1);
		expect(result.toDate({ utc: true }).getTime()).toBe(date.getTime());
	});

	it("keeps a monthly anchor only when moving from the original date", () => {
		const february = january.add({ months: 1 });
		expect(february.add({ months: 1 }).toISODate()).toBe("2024-03-29");
		expect(february.add({ months: -1 }).toISODate()).toBe("2024-01-29");
		const august = january.with({ month: 8, hour: 9, minute: 30 });
		expect(
			[0, 1, 2].map((months) => august.add({ months }).toISOString()),
		).toEqual([
			`2024-08-31T09:30:00.000${suffix}`,
			`2024-09-30T09:30:00.000${suffix}`,
			`2024-10-31T09:30:00.000${suffix}`,
		]);
		const september = august.add({ months: 1 });
		expect(september.add({ months: 1 }).toISODate()).toBe("2024-10-30");
		expect(september.add({ months: -1 }).toISODate()).toBe("2024-08-30");
	});

	it("rejects mixed signs and oversized steps without mutating the source", () => {
		const max = Number.MAX_SAFE_INTEGER;
		for (const step of [
			{ months: 1, days: -1 },
			{ hours: -1, milliseconds: 1 },
			{ years: 1, months: -12 },
			{ days: -1, hours: 0, seconds: 1 },
			{ years: max },
			{ months: -max },
			{ days: max },
			{ hours: -max },
			{ minutes: max },
			{ seconds: -max },
		])
			expect(() => january.add(Object.freeze(step))).toThrow(RangeError);
		expect(january.toISOString()).toBe(`2024-01-31T00:00:00.000${suffix}`);
	});
});

describe("range", () => {
	it.each([
		["-271821-04-19T00:00:00.001", "-271821-04-19T00:00:00.000", -1],
		["+275760-09-13T23:59:59.999", "+275760-09-14T00:00:00.000", 1],
		["-271821-04-20T00:00:00.000Z", "-271821-04-19T23:59:59.999Z", -1],
		["+275760-09-13T00:00:00.000Z", "+275760-09-13T00:00:00.001Z", 1],
	] as const)("stops at %s", (inside, outside, milliseconds) => {
		const value = DateTime.parse(inside);
		expect(value.toISOString()).toBe(inside);
		expect(() => DateTime.parse(outside)).toThrow(RangeError);
		expect(() => value.add({ milliseconds })).toThrow(RangeError);
		expect(
			value
				.add({ milliseconds: -milliseconds })
				.add({ milliseconds })
				.equals(value),
		).toBe(true);
	});

	it("checks UTC limits after applying the offset", () => {
		expect(DateTime.parse("+275760-09-13T01:00+01:00").getTime()).toBe(
			8_640_000_000_000_000,
		);
		expect(DateTime.parse("-271821-04-19T23:00-01:00").getTime()).toBe(
			-8_640_000_000_000_000,
		);
		expect(() => DateTime.parse("+275760-09-13T00:00-00:01")).toThrow(
			RangeError,
		);
		expect(() => DateTime.parse("-271821-04-20T00:00+00:01")).toThrow(
			RangeError,
		);
		expect(() => DateTime.parse("+275760-09-13T01:00:00.001+01:00")).toThrow(
			RangeError,
		);
		expect(() => DateTime.parse("-271821-04-19T22:59:59.999-01:00")).toThrow(
			RangeError,
		);
	});

	it("applies the same mode bounds to records and patches as to ISO input", () => {
		for (const [fields, utc, patch] of [
			[
				{ year: -271821, month: 4, day: 19, millisecond: 1 },
				false,
				{ millisecond: 0 },
			],
			[{ year: 275760, month: 9, day: 13, hour: 23 }, false, { day: 14 }],
			[{ year: -271821, month: 4, day: 20 }, true, { day: 19 }],
			[{ year: 275760, month: 9, day: 13 }, true, { millisecond: 1 }],
		] as const) {
			const value = new DateTime(fields, { utc });
			expect(() => value.with(patch)).toThrow(RangeError);
			expect(() => new DateTime({ ...fields, ...patch }, { utc })).toThrow(
				RangeError,
			);
		}
	});

	it("moves across the entire Date span without losing a millisecond", () => {
		const first = DateTime.parse("-271821-04-20T00:00Z");
		const last = DateTime.parse("+275760-09-13T00:00Z");
		expect(first.add({ days: 200_000_000 }).equals(last)).toBe(true);
		expect(
			last.add({ days: -199_999_999, milliseconds: -86_399_999 }).getTime(),
		).toBe(first.getTime() + 1);
		const amount = Number.MAX_SAFE_INTEGER;
		expect(first.add({ milliseconds: amount }).getTime()).toBe(
			first.getTime() + amount,
		);
		expect(last.add({ milliseconds: -amount }).getTime()).toBe(
			last.getTime() - amount,
		);
		// The destinations fit, but the supplied steps are not safe integers.
		expect(() => first.add({ milliseconds: amount + 1 })).toThrow(RangeError);
		expect(() => last.add({ milliseconds: -amount - 1 })).toThrow(RangeError);
		expect(
			first.add({ hours: 4_799_999_999, milliseconds: 3_599_999 }).getTime(),
		).toBe(last.getTime() - 1);
		const wall = DateTime.parse("-271821-04-19T00:00:00.001");
		expect(
			wall.add({ days: 200_000_001, milliseconds: 86_399_998 }).toISOString(),
		).toBe("+275760-09-13T23:59:59.999");
	});
});
