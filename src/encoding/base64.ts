import { bufferBytes, encodeText, toBytes } from "../internal/bytes.ts";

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
	/** Only `true` omits the trailing `=` padding (default `false`). */
	omitPadding?: boolean;
}

/**
 * Options for {@link fromBase64}.
 * @example
 * ```ts
 * const options: FromBase64Options = { alphabet: "base64url" };
 * fromBase64("-_8", options); // Uint8Array [251, 255]
 * ```
 */
export interface FromBase64Options {
	/** `'base64'` (`+` and `/`, the default) or `'base64url'` (`-` and `_`). */
	alphabet?: "base64" | "base64url";
}

const url = Object.freeze({ alphabet: "base64url", omitPadding: false });
const unpadded = Object.freeze({ alphabet: "base64", omitPadding: true });
const urlUnpadded = Object.freeze({ alphabet: "base64url", omitPadding: true });

/**
 * Base64 of a byte array, a buffer, or a string's UTF-8 bytes. Calls `toBase64` directly
 * on plain local `Uint8Array` instances and reads the byte range of other views from their properties.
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
	if (options == null) {
		if (typeof data === "string") return encodeText(data, "base64");
		return bufferBytes(data).toBase64();
	}
	// Option getters can reenter the encoder. Keep these bytes independent of scratch.
	const alphabet = options.alphabet ?? "base64";
	if (alphabet === "base64url")
		return toBytes(data).toBase64(
			options.omitPadding === true ? urlUnpadded : url,
		);
	if (alphabet !== "base64") throw new TypeError("unknown base64 alphabet");
	const bytes = toBytes(data);
	return options.omitPadding === true
		? bytes.toBase64(unpadded)
		: bytes.toBase64();
}

/**
 * Decodes base64 with `Uint8Array.fromBase64` in loose mode. ASCII whitespace is skipped and
 * padding is optional. Invalid characters and malformed chunks throw `SyntaxError`.
 * Non-string inputs throw a native `TypeError`. Decode the bytes to text with `TextDecoder`.
 * @param text Base64 text.
 * @param options Only `alphabet` is read. Other fields, including `lastChunkHandling`, are ignored.
 * @returns The decoded bytes.
 * @example
 * ```ts
 * fromBase64("aGk="); // Uint8Array [104, 105]
 * new TextDecoder().decode(fromBase64("aGk")); // "hi"
 * ```
 */
export function fromBase64(
	text: string,
	options?: FromBase64Options,
): Uint8Array {
	const alphabet = options?.alphabet ?? "base64";
	return alphabet === "base64"
		? Uint8Array.fromBase64(text)
		: Uint8Array.fromBase64(text, { alphabet });
}
