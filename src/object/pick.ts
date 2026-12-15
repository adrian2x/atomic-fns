import { isPlainObject } from "./isPlainObject.ts";
import { enumerableKeys } from "../internal/keys.ts";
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
 * A single string path, a literal number or symbol key, or a readonly list of {@link Path} values.
 * The list and any arrays within it are read by index up to their initial lengths, ignoring
 * their iterators.
 * @example
 * ```ts
 * const paths: Paths = ["id", ["items", 0]];
 * ```
 */
export type Paths = PropertyKey | readonly Path[];

type PlainKey<K> = Exclude<K, `${string}${"." | "[" | "]"}${string}`>;

type PropertyName<K> = K extends number ? `${K}` : K;

type NumericAlias<K> = K extends `${infer N extends number}`
	? number extends N
		? never
		: N
	: never;

type LiteralKey<K> = K | PropertyName<K> | NumericAlias<K>;
type FlatPath<K> =
	| PlainKey<K | PropertyName<K>>
	| NumericAlias<K>
	| readonly [LiteralKey<K>];

// Index signatures, including template-literal signatures, require no actual keys.
type OpenKey<K extends PropertyKey> = K extends unknown
	? {} extends Record<K, never>
		? K
		: never
	: never;

type FlatRecord<T> = T extends object
	? T extends readonly unknown[]
		? false
		: [OpenKey<keyof T>] extends [never]
			? true
			: false
	: false;

type FlatPaths<K> =
	| Exclude<FlatPath<K>, readonly unknown[]>
	| readonly FlatPath<K>[];
/** @internal */
type RecordPaths<T> = [T] extends [never]
	? never
	: false extends FlatRecord<T>
		? never
		: FlatPaths<KeysOf<T>>;

type ArrayMembers<
	T extends readonly unknown[],
	V = T[number],
> = T extends unknown[] ? V[] : readonly V[];

// These standard methods return the receiver, including tuple positions and metadata.
type ArrayMember<
	T extends readonly unknown[],
	K extends keyof ArrayMembers<T>,
> = K extends "copyWithin" | "fill" | "sort"
	? ArrayMembers<T>[K] extends (...args: infer P) => unknown
		? (...args: P) => T
		: never
	: ArrayMembers<T>[K];

type CustomArrayKey<
	T extends readonly unknown[],
	K extends keyof T,
> = K extends keyof ArrayMembers<T>
	? [T[K], ArrayMember<T, K>] extends [ArrayMember<T, K>, T[K]]
		? never
		: K
	: K;

type ArrayExtraKey<T extends readonly unknown[]> = CustomArrayKey<
	T,
	Exclude<keyof T, number | "length">
>;

type ArrayDataKey<T extends readonly unknown[]> =
	| ArrayExtraKey<T>
	| (T extends unknown[]
			? number
			: number extends T["length"]
				? number
				: never);

/** @internal */
type ArrayPaths<T extends readonly unknown[]> = FlatPaths<
	Exclude<ArrayDataKey<T>, OpenKey<ArrayDataKey<T>>>
>;

// Mutable tuple elements can move through shift, sort or splice.
type EntryAt<T, K extends keyof T> = T extends unknown[]
	? K extends `${number}`
		? T[number] | T[K]
		: T[K]
	: T[K];

/** @internal */
type PathList<P extends Paths> = P extends readonly Path[] ? P : readonly [P];
type PathKey<P> = P extends readonly [infer K]
	? PropertyName<K>
	: PropertyName<P>;

type PickedKeys<T, P extends Paths> = {
	[K in keyof T as PropertyName<K> extends PathKey<PathList<P>[number]>
		? K
		: never]?: EntryAt<T, K> | ObjectFallback<K>;
};

type NonfiniteName = "NaN" | "Infinity" | "-Infinity";
type NumericEntryKey<T, K> = number extends K
	? K | Exclude<NonfiniteName, keyof T>
	: K;

// A declared property can be absent while the output still inherits the name.
type ObjectPrototype = typeof Object.prototype;
type ObjectFallback<K> = K extends keyof ObjectPrototype
	? ObjectPrototype[K]
	: K extends "__proto__"
		? object | null
		: K extends
					| "__defineGetter__"
					| "__defineSetter__"
					| "__lookupGetter__"
					| "__lookupSetter__"
			? ObjectPrototype["constructor"]
			: never;

type KeysOf<T> = T extends unknown ? keyof T : never;
type ValueAt<T, K> = T extends unknown
	? K extends keyof T
		? T[K]
		: never
	: never;

