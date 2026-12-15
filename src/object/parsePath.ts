/**
 * The path grammar behind `get`, `set`, `has`, `unset`, `pick` and `omit`.
 */

import {
	assertNotHugeSparse,
	isCanonicalArrayIndex,
} from "../internal/sparse.ts";
import { truncateForError } from "../internal/truncate.ts";

/**
 * A dot-notation string with `[0]` and `['key']` segments, or an array of keys.
 * @example
 * ```ts
 * const path: Path = ["items", 0, "name"];
 * ```
 */
export type Path = string | readonly PropertyKey[];

const MAX_PATH_LENGTH = 2 ** 20;

/** Segments that lead to a prototype unless they are own data properties. */
export const DANGEROUS_KEYS: ReadonlySet<PropertyKey> = new Set([
	"__proto__",
	"constructor",
	"prototype",
]);

/**
 * Writes `value` under `key`. Uses plain assignment for an ordinary string key so a setter on
 * `target` runs, and writes an own data property for a symbol or one of {@link DANGEROUS_KEYS} so
 * `__proto__` stays a key and no write reaches a prototype.
 */
export function writeKey(
	target: object,
	key: PropertyKey,
	value: unknown,
): void {
	if (typeof key === "string" && !DANGEROUS_KEYS.has(key)) {
		(target as Record<string, unknown>)[key] = value;
	} else {
		const own = Object.getOwnPropertyDescriptor(target, key);
		if (own && "value" in own) {
			if (!own.writable)
				throw new TypeError("cannot write a read-only property");
			Object.defineProperty(target, key, { value });
			return;
		}
		Object.defineProperty(target, key, {
			value,
			enumerable: true,
			writable: true,
			configurable: true,
		});
	}
}

export function assertPathLength(path: string): void {
	if (path.length > MAX_PATH_LENGTH)
		throw new RangeError(
			`path longer than ${String(MAX_PATH_LENGTH)} characters`,
		);
}

function growsArray(
	target: unknown[],
	key: PropertyKey,
	value: unknown,
): boolean {
	if (key === "length")
		return Object(value) === value || Number(value) > target.length;
	return (
		typeof key === "string" &&
		isCanonicalArrayIndex(key) &&
		Number(key) > target.length
	);
}

/** Throws when writing an index or `length` would grow the array `target` past its end. */
export function assertArrayInRange(
	target: object,
	key: PropertyKey,
	value: unknown,
): void {
	if (!Array.isArray(target) || !growsArray(target, key, value)) return;
	throw new RangeError(
		key === "length"
			? "array length can only shrink, to a primitive number"
			: `array index ${String(key)} is past the end`,
	);
}

function malformed(path: string): TypeError {
	return new TypeError(`malformed path ${truncateForError(path)}`);
}

/**
 * Reads the bracket segment at `path[i]` (`[0]`, `['key']`, or `["key"]`), returning it and the
 * end.
 */
function readBracket(path: string, i: number): [segment: string, end: number] {
	const quote = path[i + 1];
	if (quote === "'" || quote === '"') {
		let key = "";
		let j = i + 2;
		while (j < path.length && path[j] !== quote) {
			if (path[j] === "\\" && j + 1 < path.length) j++;
			key += path[j++];
		}
		if (path[j] !== quote || path[j + 1] !== "]") throw malformed(path);
		return [key, j + 2];
	}
	const close = path.indexOf("]", i);
	const index = close < 0 ? "" : path.slice(i + 1, close);
	if (!/^(0|[1-9]\d*)$/.test(index)) throw malformed(path);
	return [index, close + 1];
}

/** Splits a string path: `a.b[0]['c.d']` becomes `a`, `b`, `0`, `c.d`. */
function splitString(path: string): string[] {
	const out: string[] = [];
	let i = 0;
	let needName = path[0] !== "[";
	for (;;) {
		if (needName) {
			let end = i;
			while (end < path.length && path[end] !== "." && path[end] !== "[") {
				if (path[end] === "]") throw malformed(path);
				end++;
			}
			out.push(path.slice(i, end));
			i = end;
		}
		while (path[i] === "[") {
			const [segment, end] = readBracket(path, i);
			out.push(segment);
			i = end;
		}
		if (i >= path.length) return out;
		if (path[i] !== ".") throw malformed(path);
		i++;
		needName = path[i] !== "[";
	}
}

/**
 * Returns the segments of `path`. A string splits on `.`, `[0]` index segments, and `['key']` or
 * `["key"]` segments (with `\\` escaping a quote). An array is taken as its keys, with number
 * segments converted to strings. A single number or symbol is one segment.
 * @throws {TypeError} for a malformed string path or a segment that is not a string, number, or
 * symbol.
 * @throws {RangeError} for a string path over 2^20 characters or a huge sparse array.
 */
export function parsePath(path: Path | number | symbol): PropertyKey[] {
	if (typeof path === "string") {
		assertPathLength(path);
		return path.includes("[") || path.includes("]")
			? splitString(path)
			: path.split(".");
	}
	if (!Array.isArray(path)) {
		if (typeof path === "number") return [String(path)];
		if (typeof path === "symbol") return [path];
		throw new TypeError(
			`a path is a string, number, symbol, or an array of keys, got ${typeof path}`,
		);
	}
	assertNotHugeSparse(path);
	return Array.from(path as readonly unknown[], (segment) => {
		if (typeof segment === "string" || typeof segment === "symbol")
			return segment;
		if (typeof segment === "number") return String(segment);
		throw new TypeError("path segments must be strings, numbers or symbols");
	});
}
