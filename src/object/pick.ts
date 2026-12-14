import { isPlainObject } from "../is/isPlainObject.ts";
import { enumerableKeys, isEnumerable } from "../internal/keys.ts";
import {
	ArrayIndexCursor,
	growArray,
	isCanonicalArrayIndex,
} from "../internal/sparse.ts";
import { enterDepth, exitDepth, guardDepth } from "../internal/walk.ts";
import {
	type Path,
	parsePath,
	pathArrayLength,
	writeKey,
} from "./parsePath.ts";
import {
	isObjectOrFunction,
	isUnsubclassedArray,
	reachesPrototype,
} from "./path.ts";

/**
 * A single string path, a literal number or symbol key, or a list of {@link Path} values.
 * The list and any arrays within it are read by index up to their initial lengths,
 * ignoring their iterators.
 * @example
 * ```ts
 * const paths: Paths = ["id", ["items", 0]];
 * ```
 */
export type Paths = PropertyKey | readonly Path[];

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
	if (!Array.isArray(paths)) return [parsePath(paths)];
	const length = pathArrayLength(paths);
	const list: PropertyKey[][] = [];
	for (let i = 0; i < length; i++) list.push(parsePath(paths[i]));
	return list;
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
	for (let i = 0; i < parts.length; i++) {
		const part = parts[i];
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
 * @param paths A {@link Paths} value. All paths are validated before reading `obj`.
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
	pathLoop: for (let i = 0; i < list.length; i++) {
		const parts = list[i];
		if (parts.length === 0) continue;
		let src: unknown = obj;
		let node = root;
		const nodes: Trie[] = [];
		const arrays: Trie[] = [];
		for (let j = 0; j < parts.length; j++) {
			const key = parts[j];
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
		for (let j = 0; j < arrays.length; j++) arrays[j].array = true;
		selected.push({ parts, nodes, value: src });
	}
	for (let i = 0; i < selected.length; i++) {
		const { parts, nodes, value } = selected[i];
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

interface OmitParent {
	readonly frame: OmitFrame;
	readonly key: PropertyKey;
}

type OmitFrame = {
	readonly source: Record<PropertyKey, unknown>;
	readonly kids: Trie["kids"];
	readonly parent: OmitParent | undefined;
	keys?: (string | symbol)[];
	offset: number;
} & (
	| { readonly out: object; readonly indices?: undefined }
	| {
			readonly out: unknown[];
			readonly indices: ArrayIndexCursor;
			readonly length: number;
	  }
);

function openOmitFrame(
	value: object,
	trie: Trie,
	parent?: OmitParent,
): OmitFrame {
	enterDepth();
	try {
		const source = value as Record<PropertyKey, unknown>;
		if (Array.isArray(value)) {
			const length = value.length;
			return {
				source,
				kids: trie.kids,
				parent,
				out: [],
				length,
				indices: new ArrayIndexCursor(value, value.length),
				offset: 0,
			};
		}
		return {
			source,
			kids: trie.kids,
			parent,
			out: Object.getPrototypeOf(value) === null ? Object.create(null) : {},
			keys: enumerableKeys(value),
			offset: 0,
		};
	} catch (error) {
		exitDepth();
		throw error;
	}
}

function openOmitChild(
	value: object,
	trie: Trie,
	frame: OmitFrame,
	key: PropertyKey,
): OmitFrame {
	if (!isOmitContainer(value))
		throw new TypeError("omit cannot copy a non-plain object");
	return openOmitFrame(value, trie, { frame, key });
}

function arrayMetadataKeys(source: object): (string | symbol)[] {
	const keys = Reflect.ownKeys(source);
	const names = keys.filter(
		(key) =>
			typeof key === "string" &&
			key !== "length" &&
			!isCanonicalArrayIndex(key) &&
			isEnumerable(source, key),
	);
	return names.concat(
		keys.filter((key) => typeof key === "symbol" && isEnumerable(source, key)),
	);
}

function writeOmitValue(out: object, key: PropertyKey, value: unknown): void {
	Object.defineProperty(out, key, {
		value,
		enumerable: true,
		writable: true,
		configurable: true,
	});
}

function advanceOmitFrame(frame: OmitFrame): OmitFrame | undefined {
	const { source, kids } = frame;
	if (frame.keys === undefined && frame.indices !== undefined) {
		const { indices, out, length } = frame;
		for (
			let index = indices.nextOwnIndex();
			index !== undefined;
			index = indices.nextOwnIndex()
		) {
			const child = kids?.get(String(index));
			if (child?.leaf) continue;
			const element = source[index];
			if (child?.kids && isObjectOrFunction(element))
				return openOmitChild(element, child, frame, index);
			writeOmitValue(out, index, element);
		}
		if (out.length < length) growArray(out, length, Object.keys(out).length);
		frame.keys = arrayMetadataKeys(source);
	}
	const { keys, out } = frame;
	while (keys !== undefined && frame.offset < keys.length) {
		const key = keys[frame.offset++];
		const child = kids?.get(key);
		if (child?.leaf || !isEnumerable(source, key)) continue;
		const element = source[key];
		if (child?.kids && isObjectOrFunction(element))
			return openOmitChild(element, child, frame, key);
		writeOmitValue(out, key, element);
	}
	return undefined;
}

function omitIn(value: object, trie: Trie): object {
	const root = openOmitFrame(value, trie);
	let frame: OmitFrame | undefined = root;
	try {
		while (frame !== undefined) {
			const child = advanceOmitFrame(frame);
			if (child !== undefined) {
				frame = child;
				continue;
			}
			const parent: OmitParent | undefined = frame.parent;
			const out = frame.out;
			frame = parent?.frame;
			exitDepth();
			if (parent !== undefined)
				writeOmitValue(parent.frame.out, parent.key, out);
		}
		return root.out;
	} finally {
		while (frame !== undefined) {
			exitDepth();
			frame = frame.parent?.frame;
		}
	}
}

/**
 * Returns a copy of `obj` without the values at `paths`. Copies own enumerable string and symbol
 * properties as own data properties. Arrays keep their length and holes, including holes left by
 * omitted elements. Paths can also omit named or symbol properties of arrays or their descendants.
 * Plain objects and arrays along each path are also copied so `obj` is never modified; every other
 * value is kept by reference. A null-prototype object is copied as a null-prototype object. Tuples
 * of individual plain keys produce precise result types; union keys and index signatures produce
 * partial results.
 * @param obj A plain object or array.
 * @param paths A {@link Paths} value. All paths are validated before reading `obj`.
 * @returns A new plain object or array.
 * @throws {TypeError} when `obj` or any value a path traverses is not a plain object or array, or
 * has an own `toJSON` function or accessor. Copying a class instance into a plain object would lose
 * its prototype, and a copy would lose or misbind any `toJSON` that hides fields. A malformed
 * path also throws.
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
	for (let i = 0; i < list.length; i++) {
		const parts = list[i];
		if (parts.length > 0) nodeAt(trie, parts).leaf = true;
	}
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