// Keep keys readable even when some source alternatives have no such key.
type Readable<T, K extends PropertyKey = KeysOf<T>> = [K] extends [keyof T]
	? T
	: { [P in K]?: ValueAt<T, P> };

type StringEntries<Deep extends boolean> = {
	[index: number]: string | (Deep extends true ? object : never) | undefined;
	length?: number;
};

type CanDescend<P> = P extends number | symbol | readonly [PropertyKey]
	? P extends PropertyKey[]
		? true
		: false
	: P extends string
		? P extends PlainKey<P>
			? [OpenKey<P>] extends [never]
				? false
				: true
			: true
		: true;

type Nested<P extends Paths> =
	true extends CanDescend<PathList<P>[number]> ? true : false;

type PickEntry<T, Deep extends boolean> = Deep extends false
	? T
	: T extends string
		? T | StringEntries<true>
		: T extends object
			? Readonly<PickShape<T, true, true>>
			: T;

type ArrayFallback<
	T extends readonly unknown[],
	K,
	V,
> = K extends keyof ArrayMembers<T, V>
	? ArrayMembers<T, V>[K]
	: ObjectFallback<K>;

type PickShape<
	T extends object,
	Deep extends boolean,
	Inner = false,
> = T extends readonly unknown[]
	? {
			[K in keyof T as K extends ArrayDataKey<T> | "length"
				? NumericEntryKey<T, K>
				: never]?: K extends "length"
				? number
				:
						| PickEntry<EntryAt<T, K>, Deep>
						| ObjectFallback<K>
						| (Inner extends true ? PickArrayFallback<T, K> : never);
		}
	: { [K in keyof T]?: PickEntry<T[K], Deep> | ObjectFallback<K> };

type PickArrayFallback<T extends readonly unknown[], K> =
	K extends Exclude<keyof ArrayMembers<T, unknown>, number>
		? ArrayMembers<T, unknown>[K]
		: never;

type PickRoot<T, P extends Paths, Flat> = T extends object
	? Nested<P> extends false
		? [P] extends [
				Flat | (T extends readonly unknown[] ? ArrayPaths<T> : never),
			]
			? PickedKeys<T, P>
			: PickShape<T, false>
		: PickShape<T, true>
	: T extends string
		? StringEntries<Nested<P>>
		: object;

/** @internal */
type PickResult<T, P extends Paths> = Readable<
	PickRoot<T, P, RecordPaths<NonNullable<T>>>
>;

type SingleKey<K, All = K> = K extends PropertyKey
	? [All] extends [K]
		? [OpenKey<K>] extends [never]
			? K
			: never
		: never
	: never;

type FixedKeys<P extends readonly Path[]> = P extends Path[]
	? never
	: number extends P["length"]
		? never
		: {
				[I in keyof P]: P[I] extends PropertyKey[]
					? never
					: SingleKey<PathKey<P[I]>>;
			}[number];

// A key can remain if any tuple alternative fails to select it with certainty.
type KeptKey<K, P extends readonly Path[]> = P extends unknown
	? PropertyName<K> extends FixedKeys<P>
		? never
		: K
	: never;

type OmittedKeys<T, P extends Paths> = {
	[K in keyof T as [ObjectFallback<K>] extends [never]
		? KeptKey<K, PathList<P>>
		: K]?:
		| (K extends KeptKey<K, PathList<P>> ? T[K] : never)
		| ObjectFallback<K>;
};

type OpaqueLeaf =
	| Date
	| ((...args: never[]) => unknown)
	| (abstract new (
			...args: never[]
	  ) => object);

type OmitEntry<T, Deep extends boolean> = Deep extends false
	? T
	: unknown extends T
		? T
		: T extends OpaqueLeaf
			? T
			: T extends readonly unknown[]
				? OmitArray<Readonly<T>, true>
				: T extends object
					? Readonly<OmitShape<T, true>>
					: T;

type OmitArray<
	T extends readonly unknown[],
	Deep extends boolean,
	V = OmitEntry<T[number], Deep> | undefined,
> = Omit<ArrayMembers<T, V>, ArrayExtraKey<T>> & {
	[K in keyof T as K extends ArrayExtraKey<T> ? K : never]?:
		| OmitEntry<EntryAt<T, K>, Deep>
		| ArrayFallback<T, K, V>;
};

type OmitShape<T extends object, Deep extends boolean> = {
	[K in keyof T]?: OmitEntry<T[K], Deep> | ObjectFallback<K>;
};

