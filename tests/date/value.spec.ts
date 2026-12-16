import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import { DateTime } from "../../src/date/index.ts";

const utcLabel = " GMT+0000 (Coordinated Universal Time)";

describe.each([false, true])(
	"text and inherited operations with utc=%s",
	(utc) => {
		const suffix = utc ? "Z" : "";
		const label = utc ? utcLabel : "";

		it("writes canonical ISO parts and fixed English text down to whole seconds", () => {
			for (const [date, clock, english] of [
				["2024-01-31", "09:30:00.000", "Wed Jan 31 2024"],
				["2024-02-29", "00:01:02.120", "Thu Feb 29 2024"],
				["-000001-01-01", "00:00:00.007", "Fri Jan 01 -0001"],
				["+010000-01-01", "23:59:59.999", "Sat Jan 01 10000"],
			] as const) {
				const iso = `${date}T${clock}${suffix}`;
				const value = DateTime.parse(iso);
				const time = clock.slice(0, 8) + label;
				expect(value.toISOString()).toBe(iso);
				expect(value.toISODate()).toBe(date);
				expect(value.toISOTime()).toBe(clock + suffix);
				expect(value.toDateString()).toBe(english);
				expect(value.toTimeString()).toBe(time);
				expect(value.toString()).toBe(`${english} ${time}`);
				expect(String(value)).toBe(`${english} ${time}`);
				expect(() => DateTime.parse(String(value))).toThrow(RangeError);
				expect(value.toJSON("startsAt")).toBe(iso);
				expect(JSON.stringify(value)).toBe(JSON.stringify(iso));
			}
			if (utc) {
				expect(DateTime.parse("2024-01-31T09:30Z").toUTCString()).toBe(
					"Wed, 31 Jan 2024 09:30:00 GMT",
				);
			}
		});

		it("round-trips the designated JSON field alongside an identical string label", () => {
			const iso = `2024-01-31T09:30:00.007${suffix}`;
			const original = DateTime.parse(iso);
			const payload = JSON.stringify({ startsAt: original, label: iso });
			const decoded: { startsAt: string; label: string } = JSON.parse(payload);
			const restored = DateTime.parse(decoded.startsAt);
			expect(restored.equals(original)).toBe(true);
			expect(restored.isUTC()).toBe(utc);
			expect(decoded.label).toBe(iso);
			const malformed = JSON.parse('{"startsAt":"2024-02-30"}');
			expect(() => DateTime.parse(malformed.startsAt)).toThrow(RangeError);
		});

		it("rejects numeric, default and relational coercion", () => {
			const value = DateTime.parse(`2024-01-31T09:30${suffix}`);
			expect(() => value.valueOf()).toThrow(TypeError);
			expect(() => Number(value)).toThrow(TypeError);
			// biome-ignore lint/style/useTemplate: the + operator exercises the default hint, unlike a template literal
			expect(() => value + "").toThrow(TypeError);
			expect(() => value < value).toThrow(TypeError);
		});

		it("reads the original fields and mode through overrides and returns base values", () => {
			class Derived extends DateTime {
				metadata = "ignored";
				static get [Symbol.species](): never {
					throw new Error("species");
				}
				override getMonth(): never {
					throw new Error("month");
				}
				override isUTC(): never {
					throw new Error("mode");
				}
				override toDateString(): never {
					throw new Error("date");
				}
				override toTimeString(): never {
					throw new Error("time");
				}
			}
			const fields = { year: 2024, month: 1, day: 31, hour: 9, minute: 30 };
			const value = new Derived(fields, { utc });
			Object.defineProperty(value, "constructor", {
				get() {
					throw new Error("constructor");
				},
			});
			const same = new DateTime(fields, { utc });
			const opposite = new DateTime(fields, { utc: !utc });
			expect(value.toString()).toBe(`Wed Jan 31 2024 09:30:00${label}`);
			expect(value.equals(same)).toBe(true);
			expect(same.equals(value)).toBe(true);
			expect(DateTime.compare(value, same)).toBe(0);
			expect(DateTime.compare(value, opposite)).toBe(utc ? 1 : -1);
			expect(DateTime.compare(opposite, value)).toBe(utc ? -1 : 1);
			expect(value.equals(opposite)).toBe(false);
			for (const result of [
				value.with({ month: 2 }),
				value.add({ months: 1 }),
			]) {
				expect(Object.getPrototypeOf(result)).toBe(DateTime.prototype);
				expect(result.toISOString()).toBe(`2024-02-29T09:30:00.000${suffix}`);
			}
			const parsed = Derived.parse(same.toISOString());
			expect(Object.getPrototypeOf(parsed)).toBe(DateTime.prototype);
			expect(parsed.equals(same)).toBe(true);
			const imported = Derived.fromDate(same.toDate({ utc: true }));
			expect(Object.getPrototypeOf(imported)).toBe(DateTime.prototype);
			expect(imported.toISOString()).toBe("2024-01-31T09:30:00.000Z");
		});

		it("bypasses overridden formatters for JSON and early-year Date export", () => {
			class Derived extends DateTime {
				override toISOString(): never {
					throw new Error("ISO");
				}
				override toString(): never {
					throw new Error("display");
				}
				override valueOf(): never {
					throw new Error("coercion");
				}
			}
			const value = new Derived(
				{ year: 7, month: 1, day: 1, millisecond: 4 },
				{ utc },
			);
			const iso = `0007-01-01T00:00:00.004${suffix}`;
			expect(value.toJSON()).toBe(iso);
			expect(JSON.stringify({ value })).toBe(`{"value":"${iso}"}`);
			const native = new Date(2000, 0, 1, 0, 0, 0, 4);
			native.setFullYear(7, 0, 1);
			expect(value.toDate().getTime()).toBe(
				utc ? Date.parse(iso) : native.getTime(),
			);
		});
	},
);

