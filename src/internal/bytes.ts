/**
 * Byte and text helpers shared by hashing, ids and encoding.
 */

import { hasSlot, viewBytes } from "./intrinsics.ts";

export { isArrayBuffer } from "./intrinsics.ts";

const nativeToHex = Uint8Array.prototype.toHex;

const HEX = Array.from({ length: 256 }, (_, i) =>
	i.toString(16).padStart(2, "0"),
);

/** Lowercase hex of `bytes`, two digits per byte. */
export function bytesToHex(bytes: Uint8Array): string {
	if (nativeToHex !== undefined) return nativeToHex.call(bytes);
	let out = "";
	for (const byte of bytes) out += HEX[byte];
	return out;
}

/** The bytes of a string (UTF-8), a buffer or a view, without copying a buffer or view. */
export function toBytes(
	data: string | ArrayBuffer | SharedArrayBuffer | ArrayBufferView,
): Uint8Array {
	if (typeof data === "string") return new TextEncoder().encode(data);
	if (ArrayBuffer.isView(data)) return viewBytes(data);
	// One call per input, so the slots are probed exactly whatever the tag says.
	if (
		typeof data === "object" &&
		data !== null &&
		(hasSlot(data, "[object ArrayBuffer]") ||
			hasSlot(data, "[object SharedArrayBuffer]"))
	)
		return new Uint8Array(data as ArrayBufferLike);
	throw new TypeError("expected a string, an ArrayBuffer or a typed array");
}