type OmitRoot<T, P extends Paths, Flat> = T extends readonly unknown[]
	? OmitArray<T, Nested<P>>
	: T extends object
		? Nested<P> extends false
			? [P] extends [Flat]
				? OmittedKeys<T, P>
				: OmitShape<T, false>
			: OmitShape<T, true>
		: object;

/** @internal */
type OmitResult<T, P extends Paths> = Readable<
	OmitRoot<T, P, RecordPaths<NonNullable<T>>>
>;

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
 * and are not copied. Known flat paths expose only the selected keys, each optional because
 * the property can be absent or inherited. Paths that can reach nested properties make those
 * properties optional too. Selecting an index inside a string produces an object with the
 * selected character. The result is also an object when the input is a primitive.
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
export function pick<T, const P extends Paths = Paths>(
	obj: T,
	paths: P,
): PickResult<T, P>;
export function pick(obj: unknown, paths: Paths): unknown {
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
	return root.out;
}

function isToJSONHook(descriptor: PropertyDescriptor): boolean {
	return (
		!Object.hasOwn(descriptor, "value") ||
		typeof descriptor.value === "function"
	);
}

function isOmitContainer(x: unknown): x is object {
	if (!isUnsubclassedArray(x) && !isPlainObject(x)) return false;
	const descriptor = Object.getOwnPropertyDescriptor(x, "toJSON");
	return descriptor === undefined || !isToJSONHook(descriptor);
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
				indices: new ArrayIndexCursor(value, length),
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
		frame.keys = Reflect.ownKeys(source).filter(
			(key) =>
				typeof key === "symbol" ||
				(key !== "length" && !isCanonicalArrayIndex(key)),
		);
	}
	const { keys, out } = frame;
	while (keys !== undefined && frame.offset < keys.length) {
		const key = keys[frame.offset++];
		const child = kids?.get(key);
		if (child?.leaf) continue;
		const descriptor = Object.getOwnPropertyDescriptor(source, key);
		if (!descriptor?.enumerable) continue;
		if (key === "toJSON" && isToJSONHook(descriptor))
			throw new TypeError("omit cannot copy a toJSON function or accessor");
		const element = source[key];
		if (key === "toJSON" && typeof element === "function")
			throw new TypeError("omit cannot copy a toJSON function");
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
 * properties as own data properties. Arrays keep their length even when a path requests `"length"`
 * and keep holes, including holes left by omitted elements. Paths can also omit named or symbol
 * properties of arrays or their descendants.
 * Plain objects and arrays along each path are also copied so `obj` is never modified; every other
 * value is kept by reference. A null-prototype object is copied as a null-prototype object.
 * Copied properties are optional in the result type, including nested properties a path could
 * reach. A single flat path or a fixed readonly list of flat paths can exclude known keys.
 * Arrays retain their methods and may have missing elements. A nullish input returns an empty
 * plain object.
 * @param obj A plain object or array.
 * @param paths A {@link Paths} value. All paths are validated before reading `obj`.
 * @returns A new plain object or array.
 * @throws {TypeError} when `obj` or any value a path traverses is not a plain object or array, or
 * has an own `toJSON` function or accessor. Copying a class instance into a plain object would lose
 * its prototype, and a copy would lose or misbind any `toJSON` that hides fields. An own `toJSON`
 * function or accessor encountered among the retained enumerable properties is rejected without
 * invoking it.
 * @throws {RangeError} for a path more than 1000 levels deep.
 * @example
 * ```ts
 * omit({ a: 1, b: 2, c: 3 }, ["a", "c"]); // { b: 2 }
 * omit({ user: { name: "a", password: "p" } }, "user.password"); // { user: { name: "a" } }
 * ```
 */
export function omit<T extends object, const P extends Paths = Paths>(
	obj: T,
	paths: P,
): OmitResult<T, P>;
/** {@link omit} with a potentially nullish input. */
export function omit<T extends object, const P extends Paths = Paths>(
	obj: T | null | undefined,
	paths: P,
): OmitResult<T | null | undefined, P>;
export function omit(obj: object | null | undefined, paths: Paths): unknown {
	const list = toPathList(paths);
	if (obj === null || obj === undefined) return {};
	if (!isOmitContainer(obj))
		throw new TypeError("omit takes a plain object or array");
	const trie: Trie = {};
	for (const parts of list)
		if (parts.length > 0) nodeAt(trie, parts).leaf = true;
	return guardDepth(() => omitIn(obj, trie));
}
