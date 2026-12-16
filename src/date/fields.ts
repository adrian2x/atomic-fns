import { isObjectPrototype } from "../internal/objectPrototype.ts";

interface Fields {
	year: number;
	month: number;
	day: number;
	hour?: number;
	minute?: number;
	second?: number;
	millisecond?: number;
}

type Step = { [K in keyof Fields as `${K}s`]?: number };

function keys(input: object): string[] {
	if (!input || typeof input !== "object" || Array.isArray(input))
		throw new TypeError("Expected a field record");
	const proto = Object.getPrototypeOf(input);
	if (proto !== null && !isObjectPrototype(proto))
		throw new TypeError("Expected a plain record");
	return Object.keys(input);
}

export function readUTC(
	options: { utc?: boolean },
	exporting: boolean,
): boolean {
	const names = keys(options);
	if (!names.length && !exporting) return false;
	if (names.length === 1 && names[0] === "utc") {
		const utc: unknown = Object.getOwnPropertyDescriptor(options, "utc")?.value;
		if (utc === true || (!exporting && utc === false)) return utc;
	}
	throw new TypeError("Invalid UTC option");
}

const singular = [
	"year",
	"month",
	"day",
	"hour",
	"minute",
	"second",
	"millisecond",
];
const plural = singular.map((name) => `${name}s`);

function readNumber(input: object, name: string): number {
	const n: unknown = Object.getOwnPropertyDescriptor(input, name)?.value;
	if (typeof n !== "number")
		throw new TypeError(`Expected a number for ${name}`);
	if (!Number.isSafeInteger(n))
		throw new RangeError(`Expected a safe integer for ${name}`);
	return n || 0;
}

export interface DateRecord {
	year: number | undefined;
	month: number | undefined;
	day: number | undefined;
	hour: number;
	minute: number;
	second: number;
	millisecond: number;
}

// Same contract as readFields(input, false), returning one fixed-shape record
// with clock fields defaulted to zero for the constructor hot path.
export function readRecord(input: object): DateRecord {
	const names = keys(input);
	if (!names.length) throw new TypeError("Expected at least one field");
	const record: DateRecord = {
		year: undefined,
		month: undefined,
		day: undefined,
		hour: 0,
		minute: 0,
		second: 0,
		millisecond: 0,
	};
	for (const name of names) {
		switch (name) {
			case "year":
				record.year = readNumber(input, name);
				break;
			case "month":
				record.month = readNumber(input, name);
				break;
			case "day":
				record.day = readNumber(input, name);
				break;
			case "hour":
				record.hour = readNumber(input, name);
				break;
			case "minute":
				record.minute = readNumber(input, name);
				break;
			case "second":
				record.second = readNumber(input, name);
				break;
			case "millisecond":
				record.millisecond = readNumber(input, name);
				break;
			default:
				throw new TypeError(`Unknown date field: ${name}`);
		}
	}
	return record;
}

// Snapshot only own enumerable data properties. Never call a field getter,
// or let inherited values fill a missing component.
export function readFields(
	input: object,
	step: boolean,
): Partial<Fields> & Step {
	const names = keys(input);
	if (!names.length) throw new TypeError("Expected at least one field");
	const values: Record<string, number> = Object.create(null);
	let sign = 0;
	for (const name of names) {
		if (!(step ? plural : singular).includes(name))
			throw new TypeError(`Unknown date field: ${name}`);
		const n = readNumber(input, name);
		if (step && n !== 0) {
			if (sign && sign !== Math.sign(n))
				throw new RangeError("Cannot mix positive and negative amounts");
			sign = Math.sign(n);
		}
		values[name] = n;
	}
	return values;
}
