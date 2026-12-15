import { isCanonicalArrayIndex } from "../internal/sparse.ts";
import { isPlainObject } from "../is/isPlainObject.ts";
import {
	assertArrayInRange,
	DANGEROUS_KEYS,
	type Path,
	parsePath,
	writeKey,
} from "./parsePath.ts";

export function isObjectOrFunction(x: unknown): x is object {
	return (typeof x === "object" && x !== null) || typeof x === "function";
}

function isOwnData(base: object, key: PropertyKey): boolean {
	const desc = Object.getOwnPropertyDescriptor(base, key);
	return desc !== undefined && "value" in desc;
}

/**
 * Returns `true` when `key` would lead from `base` to a prototype: when `key` is `__proto__`,
 * `constructor`, or `prototype` and is not an own data property of a non-function object.
 */
export function reachesPrototype(base: object, key: PropertyKey): boolean {
	return (
		DANGEROUS_KEYS.has(key) &&
		(typeof base === "function" || !isOwnData(base, key))
	);
}

function isUnsafeWrite(base: object, key: PropertyKey): boolean {
	if (!DANGEROUS_KEYS.has(key)) return false;
	return !(
		(Array.isArray(base) || isPlainObject(base)) &&
		isOwnData(base, key)
	);
}

function refuse(key: PropertyKey): TypeError {
	return new TypeError(`refusing to write through "${String(key)}"`);
}

/**
 * Returns the value at `path` in `obj`, or `defaultValue` when the path is missing or the value is
 * `undefined`. Each segment reads own or inherited properties as `obj[key]` does, and strings are
 * read in their boxed form, so `get('abc', 'length')` is 3. A `__proto__`, `constructor`, or
 * `prototype` segment that is not an own data property of a non-function object is treated as
 * missing, so a path cannot reach a prototype. An empty path names no property and is treated as
 * missing.
 * @param obj The object to read.
 * @param path A dotted or bracketed string, an array of keys, or a single number or symbol.
 * A number names one key, `String(path)`.
 * @param defaultValue Returned when nothing is found.
 * @returns The value found, or `defaultValue`.
 * @throws {TypeError} for a malformed path.
 * @example
 * ```ts
 * get({ a: [{ b: 1 }] }, "a[0].b"); // 1
 * get({ "a.b": 1 }, "['a.b']"); // 1
 * get({ "a.b": 1 }, ["a.b"]); // 1
 * get({}, "a.b", "none"); // "none"
 * ```
 */
export function get(
	obj: unknown,
	path: number | symbol,
	defaultValue?: unknown,
): unknown;
/** {@link get} with a string path or an array of keys. */
export function get(obj: unknown, path: Path, defaultValue?: unknown): unknown;
export function get(
	obj: unknown,
	path: Path | number | symbol,
	defaultValue?: unknown,
): unknown {
	const segments = parsePath(path);
	if (segments.length === 0) return defaultValue;
	let cur: unknown = obj;
	for (const key of segments) {
		if (cur === null || cur === undefined) return defaultValue;
		const base = Object(cur) as object;
		if (reachesPrototype(base, key)) return defaultValue;
		cur = (base as Record<PropertyKey, unknown>)[key];
	}
	return cur === undefined ? defaultValue : cur;
}

/**
 * Returns `true` when every segment of `path` is an own property along the way, as lodash's `has`
 * checks. A `__proto__`, `constructor`, or `prototype` segment that is not an own data property of
 * a non-function object does not count. The terminal value is not read. An empty path names no
 * property, so it is never present.
 * @param obj The object to test.
 * @param path A dotted or bracketed string, an array of keys, or a single number or symbol.
 * A number names one key, `String(path)`.
 * @returns Whether the path is present.
 * @throws {TypeError} for a malformed path.
 * @example
 * ```ts
 * has({ a: { b: undefined } }, "a.b"); // true
 * has({ a: [1] }, ["a", 0]); // true
 * has(Object.create({ a: 1 }), "a"); // false: inherited
 * ```
 */
export function has(obj: unknown, path: number | symbol): boolean;
/** {@link has} with a string path or an array of keys. */
export function has(obj: unknown, path: Path): boolean;
export function has(obj: unknown, path: Path | number | symbol): boolean {
	const segments = parsePath(path);
	if (segments.length === 0) return false;
	let cur: unknown = obj;
	for (let i = 0; i < segments.length; i++) {
		const key = segments[i];
		if (cur === null || cur === undefined) return false;
		const base = Object(cur) as object;
		if (reachesPrototype(base, key) || !Object.hasOwn(base, key)) return false;
		if (i < segments.length - 1)
			cur = (base as Record<PropertyKey, unknown>)[key];
	}
	return true;
}

function write(
	target: object,
	key: PropertyKey,
	value: unknown,
	terminal: boolean,
): void {
	if (terminal && (key === "constructor" || key === "prototype")) {
		const desc = Object.getOwnPropertyDescriptor(target, key);
		if (desc && (!("value" in desc) || !desc.writable)) throw refuse(key);
		if (desc === undefined) {
			writeKey(target, key, value);
			return;
		}
	} else if (isUnsafeWrite(target, key)) throw refuse(key);
	assertArrayInRange(target, key, value);
	(target as Record<PropertyKey, unknown>)[key] = value;
}

