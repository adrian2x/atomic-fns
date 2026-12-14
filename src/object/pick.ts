import { isPlainObject } from "../is/isPlainObject.ts";
import { enumerableKeys, isEnumerable } from "../internal/keys.ts";
import {
	ArrayIndexCursor,
	growArray,
	isCanonicalArrayIndex,
} from "../internal/sparse.ts";
import { enterDepth, exitDepth, guardDepth } from "../internal/walk.ts";
import type {
	ArrayDataKey,
	EnumerableCallback,
	EnumerableName,
	EnumerableResultKey,
	EnumerableValue,
	NumericEntryKey,
	PropertyName,
} from "./entryTypes.ts";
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

/** @internal */
type FlatKey<K> = Exclude<K, `${string}${"." | "[" | "]"}${string}`>;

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
				: FlatKey<keyof T>;

type NumericAlias<K> = K extends `${infer N extends number}`
	? number extends N
		? never
		: N
	: never;

type FlatPath<K> = FlatKey<K | PropertyName<K>> | NumericAlias<K>;

// An index signature has no required key, including a template-literal index.
type OpenKey<K extends PropertyKey> = K extends unknown
	? {} extends Record<K, unknown>
		? K
		: never
	: never;

/** @internal */
type ArrayFlatPath<T extends readonly unknown[]> = FlatPath<
	Exclude<ArrayDataKey<T>, OpenKey<ArrayDataKey<T>>>
>;

type FlatRecord<T> = T extends readonly unknown[]
	? false
	: [OpenKey<keyof T>] extends [never]
		? true
		: false;

/** @internal */
type FlatPaths<T> =
	false extends FlatRecord<T>
		? never
		: readonly (T extends unknown ? FlatPath<keyof T> : never)[];

/**
 * Mutable tuple elements can move through shift, sort or splice.
 * @internal
 */
type EntryAt<T, K extends keyof T> = T extends unknown[]
	? K extends `${number}`
		? T[number] | T[K]
		: T[K]
	: T[K];

/** @internal */
type PickedKeys<T, P extends PropertyKey> = {
	[K in keyof T as PropertyName<K> extends PropertyName<P>
		? K
		: never]?: EntryAt<T, K>;
};

/** @internal */
type PathResult<T, StringProjection = never> = T extends readonly unknown[]
	? {
			[K in keyof T as K extends ArrayDataKey<T> | "length"
				? NumericEntryKey<T, K>
				: never]?: K extends "length"
				? number
				: PathResult<EntryAt<T, K>, StringProjection>;
		}
	: T extends object
		? { [K in keyof T]?: PathResult<T[K], StringProjection> }
		: T extends string
			? T | StringProjection
			: T;

/** @internal */
type StringProjection<P> = P extends number | symbol
	? never
	: P extends string
		? string extends P
			? object
			: P extends FlatKey<P>
				? never
				: object
		: object;

type SingleKey<K, All = K> = K extends PropertyKey
	? [All] extends [K]
		? [OpenKey<K>] extends [never]
			? K
			: never
		: never
	: never;

type FixedKeys<P extends readonly PropertyKey[]> = number extends P["length"]
	? never
	: { [I in keyof P]: SingleKey<PropertyName<P[I]>> }[number];

// A key can remain if any tuple alternative fails to select it with certainty.
type KeptKey<K, P extends readonly PropertyKey[]> = P extends unknown
	? PropertyName<K> extends FixedKeys<P>
		? never
		: K
	: never;

/** @internal */
type OmittedKeys<T, P extends readonly PropertyKey[]> = {
	[K in keyof T as KeptKey<K, P>]?: T[K];
};

/**
 * The result of {@link pickBy} and {@link omitBy}. String and numeric properties are optional.
 * Array elements appear under their index keys alongside declared enumerable named properties,
 * including properties with a different type from the standard array method they shadow.
 * @example
 * ```ts
 * const result: PickedBy<number[]> = { "0": 42 };
 * ```
 */
