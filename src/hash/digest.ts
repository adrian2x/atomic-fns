import { isArrayBuffer, nativeToHex, toBytes } from "../internal/bytes.ts";

/**
 * The digest algorithms every `crypto.subtle` implementation supports.
 * @example
 * ```ts
 * const algorithm: DigestAlgorithm = "SHA-256";
 * await digest(algorithm, "invoice");
 * ```
 */
export type DigestAlgorithm = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";

/**
 * Cryptographic digest of `data` as a lowercase hex string, via `crypto.subtle.digest`. Strings are
 * hashed as UTF-8, replacing each lone surrogate with U+FFFD just as `TextEncoder` does, so
 * `'\uD800'` and `'\uDFFF'` produce the same hash. Bytes in shared memory are copied first, since
 * `crypto.subtle` does not accept them. Rejects with `TypeError` when `crypto.subtle` is missing
 * (insecure browser contexts) or for data that is neither a string nor bytes.
 * @param algorithm `'SHA-1'`, `'SHA-256'`, `'SHA-384'` or `'SHA-512'`.
 * @param data A string, an `ArrayBuffer` or `SharedArrayBuffer`, or a typed array or `DataView`.
 * @returns A promise resolving to the hex digest.
 * @example
 * ```ts
 * await digest("SHA-256", "abc");
 * // "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
 * ```
 */
export async function digest(
	algorithm: DigestAlgorithm,
	data: string | ArrayBuffer | SharedArrayBuffer | ArrayBufferView,
): Promise<string> {
	const subtle = globalThis.crypto?.subtle;
	if (subtle === undefined)
		throw new TypeError("crypto.subtle is not available");
	const view = toBytes(data);
	const bytes = isArrayBuffer(view.buffer)
		? new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
		: view.slice();
	return nativeToHex.call(
		new Uint8Array(await subtle.digest(algorithm, bytes)),
	);
}
