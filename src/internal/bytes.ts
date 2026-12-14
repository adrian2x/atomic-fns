/**
 * Byte helpers shared by ids.
 */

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