export type PickedBy<T> = T extends object
	? { [K in keyof T as EnumerableResultKey<T, K>]?: EntryAt<T, K> }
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
 * and are not copied. For lists of plain keys on records and known array keys, the result type
 * exposes only the selected keys, each optional because the property might be absent or inherited.
 * When the types cannot resolve the paths, nested properties are optional too.
 * Selecting an index inside a string produces an object with the selected character.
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
export function pick<T extends object, const P extends FlatPaths<NoInfer<T>>>(
	obj: T,
	paths: P,
): PickedKeys<T, P[number]>;
/** {@link pick} with flat paths naming declared array properties. */
export function pick<
	T extends readonly unknown[],
	const P extends ArrayFlatPath<NoInfer<T>>,
>(obj: T, paths: P | readonly P[]): PickedKeys<T, P>;
/** {@link pick} with paths or keys that cannot determine the selected properties. */
export function pick<T, const P extends Paths = Paths>(
	obj: T,
	paths: P,
): PathResult<T, StringProjection<P extends readonly Path[] ? P[number] : P>>;
export function pick(obj: unknown, paths: Paths): unknown {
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
	return root.out;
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
 * value is kept by reference. A null-prototype object is copied as a null-prototype object.
 * Result properties are optional. A plain key is excluded from the result type only when
 * every possible tuple of paths selects it for omission. When the types cannot resolve the paths,
 * nested properties are optional too. A nullish input returns an empty plain object.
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
export function omit<T extends object, const P extends FlatPaths<NoInfer<T>>>(
	obj: T,
	paths: P,
): OmittedKeys<T, P>;
/** {@link omit} with paths or keys that cannot determine the omitted properties. */
export function omit<T extends object>(
	obj: T | null | undefined,
	paths: Paths,
): PathResult<T>;
export function omit(obj: object | null | undefined, paths: Paths): object {
	const list = toPathList(paths);
	if (obj === null || obj === undefined) return {};
	if (!isOmitContainer(obj))
		throw new TypeError("omit takes a plain object or array");
	const trie: Trie = {};
	for (let i = 0; i < list.length; i++) {
		const parts = list[i];
		if (parts.length > 0) nodeAt(trie, parts).leaf = true;
	}
	return guardDepth(() => omitIn(obj, trie));
}

/**
 * Returns a new plain object containing the own enumerable string keys of `obj` for which
 * `predicate` returns a truthy value.
 * Check `Object.hasOwn(result, key)` for names such as `toString` that the result can inherit.
 * @param obj The object to read.
 * @param predicate Called with `(value, key, obj)`, with numeric keys passed as strings.
 * @returns A new object.
 * @example
 * ```ts
 * pickBy({ a: 1, b: "2", c: 3 }, (value) => typeof value === "number"); // { a: 1, c: 3 }
 * ```
 */
export function pickBy<T extends object>(
	obj: T | null | undefined,
	predicate: EnumerableCallback<T, unknown>,
): PickedBy<T> {
	return selectBy(obj, predicate, true);
}

/**
 * Returns a new plain object containing the own enumerable string keys of `obj` for which
 * `predicate` returns a falsy value (the complement of {@link pickBy}).
 * Check `Object.hasOwn(result, key)` for names such as `toString` that the result can inherit.
 * @param obj The object to read.
 * @param predicate Called with `(value, key, obj)`, with numeric keys passed as strings.
 * @returns A new object.
 * @example
 * ```ts
 * omitBy({ a: 1, b: undefined }, (value) => value === undefined); // { a: 1 }
 * ```
 */
export function omitBy<T extends object>(
	obj: T | null | undefined,
	predicate: EnumerableCallback<T, unknown>,
): PickedBy<T> {
	return selectBy(obj, predicate, false);
}

function selectBy<T extends object>(
	obj: T | null | undefined,
	predicate: EnumerableCallback<T, unknown>,
	keepTruthy: boolean,
): PickedBy<T> {
	const out = {} as PickedBy<T>;
	if (obj === null || obj === undefined) return out;
	const record = obj as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		const value = record[key];
		if (
			Boolean(
				predicate(value as EnumerableValue<T>, key as EnumerableName<T>, obj),
			) === keepTruthy
		)
			writeKey(out, key, value);
	}
	return out;
}
