import {
	DAY,
	calendarDate,
	checkDate,
	clock,
	dayNumber,
	monthLength,
} from "./calendar.ts";
import { readFields, readRecord, readUTC } from "./fields.ts";
import {
	displayYear,
	isoDate,
	isoTime,
	parseISO,
	timeString,
	two,
} from "./iso.ts";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const months = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];
const suffix = " GMT+0000 (Coordinated Universal Time)";
const limit = 100_000_000;

// A private identity lets factories initialize validated fields directly.
const internal = { year: 0, month: 1, day: 1 };

function checkRange(days: number, time: number, utc: boolean): void {
	if (
		utc
			? days < -limit || days > limit || (days === limit && time !== 0)
			: days < -limit - 1 || days > limit || (days === -limit - 1 && time === 0)
	) {
		throw new RangeError("Date-time outside the supported range");
	}
}

/**
 * An immutable ISO date and time with millisecond precision. Bare fields are floating.
 * UTC values identify an instant. Editing and comparison use the stored fields in both modes.
 * Months start at 1. When an inherited day does not fit the target month, adding years or months
 * or calling `with` without `day` moves it to the last day of that month.
 *
 * @example
 * ```ts
 * const start = DateTime.parse("2024-08-31T09:30");
 * start.add({ months: 1 }).toISOString(); // "2024-09-30T09:30:00.000"
 * start.add({ months: 2 }).toISOString(); // "2024-10-31T09:30:00.000"
 * ```
 */
export class DateTime {
	#year!: number;
	#month!: number;
	#day!: number;
	#days!: number;
	#clock!: number;
	#utc!: boolean;

