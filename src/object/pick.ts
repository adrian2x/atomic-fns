import { isPlainObject } from "../is/isPlainObject.ts";
import { enumerableKeys, isEnumerable } from "../internal/keys.ts";
import {
	assertNotHugeSparse,
	growArray,
	isCanonicalArrayIndex,
	walkArrayIndices,
} from "../internal/sparse.ts";
import { enterDepth, exitDepth, guardDepth } from "../internal/walk.ts";
import { type Path, parsePath, writeKey } from "./parsePath.ts";
import {
	isObjectOrFunction,
	isUnsubclassedArray,
	reachesPrototype,
} from "./path.ts";

/**
 * A single path, or a list where each entry is a path or a single key.
 * @example
 * ```ts
 * const paths: Paths = ["id", ["items", 0]];
 * ```
 */
export type Paths = string | readonly (Path | PropertyKey)[];

/**
 * Keys for the precise {@link pick}/{@link omit} overloads, excluding arrays, index
 * signatures, and string keys containing path syntax (`.`, `[` or `]`).
 * @example
 * ```ts
 * const key: PlainKey<{ id: number; "item.name": string }> = "id";
 * ```
 */
export type PlainKey<T> = T extends readonly unknown[]
	? never
	: string extends keyof T
		? never
		: number extends keyof T
			? never
			: symbol extends keyof T
				? never
				: Exclude<keyof T, `${string}${"." | "[" | "]"}${string}`>;

/**
 * The result of {@link pickBy} and {@link omitBy}: a plain object, so an array's elements appear
 * under their index keys.
 * @example
 * ```ts
 * const result: PickedBy<number[]> = { "0": 42 };
 * ```
 */
export type PickedBy<T> = T extends readonly unknown[]
	? Record<string, T[number]>
	: Partial<T>;

function toPathList(paths: Paths): PropertyKey[][] {
	if (typeof paths === "string") return [parsePath(paths)];
	if (!Array.isArray(paths))
		throw new TypeError(
			`expected a path or a list of paths, got ${typeof paths}`,
		);
	assertNotHugeSparse(paths as unknown[]);
	return Array.from(paths as readonly unknown[], (path) =>
		typeof path === "string" || Array.isArray(path)
			? parsePath(path as Path)
			: parsePath([path as PropertyKey]),
	);
}

interface Trie {
	kids?: Map<PropertyKey, Trie>;
	/** A path ends here. */
	leaf?: boolean;
	/** A successful path selects an index from this source array. */
	array?: boolean;
	/** The output node built by `pick` for this trie node. */
	out?: object;
}

function nodeAt(root: Trie, parts: readonly PropertyKey[]): Trie {
	let node = root;
	for (const part of parts) {
		node.kids ??= new Map();
		let next = node.kids.get(part);
		if (next === undefined) {
			next = {};
			node.kids.set(part, next);
		}
		node = next;
	}
	return node;
}

/**
 * Returns a new object containing the values at `paths` in `obj`. Each path is read as {@link has}
 * does: own properties only, never through a prototype-reaching segment, with missing paths
 * omitted. Intermediate containers are newly created (as arrays when at least one selected child
 * is an index of the source array), while values at the end of each path come directly from the source
 * and are not copied. Tuples of individual plain keys produce precise result types; union keys and
 * index signatures produce partial results.
 * @param obj The object to read.
 * @param paths A path, or a list of paths or keys.
 * @returns A new object.
 * @throws {TypeError} for a malformed path.
 * @example
 * ```ts
 * pick({ a: 1, b: 2, c: 3 }, ["a", "c"]); // { a: 1, c: 3 }
 * pick({ a: { b: 1, c: 2 } }, "a.b"); // { a: { b: 1 } }
 * pick({ list: [{ id: 1, x: 2 }] }, ["list[0].id"]); // { list: [{ id: 1 }] }
 * ```
 */
