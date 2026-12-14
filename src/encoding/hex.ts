import { bytesToHex, toBytes } from "../internal/bytes.ts";
import { decodeHex } from "../internal/codec.ts";

const nativeFromHex = Uint8Array.fromHex;

/**
 * Lowercase hex of a byte array, a buffer, or a string's UTF-8 bytes. Uses the native
 * `Uint8Array.prototype.toHex` where present.
 * @param data A `Uint8Array` (or other typed array or `DataView`), an `ArrayBuffer`, or a string.
 * @returns Two hex digits per byte.
 * @example
 * ```ts
 * toHex(new Uint8Array([0, 255])); // "00ff"
 * toHex("hi"); // "6869"
 * ```
 */
export function toHex(data: string | ArrayBuffer | ArrayBufferView): string {
	return bytesToHex(toBytes(data));
}

/**
 * Bytes of hex text, as `Uint8Array.fromHex` reads it (native where present): only an even number
 * of upper- or lowercase hex digits; anything else throws `SyntaxError`.
 * @param text Hex text.
 * @returns The decoded bytes.
 * @example
 * ```ts
 * fromHex("00ff"); // Uint8Array [0, 255]
 * ```
 */
export function fromHex(text: string): Uint8Array {
	if (typeof text !== "string") throw new TypeError("fromHex expects a string");
	return nativeFromHex !== undefined ? nativeFromHex(text) : decodeHex(text);
}
