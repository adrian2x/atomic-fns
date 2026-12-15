import assert from "node:assert/strict";
import { Buffer } from "node:buffer";

const POOL_SIZE = 32;

// Length counts UTF-16 code units for strings and visible bytes for buffers and views.
const inputs = [
	["utf8", 8],
	["utf8", 128],
	["ascii", 128],
	["array-buffer", 128],
	["data-view", 128],
	["uint16array", 128],
	["shared-offset-bytes", 128],
];

export const cases = ["toHex", "toBase64"].flatMap((api) =>
	inputs.map(([kind, length]) => {
		const shape = `${kind}-${length === 8 ? "small" : "medium"}`;
		return { api, id: `byte-inputs/${api}/${shape}`, kind, length, shape };
	}),
);

function wordAt(seed, index) {
	let word = seed + Math.imul(index, 0x9e3779b9);
	word = Math.imul(word ^ (word >>> 16), 0x7feb352d);
	word = Math.imul(word ^ (word >>> 15), 0x846ca68b);
	return (word ^ (word >>> 16)) >>> 0;
}

function makeInput({ kind, length }, word) {
	if (kind === "utf8" || kind === "ascii") {
		const prefix = kind === "utf8" ? "café界" : "hello";
		const chunk = prefix + (word & 0xfff).toString(16).padStart(3, "0");
		return chunk.repeat(length / chunk.length);
	}

	const offset = kind === "array-buffer" ? 0 : 6;
	const size = length + 2 * offset;
	const buffer =
		kind === "shared-offset-bytes"
			? new SharedArrayBuffer(size)
			: new ArrayBuffer(size);
	const bytes = new Uint8Array(buffer);
	for (let i = 0; i < size; i++) bytes[i] = wordAt(word, i) >>> 24;
	switch (kind) {
		case "array-buffer":
			return buffer;
		case "data-view":
			return new DataView(buffer, offset, length);
		case "uint16array":
			return new Uint16Array(
				buffer,
				offset,
				length / Uint16Array.BYTES_PER_ELEMENT,
			);
		case "shared-offset-bytes":
			return bytes.subarray(offset, offset + length);
		default:
			throw new RangeError(`Unknown byte input ${kind}`);
	}
}

export function makeCase(entry, apiObject) {
	const operation = apiObject[entry.api];
	if (typeof operation !== "function")
		throw new TypeError(`Missing benchmark API ${entry.api}`);
	const encoding = entry.api === "toHex" ? "hex" : "base64";
	return {
		prepare({ seed, offset, count }) {
			const pool = new Array(POOL_SIZE);
			return Array.from({ length: count }, (_, i) => {
				const slot = (offset + i) % POOL_SIZE;
				if (!(slot in pool)) pool[slot] = makeInput(entry, wordAt(seed, slot));
				return pool[slot];
			});
		},
		run: operation,
		validate(seed) {
			for (const input of this.prepare({ seed, offset: 13, count: 8 })) {
				if (typeof input === "string") {
					const expected = Buffer.from(input, "utf8").toString(encoding);
					assert.equal(this.run(input), expected);
					continue;
				}
				const storage = new Uint8Array(input.buffer ?? input);
				const original = storage.slice();
				const start = input.byteOffset ?? 0;
				const expected = Buffer.from(
					original.buffer,
					start,
					input.byteLength,
				).toString(encoding);
				assert.equal(this.run(input), expected);
				assert.deepEqual(storage, original);
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find((candidate) => candidate.id === caseId);
	if (!entry)
		throw new RangeError(`Unknown byte input benchmark case ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