export function pick<T extends object, const P extends readonly PlainKey<T>[]>(
	obj: T &
		(T extends readonly unknown[]
			? never
			: string extends keyof T
				? never
				: number extends keyof T
					? never
					: symbol extends keyof T
						? never
						: unknown),
	paths: P,
): number extends P["length"]
	? Partial<Pick<T, P[number]>>
	: true extends {
				[I in keyof P]: P[I][] extends { [K in P[I]]: K[] }[P[I]]
					? false
					: true;
			}[number]
		? Partial<T>
		: Pick<T, P[number]>;
/** {@link pick} with paths or keys that cannot determine an exact set of properties. */
export function pick<T>(obj: T, paths: Paths): Partial<T>;
export function pick<T>(obj: T, paths: Paths): Partial<T> {
	const list = toPathList(paths);
	const root: Trie = { out: {} };
	const selected: { parts: PropertyKey[]; nodes: Trie[]; value: unknown }[] =
		[];
	pathLoop: for (const parts of list) {
		if (parts.length === 0) continue;
		let src: unknown = obj;
		let node = root;
		const nodes: Trie[] = [];
		const arrays: Trie[] = [];
		for (const key of parts) {
			if (
				Array.isArray(src) &&
				typeof key === "string" &&
				isCanonicalArrayIndex(key)
			)
				arrays.push(node);
			node = nodeAt(node, [key]);
			nodes.push(node);
			const pickedByShorterPath = node.leaf;
			if (pickedByShorterPath) continue pathLoop;
			if (src === null || src === undefined) continue pathLoop;
			const base = Object(src) as object;
			if (reachesPrototype(base, key) || !Object.hasOwn(base, key))
				continue pathLoop;
			src = (base as Record<PropertyKey, unknown>)[key];
		}
		node.leaf = true;
		for (const array of arrays) array.array = true;
		selected.push({ parts, nodes, value: src });
	}
	for (const { parts, nodes, value } of selected) {
		let parent = root;
		for (let i = 0; i < parts.length - 1; i++) {
			const child = nodes[i];
			if (child.out === undefined) {
				child.out = child.array ? [] : {};
				writeKey(parent.out as object, parts[i], child.out);
			}
			parent = child;
		}
		const key = parts[parts.length - 1];
		const out = parent.out as object;
		if (
			Array.isArray(out) &&
			key === "length" &&
			typeof value === "number" &&
			value > out.length
		)
			growArray(out, value, parent.kids?.size ?? 0);
		else writeKey(out, key, value);
	}
	return root.out as Partial<T>;
}

/** An own `toJSON` function or accessor, which a copy would lose or keep bound to the source. */
function hasOwnToJSON(x: object): boolean {
	const desc = Object.getOwnPropertyDescriptor(x, "toJSON");
	if (desc === undefined) return false;
	return (
		desc.get !== undefined ||
		desc.set !== undefined ||
		typeof desc.value === "function"
	);
}

function isOmitContainer(x: unknown): x is object {
	return (isUnsubclassedArray(x) || isPlainObject(x)) && !hasOwnToJSON(x);
}

/**
 * Longest array copied with the native `slice`. Above it, a sparse array could make `slice`
 * probe every index, so longer arrays use the hole-skipping walk.
 */
const SLICE_COPY_MAX_LENGTH = 1024;

function canSliceCopy(value: unknown[]): boolean {
	return (
		value.length <= SLICE_COPY_MAX_LENGTH &&
		Object.getPrototypeOf(value) === Array.prototype &&
		!Object.hasOwn(value, "constructor")
	);
}

function omitArraySlice(value: unknown[], trie: Trie): unknown[] {
	const array: unknown[] = Array.prototype.slice.call(value);
	if (trie.kids === undefined) return array;
	for (const [key, child] of trie.kids) {
		if (typeof key !== "string" || !isCanonicalArrayIndex(key)) continue;
		const index = Number(key);
		if (!Object.hasOwn(array, index)) continue;
		if (child.leaf) delete array[index];
		else if (child.kids) array[index] = omitStep(array[index], child);
	}
	return array;
}

