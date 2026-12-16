/**
 * Byte and text helpers shared by hashing, ids and encoding.
 */

import { hasSlot } from "./intrinsics.ts";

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

/** Lowercase hex of `bytes`, two digits per byte. */
export function bytesToHex(bytes: Uint8Array): string {
	return bytes.toHex();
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
		if (data.constructor === Uint8Array) return data as Uint8Array;
		return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
	}
	if (!(data instanceof ArrayBuffer)) checkBuffer(data);
	return new Uint8Array(data);
}

/** Accept shared and foreign buffers without accepting array-like objects. */
function checkBuffer(data: ArrayBuffer | SharedArrayBuffer): void {
	if (
		!hasSlot(data, "[object ArrayBuffer]") &&
		!hasSlot(data, "[object SharedArrayBuffer]")
	)
		throw new TypeError("expected a string, an ArrayBuffer or a typed array");
}

/** Web Crypto accepts ordinary buffers and views directly, including those from other realms. */
export function digestSource(
	data: string | ArrayBuffer | SharedArrayBuffer | ArrayBufferView,
): BufferSource {
	if (typeof data === "string") return utf8.encode(data);
	const buffer = ArrayBuffer.isView(data) ? data.buffer : data;
	if (
		buffer instanceof ArrayBuffer ||
		!hasSlot(buffer, "[object SharedArrayBuffer]")
	)
		return data as BufferSource;
	// Copy only the visible bytes. A view's own slice method can alias shared memory.
	if (ArrayBuffer.isView(data)) return new Uint8Array(toBytes(data));
	return new Uint8Array(data).slice();
}