	/**
	 * Sets year, month (1-12), day and optional hour, minute, second and millisecond.
	 * Missing clock fields default to zero. Set `utc: true` for UTC.
	 * Explicit `undefined` is rejected on supplied fields and on a supplied `utc` option,
	 * not on an omitted options argument.
	 * @throws {TypeError} for missing, unknown or nonnumeric fields.
	 * @throws {RangeError} for invalid or nonintegral components.
	 */
	constructor(
		fields: {
			year: number;
			month: number;
			day: number;
			hour?: number;
			minute?: number;
			second?: number;
			millisecond?: number;
		},
		options: { utc?: boolean } | undefined = undefined,
	) {
		if (fields === internal) return;
		const { year, month, day, hour, minute, second, millisecond } =
			readRecord(fields);
		if (year === undefined || month === undefined || day === undefined)
			throw new TypeError("Expected year, month and day");
		checkDate(year, month, day);
		this.#assign(
			year,
			month,
			day,
			dayNumber(year, month, day),
			clock(hour, minute, second, millisecond),
			options !== undefined && readUTC(options, false),
		);
	}

	#assign(
		year: number,
		month: number,
		day: number,
		days: number,
		time: number,
		utc: boolean,
	): void {
		checkRange(days, time, utc);
		this.#year = year;
		this.#month = month;
		this.#day = day;
		this.#days = days;
		this.#clock = time;
		this.#utc = utc;
	}

	static #create(
		year: number,
		month: number,
		day: number,
		time: number,
		utc: boolean,
		delta = 0,
	): DateTime {
		const value = new DateTime(internal);
		const carry = Math.floor(time / DAY);
		const days = dayNumber(year, month, day) + delta + carry;
		if (delta + carry !== 0) {
			({ year, month, day } = calendarDate(days));
		}
		value.#assign(year, month, day, days, time - carry * DAY, utc);
		return value;
	}

	/**
	 * Parses ISO dates and date-times. Dates alone mean midnight. No suffix or `-00:00`
	 * keeps fields floating. Z and other numeric offsets give a UTC value.
	 * @throws {RangeError} for invalid dates, leap seconds or more than three fractional digits.
	 */
	static parse(text: string): DateTime {
		const { year, month, day, time, utc } = parseISO(text);
		return DateTime.#create(year, month, day, time, utc);
	}

	/** Copies a native Date's instant into UTC. An invalid Date throws RangeError. */
	static fromDate(date: Date): DateTime {
		const native = Date.prototype;
		if (Number.isNaN(native.getTime.call(date)))
			throw new RangeError("Invalid Date");
		return DateTime.#create(
			native.getUTCFullYear.call(date),
			native.getUTCMonth.call(date) + 1,
			native.getUTCDate.call(date),
			clock(
				native.getUTCHours.call(date),
				native.getUTCMinutes.call(date),
				native.getUTCSeconds.call(date),
				native.getUTCMilliseconds.call(date),
			),
			true,
		);
	}

	/** Returns true for an exact UTC instant and false for floating fields. */
	isUTC(): boolean {
		return this.#utc;
	}

	/**
	 * Replaces fields together. Clamp an inherited day at month end, but reject an impossible explicit day.
	 * Requires a nonempty patch. Explicit `undefined` is rejected on supplied fields.
	 * @example
	 * ```ts
	 * DateTime.parse("2024-01-31").with({ month: 2 }).toISODate(); // "2024-02-29"
	 * ```
	 */
	with(
		patch: {
			year?: number;
			month?: number;
			day?: number;
			hour?: number;
			minute?: number;
			second?: number;
			millisecond?: number;
		} & (
			| { year: number }
			| { month: number }
			| { day: number }
			| { hour: number }
			| { minute: number }
			| { second: number }
			| { millisecond: number }
		),
	): DateTime {
		const t = this.#clock;
		const fields = readFields(patch, false);
		const year = fields.year ?? this.#year;
		const month = fields.month ?? this.#month;
		const day = fields.day ?? Math.min(this.#day, monthLength(year, month));
		checkDate(year, month, day);
		return DateTime.#create(
			year,
			month,
			day,
			clock(
				fields.hour ?? Math.floor(t / 3600000),
				fields.minute ?? Math.floor(t / 60000) % 60,
				fields.second ?? Math.floor(t / 1000) % 60,
				fields.millisecond ?? t % 1000,
			),
			this.#utc,
		);
	}

	/**
	 * Moves by signed years, months, days, hours, minutes, seconds or milliseconds.
	 * Years and months clamp once, then days and clock units carry across dates.
	 * Requires a nonempty step. Explicit `undefined` is rejected on supplied fields.
	 * @throws {RangeError} for mixed signs, unsafe integers or an out-of-range result.
	 * @example
	 * ```ts
	 * DateTime.parse("2024-03-01").add({ days: -1 }).toISODate(); // "2024-02-29"
	 * ```
	 */
	add(
		step: {
			years?: number;
			months?: number;
			days?: number;
			hours?: number;
			minutes?: number;
			seconds?: number;
			milliseconds?: number;
		} & (
			| { years: number }
			| { months: number }
			| { days: number }
			| { hours: number }
			| { minutes: number }
			| { seconds: number }
			| { milliseconds: number }
		),
	): DateTime {
		const currentMonth = this.#month;
		const {
			years = 0,
			months = 0,
			days = 0,
			hours = 0,
			minutes = 0,
			seconds = 0,
			milliseconds = 0,
		} = readFields(step, true);
		// All nonzero amounts have the same sign. No larger move can end in range.
		if (
			Math.abs(years) > 550000 ||
			Math.abs(months) > 6600000 ||
			Math.abs(days) > 200000001 ||
			Math.abs(hours) > 4800000048 ||
			Math.abs(minutes) > 288000002880 ||
			Math.abs(seconds) > 17280000172800
		)
			throw new RangeError("Date-time step outside the supported range");
		const target = currentMonth - 1 + months;
		const carry = Math.floor(target / 12);
		const year = this.#year + years + carry;
		const month = target - carry * 12 + 1;
		const day = Math.min(this.#day, monthLength(year, month));
		// Split before scaling so even a safe integer near 2^53 keeps its last millisecond.
		const whole =
			days +
			Math.trunc(hours / 24) +
			Math.trunc(minutes / 1440) +
			Math.trunc(seconds / 86400) +
			Math.trunc(milliseconds / DAY);
		const time =
			this.#clock +
			(hours % 24) * 3600000 +
			(minutes % 1440) * 60000 +
			(seconds % 86400) * 1000 +
			(milliseconds % DAY);
		return DateTime.#create(year, month, day, time, this.#utc, whole);
	}

	/**
	 * Creates a fresh Date. Floating values use native local construction, including clock
	 * changes, unless `utc: true` is supplied. UTC values preserve their exact timestamp.
	 * Explicit `undefined` is rejected on a supplied `utc` option, not on an omitted options argument.
	 * A floating value outside Date's range gives an Invalid Date.
	 * @throws {RangeError} when explicit UTC conversion exceeds Date's range.
	 */
	toDate(options?: { utc: true }): Date {
		const utc = options !== undefined ? readUTC(options, true) : this.#utc;
		const year = this.#year;
		const early = year >= 0 && year < 100;
		const month = this.#month - 1;
		const day = this.#day;
		const hour = Math.floor(this.#clock / 3600000);
		const minute = Math.floor(this.#clock / 60000) % 60;
		const second = Math.floor(this.#clock / 1000) % 60;
		const ms = this.#clock % 1000;
		if (!utc)
			return early
				? new Date(this.#iso())
				: new Date(year, month, day, hour, minute, second, ms);
		// Date.UTC maps 0-99 to 1900-1999. Shift by one full Gregorian cycle.
		const timestamp = Date.UTC(
			early ? year + 400 : year,
			month,
			day,
			hour,
			minute,
			second,
			ms,
		);
		if (Number.isNaN(timestamp))
			throw new RangeError("Outside Date's UTC range");
		return new Date(early ? timestamp - 146097 * DAY : timestamp);
	}

	#requireUTC(): void {
		if (!this.#utc) throw new TypeError("Expected a UTC date-time");
	}

	#weekday(): number {
		return (((this.#days + 4) % 7) + 7) % 7;
	}

	/** Returns the literal ISO year. */
	getFullYear(): number {
		return this.#year;
	}

	/** Returns the month from 1 (January) to 12. */
	getMonth(): number {
		return this.#month;
	}

	/** Returns the day of the month, starting at 1. */
	getDate(): number {
		return this.#day;
	}

	/** Returns the weekday from 0 (Sunday) to 6. */
	getDay(): number {
		return this.#weekday();
	}

	/** Returns the hour from 0 to 23. */
	getHours(): number {
		return Math.floor(this.#clock / 3_600_000);
	}

	/** Returns the minute from 0 to 59. */
	getMinutes(): number {
		return Math.floor(this.#clock / 60_000) % 60;
	}

	/** Returns the second from 0 to 59. */
	getSeconds(): number {
		return Math.floor(this.#clock / 1000) % 60;
	}

	/** Returns the millisecond from 0 to 999. */
	getMilliseconds(): number {
		return this.#clock % 1000;
	}

	/** Returns the literal ISO year. Throws TypeError on floating values. */
	getUTCFullYear(): number {
		this.#requireUTC();
		return this.#year;
	}

	/** Returns the month from 1 (January) to 12. Throws TypeError on floating values. */
	getUTCMonth(): number {
		this.#requireUTC();
		return this.#month;
	}

	/** Returns the day of the month, starting at 1. Throws TypeError on floating values. */
	getUTCDate(): number {
		this.#requireUTC();
		return this.#day;
	}

	/** Returns the weekday from 0 (Sunday) to 6. Throws TypeError on floating values. */
	getUTCDay(): number {
		this.#requireUTC();
		return this.#weekday();
	}

	/** Returns the hour from 0 to 23. Throws TypeError on floating values. */
	getUTCHours(): number {
		this.#requireUTC();
		return Math.floor(this.#clock / 3_600_000);
	}

	/** Returns the minute from 0 to 59. Throws TypeError on floating values. */
	getUTCMinutes(): number {
		this.#requireUTC();
		return Math.floor(this.#clock / 60_000) % 60;
	}

	/** Returns the second from 0 to 59. Throws TypeError on floating values. */
	getUTCSeconds(): number {
		this.#requireUTC();
		return Math.floor(this.#clock / 1000) % 60;
	}

	/** Returns the millisecond from 0 to 999. Throws TypeError on floating values. */
	getUTCMilliseconds(): number {
		this.#requireUTC();
		return this.#clock % 1000;
	}

	/** Returns epoch milliseconds. Throws TypeError for a floating value. */
	getTime(): number {
		this.#requireUTC();
		return this.#days * DAY + this.#clock;
	}

	/** Orders fields from year to millisecond. Floating precedes UTC when all fields match. */
	static compare(a: DateTime, b: DateTime): -1 | 0 | 1 {
		const delta =
			a.#days - b.#days ||
			a.#clock - b.#clock ||
			Number(a.#utc) - Number(b.#utc);
		return delta < 0 ? -1 : delta > 0 ? 1 : 0;
	}

	/** Returns true only for the same fields and mode. */
	equals(other: DateTime): boolean {
		return (
			this.#days === other.#days &&
			this.#clock === other.#clock &&
			this.#utc === other.#utc
		);
	}

	/** Throws TypeError to prevent implicit arithmetic and comparison. Use DateTime.compare. */
	valueOf(): never {
		throw new TypeError("Use DateTime.compare or equals");
	}

	#iso(): string {
		return `${isoDate(this.#year, this.#month, this.#day)}T${isoTime(this.#clock, this.#utc)}`;
	}

	/** Returns complete ISO text with three fractional digits and Z only for UTC. */
	toISOString(): string {
		return this.#iso();
	}
	/** Returns the ISO calendar date, including the sign for expanded years. */
	toISODate(): string {
		return isoDate(this.#year, this.#month, this.#day);
	}
	/** Returns the ISO clock through milliseconds with Z only for UTC. */
	toISOTime(): string {
		return isoTime(this.#clock, this.#utc);
	}

	#dateText(): string {
		return `${weekdays[this.#weekday()]} ${months[this.#month - 1]} ${two(this.#day)} ${displayYear(this.#year)}`;
	}
	#timeText(): string {
		return timeString(this.#clock) + (this.#utc ? suffix : "");
	}

	/** Returns the English weekday, month, day and year. */
	toDateString(): string {
		return this.#dateText();
	}
	/** Returns HH:mm:ss and the UTC label for UTC values. */
	toTimeString(): string {
		return this.#timeText();
	}
	/** Returns the English date and time, including a zone label only for UTC. */
	toString(): string {
		return `${this.#dateText()} ${this.#timeText()}`;
	}
	/** Returns native GMT text. Throws TypeError for a floating value. */
	toUTCString(): string {
		this.#requireUTC();
		return `${weekdays[this.#weekday()]}, ${two(this.#day)} ${months[this.#month - 1]} ${displayYear(this.#year)} ${timeString(this.#clock)} GMT`;
	}
	/** Serializes the full ISO date-time. Use DateTime.parse to restore the value. */
	toJSON(_key?: string): string {
		return this.#iso();
	}
}