function omitArrayWalk(value: unknown[], trie: Trie): unknown[] {
	const array: unknown[] = [];
	const length = value.length;
	walkArrayIndices(value, (event) => {
		if (event.kind !== "index") return;
		const child = trie.kids?.get(String(event.index));
		if (child?.leaf) return;
		const element = value[event.index];
		array[event.index] = child?.kids ? omitStep(element, child) : element;
	});
	if (array.length < length)
		growArray(array, length, Object.keys(array).length);
	return array;
}

function omitIn(value: object, trie: Trie): object {
	enterDepth();
	try {
		let out: object;
		let keys: (string | symbol)[];
		if (Array.isArray(value)) {
			out = canSliceCopy(value)
				? omitArraySlice(value, trie)
				: omitArrayWalk(value, trie);
			keys = Object.getOwnPropertySymbols(value).filter((key) =>
				isEnumerable(value, key),
			);
		} else {
			out = Object.getPrototypeOf(value) === null ? Object.create(null) : {};
			keys = enumerableKeys(value);
		}
		const record = value as Record<PropertyKey, unknown>;
		for (const key of keys) {
			const child = trie.kids?.get(key);
			if (child?.leaf) continue;
			writeKey(
				out,
				key,
				child?.kids ? omitStep(record[key], child) : record[key],
			);
		}
		return out;
	} finally {
		exitDepth();
	}
}

function omitStep(value: unknown, trie: Trie): unknown {
	if (!isObjectOrFunction(value)) return value;
	if (!isOmitContainer(value))
		throw new TypeError("omit cannot copy a non-plain object");
	return omitIn(value, trie);
}

/**
 * Returns a copy of `obj` without the values at `paths`. For an object, copies own enumerable
 * string and symbol keys; for an array, copies its elements and own enumerable symbol keys. Plain
 * objects and arrays along each path are also copied so `obj` is never modified; every other value
 * is kept by reference. A null-prototype object is copied as a null-prototype object. Tuples of
 * individual plain keys produce precise result types; union keys and index signatures produce
 * partial results.
 * @param obj A plain object or array.
 * @param paths A path, or a list of paths or keys.
 * @returns A new plain object or array.
 * @throws {TypeError} when `obj` or any value a path traverses is not a plain object or array, or
 * has an own `toJSON` function or accessor. Copying a class instance into a plain object would lose
 * its prototype, and a copy would lose or misbind any `toJSON` that hides fields.
 * @throws {RangeError} for a path more than 1000 levels deep.
 * @example
 * ```ts
 * omit({ a: 1, b: 2, c: 3 }, ["a", "c"]); // { b: 2 }
 * omit({ user: { name: "a", password: "p" } }, "user.password"); // { user: { name: "a" } }
 * ```
 */
export function omit<T extends object, const P extends readonly PlainKey<T>[]>(
	obj: T &
		(T extends readonly unknown[]
			? never
			: string extends keyof T
				? never
				: number extends keyof T
					? never
					: symbol extends keyof T
						? never
						: unknown),
	paths: P,
): number extends P["length"]
	? Partial<Omit<T, P[number]>>
	: true extends {
				[I in keyof P]: P[I][] extends { [K in P[I]]: K[] }[P[I]]
					? false
					: true;
			}[number]
		? Partial<T>
		: Omit<T, P[number]>;
/** {@link omit} with paths or keys that cannot determine an exact set of properties. */
export function omit<T extends object>(
	obj: T | null | undefined,
	paths: Paths,
): Partial<T>;
export function omit<T extends object>(
	obj: T | null | undefined,
	paths: Paths,
): Partial<T> {
	const list = toPathList(paths);
	if (obj === null || obj === undefined) return {} as Partial<T>;
	if (!isOmitContainer(obj))
		throw new TypeError("omit takes a plain object or array");
	const trie: Trie = {};
	for (const parts of list)
		if (parts.length > 0) nodeAt(trie, parts).leaf = true;
	return guardDepth(() => omitIn(obj, trie)) as Partial<T>;
}

