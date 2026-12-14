import { bytesToHex, toBytes } from "../internal/bytes.ts";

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
