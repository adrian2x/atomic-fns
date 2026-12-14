/**
 * The built-in kinds a deep walk handles, including values from other realms.
 */

import {
	isArrayBuffer,
	isMap,
	isSet,
	isSharedArrayBuffer,
	typedArrayName,
	viewBytes,
} from "./intrinsics.ts";
import { isError } from "../is/isError.ts";
import { isPlainObject } from "../is/isPlainObject.ts";

export { isMap, isSet } from "./intrinsics.ts";

/** An `arguments` object, from any realm. */
export function isArguments(x: unknown): x is IArguments {
	return Object.prototype.toString.call(x) === "[object Arguments]";
}

const UNBOXERS = new Map<string, (box: object) => unknown>([
	[
		"[object Number]",
		(box) => Reflect.apply(Number.prototype.valueOf, box, []),
	],
	[
		"[object String]",
		(box) => Reflect.apply(String.prototype.valueOf, box, []),
	],
	[
		"[object Boolean]",
		(box) => Reflect.apply(Boolean.prototype.valueOf, box, []),
	],
	[
		"[object BigInt]",
		(box) => Reflect.apply(BigInt.prototype.valueOf, box, []),
	],
	[
		"[object Symbol]",
		(box) => Reflect.apply(Symbol.prototype.valueOf, box, []),
	],
]);

/**
 * The primitive inside a wrapper object such as `new Number(1)`, leaving ordinary non-wrappers
 * unchanged.
 */
export function unbox(x: unknown): unknown {
	if (typeof x !== "object" || x === null) return x;
	return UNBOXERS.get(Object.prototype.toString.call(x))?.(x) ?? x;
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

function untaggedObjectTag(value: object): string | undefined {
	try {
		if (Symbol.toStringTag in value) return undefined;
	} catch {
		return undefined;
	}
	return Object.prototype.toString.call(value);
}

export function kindOf(value: object): Kind {
	if (Array.isArray(value)) return "array";
	if (ArrayBuffer.isView(value)) return "view";
	// Slot checks come before reading a custom tag, but ordinary records and Dates skip them.
	const untaggedTag = untaggedObjectTag(value);
	if (untaggedTag === "[object Date]") return "date";
	if (
		untaggedTag === "[object Object]" &&
		Object.getPrototypeOf(value) !== null &&
		isPlainObject(value)
	)
		return "plain";
	if (isMap(value)) return "map";
	if (isSet(value)) return "set";
	if (isArrayBuffer(value) || isSharedArrayBuffer(value)) return "buffer";
	const tag = untaggedTag ?? Object.prototype.toString.call(value);
	if (tag === "[object Object]" && isPlainObject(value)) return "plain";
	switch (tag) {
		case "[object Date]":
			return "date";
		case "[object RegExp]":
			return "regexp";
	}
	if (UNBOXERS.has(tag)) return "boxed";
	return "other";
}

/** {@link Kind}, plus the two `other` kinds that `isEqual` and `hash` also read by content. */
export type ContentKind = Kind | "error" | "arguments";

/**
 * The {@link ContentKind} of `value`: the kind by which `isEqual` compares and `hash` hashes it.
 */
export function contentKindOf(value: object): ContentKind {
	const kind = kindOf(value);
	if (kind !== "other") return kind;
	if (isError(value)) return "error";
	return isArguments(value) ? "arguments" : "other";
}

/** The bytes of a buffer or view; a detached or out-of-bounds buffer or view has none. */
export function bytesOf(
	value: ArrayBuffer | SharedArrayBuffer | ArrayBufferView,
): Uint8Array {
	try {
		return ArrayBuffer.isView(value) ? viewBytes(value) : new Uint8Array(value);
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