/**
 * Returns a new plain object containing the own enumerable string keys of `obj` for which
 * `predicate` returns a truthy value.
 * @param obj The object to read.
 * @param predicate Called with `(value, key, obj)`.
 * @returns A new object.
 * @example
 * ```ts
 * pickBy({ a: 1, b: "2", c: 3 }, (value) => typeof value === "number"); // { a: 1, c: 3 }
 * ```
 */
export function pickBy<T extends object>(
	obj: T | null | undefined,
	predicate: (value: T[keyof T], key: keyof T & string, obj: T) => unknown,
): PickedBy<T>;
/** {@link pickBy} with an element-typed callback when additional string properties fit the element type. */
export function pickBy<T extends readonly unknown[]>(
	obj:
		| (T &
				([
					T extends readonly unknown[]
						? T[Exclude<
								keyof T & string,
								keyof (T extends unknown[] ? unknown[] : readonly unknown[])
							>]
						: never,
				] extends [T[number]]
					? unknown
					: never))
		| null
		| undefined,
	predicate: (value: T[number], key: string, obj: T) => unknown,
): PickedBy<T>;
/** {@link pickBy} also accepts callbacks typed with the original string keys. */
export function pickBy<
	T extends object,
	Predicate extends (
		value: T[keyof T],
		key: keyof T & string,
		obj: T,
	) => unknown = (value: T[keyof T], key: keyof T & string, obj: T) => unknown,
>(obj: T | null | undefined, predicate: Predicate): PickedBy<T>;
export function pickBy<T extends object>(
	obj: T | null | undefined,
	predicate: (value: T[keyof T], key: keyof T & string, obj: T) => unknown,
): PickedBy<T> {
	return selectBy(obj, predicate, true);
}

/**
 * Returns a new plain object containing the own enumerable string keys of `obj` for which
 * `predicate` returns a falsy value (the complement of {@link pickBy}).
 * @param obj The object to read.
 * @param predicate Called with `(value, key, obj)`.
 * @returns A new object.
 * @example
 * ```ts
 * omitBy({ a: 1, b: undefined }, (value) => value === undefined); // { a: 1 }
 * ```
 */
export function omitBy<T extends object>(
	obj: T | null | undefined,
	predicate: (value: T[keyof T], key: keyof T & string, obj: T) => unknown,
): PickedBy<T>;
/** {@link omitBy} with an element-typed callback when additional string properties fit the element type. */
export function omitBy<T extends readonly unknown[]>(
	obj:
		| (T &
				([
					T extends readonly unknown[]
						? T[Exclude<
								keyof T & string,
								keyof (T extends unknown[] ? unknown[] : readonly unknown[])
							>]
						: never,
				] extends [T[number]]
					? unknown
					: never))
		| null
		| undefined,
	predicate: (value: T[number], key: string, obj: T) => unknown,
): PickedBy<T>;
/** {@link omitBy} also accepts callbacks typed with the original string keys. */
export function omitBy<
	T extends object,
	Predicate extends (
		value: T[keyof T],
		key: keyof T & string,
		obj: T,
	) => unknown = (value: T[keyof T], key: keyof T & string, obj: T) => unknown,
>(obj: T | null | undefined, predicate: Predicate): PickedBy<T>;
export function omitBy<T extends object>(
	obj: T | null | undefined,
	predicate: (value: T[keyof T], key: keyof T & string, obj: T) => unknown,
): PickedBy<T> {
	return selectBy(obj, predicate, false);
}

function selectBy<T extends object>(
	obj: T | null | undefined,
	predicate: (value: T[keyof T], key: keyof T & string, obj: T) => unknown,
	keepTruthy: boolean,
): PickedBy<T> {
	const out = {} as PickedBy<T>;
	if (obj === null || obj === undefined) return out;
	const record = obj as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		const value = record[key];
		if (
			Boolean(predicate(value as T[keyof T], key as keyof T & string, obj)) ===
			keepTruthy
		)
			writeKey(out, key, value);
	}
	return out;
}
