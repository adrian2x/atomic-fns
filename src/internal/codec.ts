/**
 * Portable base64 encoder, for runtimes without the native `Uint8Array` methods.
 */

/** The base64 alphabets, using the names the native methods accept. */
export type Base64Alphabet = "base64" | "base64url";

const CHARACTERS: Record<Base64Alphabet, string> = {
	base64: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
	base64url: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_",
};

export function encodeBase64(
	bytes: Uint8Array,
	alphabet: Base64Alphabet,
	omitPadding: boolean,
): string {
	const characters = CHARACTERS[alphabet];
	let out = "";
	let i = 0;
	for (; i + 2 < bytes.length; i += 3) {
		const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
		out +=
			characters[n >> 18] +
			characters[(n >> 12) & 63] +
			characters[(n >> 6) & 63] +
			characters[n & 63];
	}
	const rest = bytes.length - i;
	if (rest === 1) {
		const n = bytes[i] << 16;
		out +=
			characters[n >> 18] +
			characters[(n >> 12) & 63] +
			(omitPadding ? "" : "==");
	} else if (rest === 2) {
		const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
		out +=
			characters[n >> 18] +
			characters[(n >> 12) & 63] +
			characters[(n >> 6) & 63];
		out += omitPadding ? "" : "=";
	}
	return out;
}
