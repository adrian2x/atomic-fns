import { bufferBytes, encodeText } from "../internal/bytes.ts";

/**
 * Lowercase hex of a byte array, a buffer, or a string's UTF-8 bytes. Calls `toHex` directly
 * on plain local `Uint8Array` instances and reads the byte range of other views from their properties.
 * @param data A `Uint8Array` (or other typed array or `DataView`), an `ArrayBuffer`, or a string.
 * @returns Two hex digits per byte.
 * @example
 * ```ts
 * toHex(new Uint8Array([0, 255])); // "00ff"
 * toHex("hi"); // "6869"
 * ```
 */
export function toHex(data: string | ArrayBuffer | ArrayBufferView): string {
	if (typeof data === "string") return encodeText(data, "hex");
	return bufferBytes(data).toHex();
}

/**
 * Converts an even number of upper- or lowercase hex digits with `Uint8Array.fromHex`.
 * Malformed text throws `SyntaxError`. Non-string inputs throw a native `TypeError`.
 * @param text Hex text.
 * @returns The decoded bytes.
 * @example
 * ```ts
 * fromHex("00ff"); // Uint8Array [0, 255]
 * ```
 */
export function fromHex(text: string): Uint8Array {
	return Uint8Array.fromHex(text);
}
