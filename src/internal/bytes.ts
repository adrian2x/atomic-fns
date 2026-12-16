/**
 * Byte and text helpers shared by hashing and encoding.
 */

import {
	hasSlot,
	typedArrayElementCount,
	typedArrayName,
} from "./intrinsics.ts";

const utf8 = new TextEncoder();

// Skip view creation and clearing for short strings.
const minScratchUnits = 32;
const maxScratchUnits = 16 * 1024;
let scratch: Uint8Array | undefined;

/** Encode directly to text so no view of the reusable buffer escapes. */
export function encodeText(text: string, format: "hex" | "base64"): string {
	if (text.length < minScratchUnits || text.length > maxScratchUnits) {
		const bytes = utf8.encode(text);
		return format === "hex" ? bytes.toHex() : bytes.toBase64();
	}

	// Each UTF-16 code unit needs at most three UTF-8 bytes, including lone surrogates.
	scratch ??= new Uint8Array(3 * maxScratchUnits);
	const { written } = utf8.encodeInto(text, scratch);
	const bytes = new Uint8Array(scratch.buffer, 0, written);
	try {
		return format === "hex" ? bytes.toHex() : bytes.toBase64();
	} finally {
		bytes.fill(0);
	}
}

/** The bytes of a string (UTF-8), a buffer or a view, without copying a buffer or view. */
export function toBytes(
	data: string | ArrayBuffer | SharedArrayBuffer | ArrayBufferView,
): Uint8Array {
	if (typeof data === "string") return utf8.encode(data);
	return bufferBytes(data);
}

/** Wrap a buffer or the visible range of a view without copying. */
export function bufferBytes(
	data: ArrayBuffer | SharedArrayBuffer | ArrayBufferView,
): Uint8Array {
	if (ArrayBuffer.isView(data)) {
		if (isPlainBytes(data)) return data;
		return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
	}
	checkBuffer(data);
	return new Uint8Array(data);
}

/** A local `Uint8Array` that its own `toHex` and `toBase64` accept. */
function isPlainBytes(data: ArrayBufferView): data is Uint8Array {
	return (
		Object.getPrototypeOf(data) === Uint8Array.prototype &&
		typedArrayName(data) === "Uint8Array" &&
		// toHex and toBase64 throw on an out-of-bounds view, which encodes as empty.
		typedArrayElementCount(data) !== 0
	);
}

/** Accept shared and foreign buffers without accepting array-like objects. */
function checkBuffer(data: ArrayBuffer | SharedArrayBuffer): void {
	if (
		!hasSlot(data, "[object ArrayBuffer]") &&
		!hasSlot(data, "[object SharedArrayBuffer]")
	)
		throw new TypeError("expected a string, an ArrayBuffer or a typed array");
}

/** Wrap the bytes first: Web Crypto hashes a detached buffer as empty instead of throwing. */
export function digestSource(
	data: string | ArrayBuffer | SharedArrayBuffer | ArrayBufferView,
): BufferSource {
	if (typeof data === "string") return utf8.encode(data);
	const bytes = bufferBytes(data);
	if (hasSlot(bytes.buffer, "[object ArrayBuffer]"))
		return bytes as Uint8Array<ArrayBuffer>;
	// Copy only the visible bytes. A view's own slice method can alias shared memory.
	return new Uint8Array(bytes);
}
