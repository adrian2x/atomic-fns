import { Mean } from "../internal/mean.ts";

/**
 * Averages the numbers in an iterable; an empty iterable returns `NaN`, as in lodash.
 * @param values The numbers to average.
 * @returns The arithmetic mean.
 * @throws {TypeError} when `values` is not iterable (including `null` and `undefined`, which lodash
 * averages to `NaN`) or contains a non-number.
 * @example
 * ```ts
 * mean([4, 2, 8, 6]); // 5
 * mean([]); // NaN
 * ```
 */
export function mean(values: Iterable<number>): number {
	const average = new Mean();
	for (const value of values) {
		if (typeof value !== "number")
			throw new TypeError(`mean expects numbers, got ${typeof value}`);
		average.add(value);
	}
	return average.value();
}

/**
 * Options for {@link formatBytes}.
 * @example
 * ```ts
 * const options: FormatBytesOptions = { binary: true, locale: "de" };
 * formatBytes(1536, options); // "1,5 KiB"
 * ```
 */
export interface FormatBytesOptions {
	/**
	 * A BCP 47 tag or list of tags for formatting the number, as `Intl.NumberFormat` accepts them.
	 */
	locale?: Intl.LocalesArgument;
	/** Use powers of 1024 and IEC units (`KiB`, `MiB`) instead of powers of 1000 (`kB`, `MB`). */
	binary?: boolean;
}

const DECIMAL_UNITS = [
	"B",
	"kB",
	"MB",
	"GB",
	"TB",
	"PB",
	"EB",
	"ZB",
	"YB",
] as const;
const BINARY_UNITS = [
	"B",
	"KiB",
	"MiB",
	"GiB",
	"TiB",
	"PiB",
	"EiB",
	"ZiB",
	"YiB",
] as const;

/** Fraction digits needed to show three significant digits below 1000 and none above. */
function fractionDigits(size: number): number {
	if (size < 10) return 2;
	if (size < 100) return 1;
	return 0;
}

function roundSize(size: number): number {
	const digits = fractionDigits(size);
	// Round the printed decimal so a tie such as 1.005 rounds up before choosing the unit.
	const [mantissa, exp = "0"] = String(size).split("e");
	const [whole, fraction = ""] = mantissa.split(".");
	const coefficient = (whole + fraction).replace(/^0+(?=\d)/, "");
	const exponent = Number(exp) - fraction.length;
	const drop = -digits - exponent;
	if (drop <= 0) return size;
	const { length } = coefficient;
	const head = length > drop ? coefficient.slice(0, length - drop) : "0";
	const tail = length >= drop ? coefficient.slice(length - drop) : "";
	const half = "5".padEnd(tail.length, "0");
	const magnitude = BigInt(head) + (tail >= half ? 1n : 0n);
	return Number(`${magnitude}e${-digits}`);
}

const MAX_CACHED_FORMATS = 64;
/**
 * Formatters keyed by fraction digits and locale tag; cleared when full since locales may come from
 * requests.
 */
const formats = new Map<string, Intl.NumberFormat>();

function numberFormat(
	locale: Intl.LocalesArgument,
	digits: number,
): Intl.NumberFormat {
	const options = { maximumFractionDigits: digits };
	// Locale lists and Intl.Locale objects have no cheap exact key, so they are not cached.
	if (locale !== undefined && typeof locale !== "string")
		return new Intl.NumberFormat(locale, options);
	const key = locale === undefined ? `${digits}` : `${digits} ${locale}`;
	let format = formats.get(key);
	if (format === undefined) {
		format = new Intl.NumberFormat(locale, options);
		if (formats.size >= MAX_CACHED_FORMATS) formats.clear();
		formats.set(key, format);
	}
	return format;
}

/**
 * Formats a byte count as a human-readable string, rounded to about three significant digits. Uses
 * powers of 1000 with SI units by default, or powers of 1024 with IEC units when `binary` is set.
 * The number is formatted with `Intl.NumberFormat` using `locale`, followed by a space and the unit
 * symbol. Values past the yottabyte keep the largest unit.
 * @param n The byte count; may be negative or fractional.
 * @param options `locale` and `binary`.
 * @returns The formatted size.
 * @throws {TypeError} when `n` is not a number.
 * @throws {RangeError} when `n` is not finite.
 * @example
 * ```ts
 * formatBytes(1536); // "1.54 kB"
 * formatBytes(1536, { binary: true }); // "1.5 KiB"
 * formatBytes(1234567, { locale: "de" }); // "1,23 MB"
 * ```
 */
export function formatBytes(n: number, options?: FormatBytesOptions): string {
	if (typeof n !== "number") throw new TypeError("n must be a number");
	if (!Number.isFinite(n)) throw new RangeError("n must be finite");
	const binary = options?.binary ?? false;
	const units = binary ? BINARY_UNITS : DECIMAL_UNITS;
	const base = binary ? 1024 : 1000;
	const size = Math.abs(n);
	let exponent = 0;
	let rounded = roundSize(size);
	while (exponent < units.length - 1 && rounded >= base) {
		exponent++;
		rounded = roundSize(size / base ** exponent);
	}
	// `|| 0` converts -0 to 0 when a negative size rounds to zero.
	const value = (n < 0 ? -rounded : rounded) || 0;
	const formatted = numberFormat(
		options?.locale,
		fractionDigits(rounded),
	).format(value);
	// Intl's `style: 'unit'` would localize the symbols, but it has no IEC units and stops at petabyte.
	return `${formatted} ${units[exponent]}`;
}
