export const DAY = 86_400_000;
const CYCLE = 146_097;

export function monthLength(year: number, month: number): number {
	if (month === 2) {
		return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
	}
	return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

export function checkDate(year: number, month: number, day: number): void {
	if (
		year < -271821 ||
		year > 275760 ||
		month < 1 ||
		month > 12 ||
		day < 1 ||
		day > monthLength(year, month)
	) {
		throw new RangeError("Invalid calendar date");
	}
}

export function clock(
	hour: number,
	minute: number,
	second: number,
	millisecond: number,
): number {
	if (
		hour < 0 ||
		hour > 23 ||
		minute < 0 ||
		minute > 59 ||
		second < 0 ||
		second > 59 ||
		millisecond < 0 ||
		millisecond > 999
	) {
		throw new RangeError("Invalid clock time");
	}
	return ((hour * 60 + minute) * 60 + second) * 1000 + millisecond;
}

// Start in March so the leap day ends the year. Each five-month block from
// March or August has 153 days. 1970-01-01 lies 719468 days after 0000-03-01.
export function dayNumber(year: number, month: number, day: number): number {
	const y = month <= 2 ? year - 1 : year;
	const m = month <= 2 ? month + 9 : month - 3;
	return (
		y * 365 +
		Math.floor(y / 4) -
		Math.floor(y / 100) +
		Math.floor(y / 400) +
		Math.floor((153 * m + 2) / 5) +
		day -
		1 -
		719468
	);
}

// Invert dayNumber in bounded work, including the two partial days beyond
// Date's range. Floor division keeps the position within the cycle positive.
export function calendarDate(days: number): {
	year: number;
	month: number;
	day: number;
} {
	const shifted = days + 719468;
	const era = Math.floor(shifted / CYCLE);
	const inEra = shifted - era * CYCLE;
	const century = Math.min(3, Math.floor(inEra / 36524));
	const inCentury = inEra - century * 36524;
	const blocks = Math.floor(inCentury / 1461);
	const inBlock = inCentury - blocks * 1461;
	const year = Math.min(3, Math.floor(inBlock / 365));
	const inYear = inBlock - year * 365;
	const m = Math.floor((5 * inYear + 2) / 153);
	return {
		year: era * 400 + century * 100 + blocks * 4 + year + (m >= 10 ? 1 : 0),
		month: m >= 10 ? m - 9 : m + 3,
		day: inYear - Math.floor((153 * m + 2) / 5) + 1,
	};
}
