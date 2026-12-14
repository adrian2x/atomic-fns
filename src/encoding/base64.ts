import { toBytes } from "../internal/bytes.ts";
import { type Base64Alphabet, encodeBase64 } from "../internal/codec.ts";

/**
 * Options for {@link toBase64}.
 * @example
 * ```ts
 * const options: ToBase64Options = { alphabet: "base64url", omitPadding: true };
 * toBase64("hi", options); // "aGk"
 * ```
 */
export interface ToBase64Options {
	/** `'base64'` (`+` and `/`, the default) or `'base64url'` (`-` and `_`). */
	alphabet?: "base64" | "base64url";
	/** Omit the trailing `=` padding (default `false`). */
	omitPadding?: boolean;
}

const nativeToBase64 = Uint8Array.prototype.toBase64;

function alphabetOf(options: ToBase64Options | undefined): Base64Alphabet {
	const alphabet = options?.alphabet ?? "base64";
	if (alphabet === "base64" || alphabet === "base64url") return alphabet;
	throw new TypeError("unknown base64 alphabet");
}

/**
 * Base64 of a byte array, a buffer, or a string's UTF-8 bytes, with the `base64url` alphabet as an
 * option. Uses the native `Uint8Array.prototype.toBase64` where present.
 * @param data A `Uint8Array` (or other typed array or `DataView`), an `ArrayBuffer`, or a string.
 * @param options `alphabet` and `omitPadding`.
 * @returns The base64 text.
 * @example
 * ```ts
 * toBase64("hi"); // "aGk="
 * toBase64(new Uint8Array([251, 255]), {
 * 	alphabet: "base64url",
 * 	omitPadding: true,
 * }); // "-_8"
 * ```
 */
export function toBase64(
	data: string | ArrayBuffer | ArrayBufferView,
	options?: ToBase64Options,
): string {
	const alphabet = alphabetOf(options);
	const bytes = toBytes(data);
	const omitPadding = options?.omitPadding === true;
	if (nativeToBase64 !== undefined) {
		return nativeToBase64.call(bytes, { alphabet, omitPadding });
	}
	return encodeBase64(bytes, alphabet, omitPadding);
}