describe("DateTime.compare and equals", () => {
	it("orders each field before mode, including values outside the native date range", () => {
		// Adjacent ranks exercise each first difference with later fields running backwards.
		const ordered = [
			"-271821-04-19T00:00:00.001",
			"-000001-12-31T23:59Z",
			"0000-01-01",
			...[
				"2023-12-31T23:59:59.999",
				"2024-01-30T23:59:59.999",
				"2024-01-31T08:59:59.999",
				"2024-01-31T09:29:59.999",
				"2024-01-31T09:30",
				"2024-01-31T09:30:00.001",
				"2024-01-31T09:30:01",
				"2024-01-31T23:59:59.999",
				"2024-02-01T00:00",
			].flatMap((text) => [text, `${text}Z`]),
			"+275760-09-13T00:00Z",
			"+275760-09-13T00:00:00.001",
		].map((text) => DateTime.parse(text));
		// Checking all ordered pairs against their ranks also pins transitivity.
		for (const [i, a] of ordered.entries()) {
			for (const [j, b] of ordered.entries()) {
				assert.strictEqual(
					DateTime.compare(a, b),
					Math.sign(i - j),
					`ranks ${i}, ${j}`,
				);
				assert.strictEqual(a.equals(b), i === j, `ranks ${i}, ${j}`);
			}
		}
	});

	it("groups equivalent spellings and sorts equal keys stably by identity", () => {
		const f1 = DateTime.parse("2024-01-31T09:30");
		const f2 = DateTime.parse("2024-01-31T09:30:00.000-00:00");
		const u1 = DateTime.parse("2024-01-31T09:30+00:00");
		const u2 = DateTime.parse("2024-01-31T11:30+02:00");
		const early = DateTime.parse("2024-01-31T09:29Z");
		const late = DateTime.parse("2024-01-31T09:31");
		for (const [a, b] of [
			[f1, f2],
			[u1, u2],
		] as const) {
			expect(DateTime.compare(a, b)).toBe(0);
			expect(DateTime.compare(b, a)).toBe(0);
			expect(a.equals(b)).toBe(true);
			expect(b.equals(a)).toBe(true);
			expect(a.toISOString()).toBe(b.toISOString());
		}
		expect(DateTime.compare(f1, u1)).toBe(-1);
		expect(DateTime.compare(u1, f2)).toBe(1);
		expect(f1.toDate({ utc: true }).getTime()).toBe(
			u1.toDate({ utc: true }).getTime(),
		);
		const values = [u2, f2, late, u1, early, f1];
		const expected = [early, f2, f1, u2, u1, late];
		values.sort(DateTime.compare);
		for (const [i, value] of expected.entries()) expect(values[i]).toBe(value);
	});

	it("rejects unbranded operands in both positions and borrowed instance methods", () => {
		const value = DateTime.parse("2024-01-31T09:30Z");
		const imitation = Object.create(DateTime.prototype);
		const proxy = new Proxy(value, {});
		for (const input of [
			undefined,
			null,
			false,
			0,
			1n,
			Symbol("date"),
			value.toISOString(),
			new Date(0),
			{ year: 2024, month: 1, day: 31 },
			[],
			() => value,
			imitation,
			proxy,
		]) {
			assert.throws(
				() => Reflect.apply(value.equals, value, [input]),
				TypeError,
			);
			assert.throws(
				() => Reflect.apply(DateTime.compare, undefined, [value, input]),
				TypeError,
			);
			assert.throws(
				() => Reflect.apply(DateTime.compare, undefined, [input, value]),
				TypeError,
			);
		}
		for (const receiver of [imitation, proxy]) {
			for (const key of [
				"isUTC",
				"getFullYear",
				"getMonth",
				"getDate",
				"getDay",
				"getHours",
				"getMinutes",
				"getSeconds",
				"getMilliseconds",
				"getUTCFullYear",
				"getUTCMonth",
				"getUTCDate",
				"getUTCDay",
				"getUTCHours",
				"getUTCMinutes",
				"getUTCSeconds",
				"getUTCMilliseconds",
				"getTime",
				"toDate",
				"toISOString",
				"toISODate",
				"toISOTime",
				"toDateString",
				"toTimeString",
				"toString",
				"toUTCString",
				"toJSON",
			] as const) {
				assert.throws(
					() => Reflect.apply(value[key], receiver, []),
					TypeError,
					key,
				);
			}
			expect(() => value.with.call(receiver, { day: 1 })).toThrow(TypeError);
			expect(() => value.add.call(receiver, { days: 1 })).toThrow(TypeError);
			expect(() =>
				value.with.call(receiver, { year: 2024, month: 13, day: 1 }),
			).toThrow(TypeError);
			expect(() => value.add.call(receiver, { years: 550001 })).toThrow(
				TypeError,
			);
			expect(() => value.equals.call(receiver, value)).toThrow(TypeError);
		}
	});
});
