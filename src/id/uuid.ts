import { nativeToHex } from "../internal/bytes.ts";
import { randomBytes } from "../internal/crypto.ts";

function format(bytes: Uint8Array): string {
	const hex = nativeToHex.call(bytes);
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * A random (version 4) UUID, from `crypto.randomUUID` where the runtime provides it (secure
 * contexts) and from `crypto.getRandomValues` elsewhere. Throws `TypeError` if neither exists.
 * @returns A lowercase UUID string.
 * @example
 * ```ts
 * uuid(); // "0b5e1f9c-8a5d-4f8e-9b8a-2a8f6a1c3d4e"
 * ```
 */
export function uuid(): string {
	const crypto = globalThis.crypto;
	if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
	const bytes = randomBytes(16);
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	return format(bytes);
}

/** The counter starts from 11 random bits, leaving the 12-bit field headroom to count up (RFC 9562 section 6.2). */
const SEQUENCE_SEED_MASK = 0x7ff;
const MAX_SEQUENCE = 0xfff;
const MAX_TIMESTAMP = 2 ** 48 - 1;

let lastTime = -1;
let sequence = 0;

/**
 * A time-ordered (version 7) UUID, per RFC 9562: 48 bits of Unix milliseconds, a 12-bit sequence
 * and 62 random bits, so ids sort by creation time both as strings and as bytes. Ids generated
 * within the same millisecond, or while the clock steps back, increment the sequence from a random
 * starting value, preserving creation order within one module instance. They retain the last
 * timestamp and borrow the next millisecond when the sequence runs out (RFC 9562 section 6.2), so
 * the timestamp can run ahead of the clock.
 * @returns A lowercase UUID string.
 * @throws {TypeError} without Web Crypto.
 * @throws {RangeError} when the effective timestamp is outside the unsigned 48-bit range
 *   (0 through 2^48 - 1 milliseconds after the Unix epoch).
 * @example
 * ```ts
 * const [a, b] = [uuidv7(), uuidv7()];
 * a < b; // true
 * ```
 */
export function uuidv7(): string {
	const bytes = randomBytes(16);
	let time = Date.now();
	let nextSequence: number;
	if (time > lastTime) {
		nextSequence = ((bytes[6] << 8) | bytes[7]) & SEQUENCE_SEED_MASK;
	} else {
		time = lastTime;
		nextSequence = sequence + 1;
		if (nextSequence > MAX_SEQUENCE) {
			time++;
			nextSequence = 0;
		}
	}
	if (time < 0 || time > MAX_TIMESTAMP)
		throw new RangeError(
			"UUIDv7 timestamp is outside the unsigned 48-bit range",
		);
	lastTime = time;
	sequence = nextSequence;
	for (let i = 5; i >= 0; i--) {
		bytes[i] = time % 256;
		time = Math.floor(time / 256);
	}
	bytes[6] = 0x70 | (sequence >> 8);
	bytes[7] = sequence & 0xff;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	return format(bytes);
}
