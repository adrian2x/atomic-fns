import { randomBytes } from "../internal/crypto.ts";

const URL_ALPHABET =
	"useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict";
const URL_SYMBOLS = [...URL_ALPHABET];

/** Maximum id length {@link nanoid} produces, so an input size cannot allocate without bound. */
const MAX_SIZE = 1024;
/** Batch sizing factor for alphabets that can reject bytes. */
const BATCH_OVERDRAW = 1.6;

/**
 * Maximum number of code points an alphabet may contain, since each draw indexes it with a single
 * random byte.
 */
const MAX_SYMBOLS = 256;

function bitMaskCovering(maxIndex: number): number {
	return (2 << (31 - Math.clz32(maxIndex | 1))) - 1;
}

/** The code points of `alphabet`, or an error if {@link nanoid} cannot draw from it. */
function symbolsOf(alphabet: string): string[] {
	if (typeof alphabet !== "string")
		throw new TypeError("alphabet must be a string");
	if (alphabet === URL_ALPHABET) return URL_SYMBOLS;
	if (!alphabet.isWellFormed())
		throw new RangeError("alphabet must not hold lone surrogates");
	const outOfRange = `alphabet must hold 2 to ${String(MAX_SYMBOLS)} distinct characters`;
	// A code point is one or two UTF-16 units, so a longer string holds too many to spread.
	if (alphabet.length > 2 * MAX_SYMBOLS) throw new RangeError(outOfRange);
	const symbols = [...alphabet];
	if (
		symbols.length < 2 ||
		symbols.length > MAX_SYMBOLS ||
		new Set(symbols).size !== symbols.length
	) {
		throw new RangeError(outOfRange);
	}
	return symbols;
}

/**
 * A random id of `size` characters from `alphabet`, drawn without bias via `crypto.getRandomValues`.
 * Power-of-two alphabet lengths use one byte per character. Other lengths use the byte modulo
 * the alphabet length after rejecting bytes at or above the largest multiple of that length
 * at or below 256. The default is 21 URL-safe characters, about as
 * collision-resistant as a v4 UUID.
 * @param size Characters in the id, an integer from 1 to 1024 (default 21); otherwise throws
 * `TypeError` for a non-number and `RangeError` for any other value.
 * @param alphabet Characters to draw from: a well-formed string of 2 to 256 distinct code points
 * (default `A-Za-z0-9_-`); otherwise throws `TypeError` for a non-string and `RangeError` for any
 * other value.
 * @returns The generated id.
 * @example
 * ```ts
 * nanoid(); // "V1StGXR8_Z5jdHi6B-myT"
 * nanoid(8, "0123456789"); // "48105763"
 * ```
 */
export function nanoid(size = 21, alphabet: string = URL_ALPHABET): string {
	if (typeof size !== "number") throw new TypeError("size must be a number");
	if (!Number.isInteger(size) || size < 1 || size > MAX_SIZE) {
		throw new RangeError(
			`size must be an integer from 1 to ${String(MAX_SIZE)}`,
		);
	}
	const symbols = symbolsOf(alphabet);
	const symbolCount = symbols.length;
	const mask = symbolCount - 1;
	let id = "";
	if ((symbolCount & mask) === 0) {
		for (const byte of randomBytes(size)) id += symbols[byte & mask];
		return id;
	}

	const limit = MAX_SYMBOLS - (MAX_SYMBOLS % symbolCount);
	const batch = Math.ceil(
		(BATCH_OVERDRAW * bitMaskCovering(mask) * size) / symbolCount,
	);
	let length = 0;
	while (true) {
		for (const byte of randomBytes(batch)) {
			if (byte >= limit) continue;
			id += symbols[byte % symbolCount];
			if (++length === size) return id;
		}
	}
}
