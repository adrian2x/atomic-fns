/**
 * The built-in kinds a deep walk handles, including values from other realms.
 */

import { nativeTag, typedArrayName, viewBytes } from "./intrinsics.ts";
import { isObjectPrototype } from "./objectPrototype.ts";
import { isError } from "../is/isError.ts";
import { isPlainObject } from "../is/isPlainObject.ts";

export { unbox } from "./intrinsics.ts";

/**
 * Identify arguments by their object tag, including across realms.
 * A custom Symbol.toStringTag of "Arguments" can spoof this classification.
 */
export function isArguments(x: unknown): x is IArguments {
	return (
		typeof x === "object" &&
		x !== null &&
		Object.prototype.toString.call(x) === "[object Arguments]"
	);
}

/**
 * The kinds that a deep walk copies, compares or hashes by content. `other` covers class instances,
 * functions, errors, `arguments`, promises, weak collections and every other object, which walks
 * keep by reference. `isEqual` and `hash` also read errors and `arguments` by content; see
 * {@link isError} and {@link isArguments}.
 */
export type Kind =
	| "plain"
	| "array"
	| "map"
	| "set"
	| "date"
	| "regexp"
	| "view"
	| "buffer"
	| "boxed"
	| "other";

export function kindOf(value: object): Kind {
	const kind = contentKindOf(value);
	return kind === "error" || kind === "arguments" ? "other" : kind;
}

/** {@link Kind}, plus the two `other` kinds that `isEqual` and `hash` also read by content. */
export type ContentKind = Kind | "error" | "arguments";

/**
 * The {@link ContentKind} of `value`: the kind by which `isEqual` compares and `hash` hashes it.
 */
export function contentKindOf(
	value: object,
	tag = nativeTag(value),
): ContentKind {
	switch (tag) {
		case "[object Array]":
			return "array";
		case "[object View]":
			return "view";
		case "[object Object]": {
			const proto = Object.getPrototypeOf(value) as object | null;
			return proto === null || isObjectPrototype(proto) ? "plain" : "other";
		}
		case "[object Map]":
			return "map";
		case "[object Set]":
			return "set";
		case "[object Date]":
			return "date";
		case "[object RegExp]":
			return "regexp";
		case "[object ArrayBuffer]":
		case "[object SharedArrayBuffer]":
			return "buffer";
		case "[object Number]":
		case "[object String]":
		case "[object Boolean]":
		case "[object BigInt]":
		case "[object Symbol]":
			return "boxed";
		case "[object Arguments]":
			return "arguments";
	}
	if (isError(value)) return "error";
	if (isPlainObject(value)) return "plain";
	return isArguments(value) ? "arguments" : "other";
}

/** Reads storage bytes, throwing if the backing is detached or the view bounds are inaccessible. */
export function readBytes(
	value: ArrayBuffer | SharedArrayBuffer | ArrayBufferView,
): Uint8Array {
	return ArrayBuffer.isView(value) ? viewBytes(value) : new Uint8Array(value);
}

/** Storage bytes for hashing, treating unreadable storage as empty. */
export function bytesOf(
	value: ArrayBuffer | SharedArrayBuffer | ArrayBufferView,
): Uint8Array {
	try {
		return readBytes(value);
	} catch {
		return new Uint8Array(0);
	}
}

export { typedArrayName } from "./intrinsics.ts";

const FLOAT_ARRAY_NAMES: ReadonlySet<unknown> = new Set([
	"Float16Array",
	"Float32Array",
	"Float64Array",
]);

/** Whether `view` holds floats, which compare by element (`0` equals `-0`) and not by byte. */
export function isFloatView(
	view: ArrayBufferView,
): view is Float16Array | Float32Array | Float64Array {
	return FLOAT_ARRAY_NAMES.has(typedArrayName(view));
}

export { typedArrayLength } from "./intrinsics.ts";

function classNameOf(prototype: object): string | undefined {
	const name = (prototype as { constructor?: { name?: unknown } }).constructor
		?.name;
	return typeof name === "string" ? name : undefined;
}

function areTwins(x: object, y: object): boolean {
	const name = classNameOf(x);
	return x !== y && name !== undefined && name === classNameOf(y);
}

/**
 * Whether `a` and `b` share the same prototype chain, or matching chains from two realms (each
 * prototype having the same name as its counterpart). Null-prototype objects count as
 * `Object.prototype`.
 */
export function sameClass(a: object, b: object): boolean {
	let x: object | null =
		(Object.getPrototypeOf(a) as object | null) ?? Object.prototype;
	let y: object | null =
		(Object.getPrototypeOf(b) as object | null) ?? Object.prototype;
	if (x === y) return true;
	while (x !== null && y !== null && areTwins(x, y)) {
		x = Object.getPrototypeOf(x) as object | null;
		y = Object.getPrototypeOf(y) as object | null;
	}
	return x === null && y === null;
}