/**
 * Sets the value at `path` in `obj` and returns `obj`, as lodash's `set` does. A missing or
 * primitive step is replaced with a new array when the next segment is an index, and with a plain
 * object otherwise. The last segment is assigned so setters run, except a terminal `constructor` or
 * `prototype` is written as an own data property. An empty path names no property, so `obj` is
 * returned unchanged.
 * @param obj The object to modify. A `null`, `undefined`, or primitive `obj` is returned unchanged.
 * @param path A dotted or bracketed string, an array of keys, or a single number or symbol.
 * A number names one key, `String(path)`.
 * @param value The value to store.
 * @returns `obj`.
 * @throws {TypeError} when a `__proto__` or non-terminal `constructor` or `prototype` segment is
 * not an own data property of a plain object or array; when a terminal `constructor` or `prototype`
 * is an own accessor or non-writable property; or when a step is inherited.
 * @throws {RangeError} for an array index past the end, or a `length` that would grow an array,
 * so a short path cannot allocate a huge array.
 * @example
 * ```ts
 * set({}, "a.b", 1); // { a: { b: 1 } }
 * set({}, ["list", "0"], "x"); // { list: ["x"] }
 * ```
 */
export function set<T>(obj: T, path: number | symbol, value: unknown): T;
/** {@link set} with a string path or an array of keys. */
export function set<T>(obj: T, path: Path, value: unknown): T;
export function set<T>(
	obj: T,
	path: Path | number | symbol,
	value: unknown,
): T {
	const segments = parsePath(path);
	if (!isObjectOrFunction(obj) || segments.length === 0) return obj;
	const last = segments.length - 1;
	let cur: object = obj;
	let depth = 0;
	for (; depth < last; depth++) {
		const key = segments[depth];
		if (isUnsafeWrite(cur, key)) throw refuse(key);
		if (!Object.hasOwn(cur, key) && key in cur) {
			throw new TypeError(
				`refusing to write through inherited "${String(key)}"`,
			);
		}
		const next = (cur as Record<PropertyKey, unknown>)[key];
		if (!isObjectOrFunction(next)) break;
		cur = next;
	}
	let tail = value;
	for (let i = last; i > depth; i--) {
		const key = segments[i];
		const fresh =
			typeof key === "string" && isCanonicalArrayIndex(key) ? [] : {};
		write(fresh, key, tail, i === last);
		tail = fresh;
	}
	write(cur, segments[depth], tail, depth === last);
	return obj;
}

/**
 * Deletes the property at `path` in `obj`, as lodash's `unset` does.
 * String indices and `length` cannot be deleted, so `unset` returns `false` for them.
 * @param obj The object to modify.
 * @param path A dotted or bracketed string, an array of keys, or a single number or symbol.
 * A number names one key, `String(path)`.
 * @returns `true` when the property is removed (or was never there); `false` when it could not be
 * deleted, or when the path crosses an inherited step or a `__proto__`, `constructor`, or
 * `prototype` segment that is not an own data property of a plain object or array. An empty path
 * names no property, so nothing is deleted and the result is `true`.
 * @throws {TypeError} for a malformed path.
 * @example
 * ```ts
 * const obj = { a: { b: 1, c: 2 } };
 * unset(obj, "a.b"); // true
 * obj; // { a: { c: 2 } }
 * unset("abc", 0); // false
 * ```
 */
export function unset(obj: unknown, path: number | symbol): boolean;
/** {@link unset} with a string path or an array of keys. */
export function unset(obj: unknown, path: Path): boolean;
export function unset(obj: unknown, path: Path | number | symbol): boolean {
	const segments = parsePath(path);
	if (segments.length === 0) return true;
	let cur: unknown = obj;
	for (let i = 0; i < segments.length - 1; i++) {
		const key = segments[i];
		if (typeof cur === "string") {
			if (!Object.hasOwn(Object(cur), key)) return true;
		} else {
			if (!isObjectOrFunction(cur)) return true;
			if (isUnsafeWrite(cur, key)) return false;
			if (!Object.hasOwn(cur, key)) return !(key in cur);
		}
		cur = (cur as Record<PropertyKey, unknown>)[key];
	}
	const key = segments[segments.length - 1];
	if (typeof cur === "string") return !Object.hasOwn(Object(cur), key);
	if (!isObjectOrFunction(cur)) return true;
	if (isUnsafeWrite(cur, key)) return false;
	return Reflect.deleteProperty(cur, key);
}

/** An array whose prototype is `Array.prototype` (from this realm or another), not a subclass. */
export function isUnsubclassedArray(x: unknown): x is unknown[] {
	if (!Array.isArray(x)) return false;
	const proto: unknown = Object.getPrototypeOf(x);
	return (
		proto === Array.prototype ||
		(Array.isArray(proto) && isPlainObject(Object.getPrototypeOf(proto)))
	);
}
