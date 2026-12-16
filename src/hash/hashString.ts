const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** One byte into an FNV-1a state. */
function step(state: number, byte: number): number {
	return Math.imul(state ^ byte, FNV_PRIME);
}

/** String(number) is ASCII, so each code unit is already a UTF-8 byte. */
export function hashNumberString(value: number): number {
	const str = String(value);
	let state = FNV_OFFSET;
	for (let i = 0; i < str.length; i++) {
		state = Math.imul(state ^ str.charCodeAt(i), FNV_PRIME);
	}
	return state;
}

let encoder: TextEncoder | undefined;
let scratch: Uint8Array<ArrayBuffer> | undefined;

function hashLongString(str: string): number {
	encoder ??= new TextEncoder();
	scratch ??= new Uint8Array(8192);
	const bytes = scratch;
	let state = FNV_OFFSET;
	let offset = 0;
	while (offset < str.length) {
		// encodeInto consumes whole code points and reports read in UTF-16 code units.
		const { read, written } = encoder.encodeInto(str.slice(offset), bytes);
		for (let i = 0; i < written; i++) {
			state = Math.imul(state ^ bytes[i], FNV_PRIME);
		}
		offset += read;
	}
	return state >>> 0;
}

/**
 * 32-bit FNV-1a hash of the UTF-8 bytes of `str`, so it matches FNV-1a in other languages. Lone
 * surrogates count as U+FFFD, just as `TextEncoder` writes them. Fast and well distributed, but not
 * cryptographic.
 * @param str The string to hash.
 * @returns An unsigned 32-bit integer.
 * @example
 * ```ts
 * hashString(""); // 2166136261
 * hashString("a"); // 3826002220
 * ```
 */
export function hashString(str: string): number {
	if (typeof str !== "string")
		throw new TypeError("hashString expects a string");
	if (str.length >= 64) return hashLongString(str);
	let state = FNV_OFFSET;
	// Feed short keys directly into FNV-1a to avoid the encoder call.
	for (let i = 0; i < str.length; i++) {
		let code = str.charCodeAt(i);
		if (code < 0x80) {
			state = step(state, code);
			continue;
		}
		if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
			const low = str.charCodeAt(i + 1);
			if (low >= 0xdc00 && low <= 0xdfff) {
				code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
				i++;
			}
		}
		if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd;
		if (code < 0x800) {
			state = step(state, 0xc0 | (code >> 6));
			state = step(state, 0x80 | (code & 0x3f));
		} else if (code < 0x10000) {
			state = step(state, 0xe0 | (code >> 12));
			state = step(state, 0x80 | ((code >> 6) & 0x3f));
			state = step(state, 0x80 | (code & 0x3f));
		} else {
			state = step(state, 0xf0 | (code >> 18));
			state = step(state, 0x80 | ((code >> 12) & 0x3f));
			state = step(state, 0x80 | ((code >> 6) & 0x3f));
			state = step(state, 0x80 | (code & 0x3f));
		}
	}
	return state >>> 0;
}
