import { checkDate, clock } from "./calendar.ts";

const iso =
	/^(\d{4}|[+-]\d{6})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))?)?$/;

export function parseISO(text: string) {
	if (typeof text !== "string") throw new TypeError("Expected an ISO string");
	const match = iso.exec(text);
	if (!match || match[1] === "-000000")
		throw new RangeError("Invalid ISO date-time");
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	checkDate(year, month, day);
	let time = clock(
		Number(match[4] ?? 0),
		Number(match[5] ?? 0),
		Number(match[6] ?? 0),
		Number(match[7]?.padEnd(3, "0") ?? 0),
	);
	const utc = match[8] !== undefined && match[8] !== "-00:00";
	if (match[9]) {
		const hours = Number(match[10]);
		const minutes = Number(match[11]);
		if (hours > 23 || minutes > 59) throw new RangeError("Invalid ISO offset");
		time -= (match[9] === "-" ? -1 : 1) * (hours * 60 + minutes) * 60000;
	}
	return { year, month, day, time, utc };
}

export function two(n: number): string {
	return n < 10 ? `0${n}` : String(n);
}
export function displayYear(year: number): string {
	if (year >= 1000) return String(year);
	return (year < 0 ? "-" : "") + String(Math.abs(year)).padStart(4, "0");
}
export function isoDate(year: number, month: number, day: number): string {
	const y =
		year >= 0 && year <= 9999
			? displayYear(year)
			: (year < 0 ? "-" : "+") + String(Math.abs(year)).padStart(6, "0");
	return `${y}-${two(month)}-${two(day)}`;
}
export function timeString(time: number): string {
	return `${two(Math.floor(time / 3600000))}:${two(Math.floor(time / 60000) % 60)}:${two(Math.floor(time / 1000) % 60)}`;
}
export function isoTime(time: number, utc: boolean): string {
	return `${timeString(time)}.${String(time % 1000).padStart(3, "0")}${utc ? "Z" : ""}`;
}
