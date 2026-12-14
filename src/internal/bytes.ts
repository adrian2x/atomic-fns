/**
 * Byte and text helpers shared by hashing, ids and encoding.
 */

import { hasSlot, viewBytes } from "./intrinsics.ts";

export { isArrayBuffer } from "./intrinsics.ts";

export const nativeToHex = Uint8Array.prototype.toHex;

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
