import { sameValueZero } from "../internal/compare.ts";
import {
	mapSize,
	nativeTag,
	setSize,
	typedArrayLength,
} from "../internal/intrinsics.ts";
import {
	type Collection,
	type CollectionKey,
	type CollectionValue,
	eachEntry,
	eachIterableOrRecord,
} from "./shape.ts";

/**
 * The keys of `collection`: indices for an array (skipping holes), typed array, string (one per
 * code point) or other iterable; keys for a `Map`; members for a `Set`; and own enumerable string
 * keys for any other object. `null`, `undefined`, numbers, booleans, bigints and symbols have no
 * keys. Other iterables are consumed to obtain positions.
 * @param collection The collection to read.
 * @returns A new array of keys, in iteration order.
 * @example
 * ```ts
 * keys({ a: 1, b: 2 }); // ["a", "b"]
 * keys(new Map([["x", 1]])); // ["x"]
 * keys("héllo"); // [0, 1, 2, 3, 4]
 * ```
 */
export function keys<C extends Collection | number | boolean | bigint | symbol>(
	collection: C,
): CollectionKey<C>[];
/** {@link keys} for a collection. */
export function keys<C extends Collection>(collection: C): CollectionKey<C>[];
export function keys(collection: unknown): unknown[] {
	const out: unknown[] = [];
	eachEntry(collection, (_value, key) => {
		out.push(key);
	});
	return out;
}

/**
 * The values of `collection`, in the same order as {@link keys}.
 * @param collection The collection to read.
 * @returns A new array of values.
 * @example
 * ```ts
 * values({ a: 1, b: 2 }); // [1, 2]
 * values(new Map([["x", 1]])); // [1]
 * values("👍🏽!"); // ["👍", "🏽", "!"]
 * ```
 */
export function values<C extends Collection>(
	collection: C,
): CollectionValue<C>[] {
	const out: unknown[] = [];
	eachEntry(collection, (value) => {
		out.push(value);
	});
	return out as CollectionValue<C>[];
}

/**
 * The `[key, value]` pairs of `collection`, as `Map.prototype.entries` gives them.
 * @param collection The collection to read.
 * @returns A new array of pairs.
 * @example
 * ```ts
 * entries({ a: 1 }); // [["a", 1]]
 * entries(["x", "y"]); // [[0, "x"], [1, "y"]]
 * entries(new Set(["s"])); // [["s", "s"]]
 * ```
 */
export function entries<C extends Collection>(
	collection: C,
): [CollectionKey<C>, CollectionValue<C>][] {
	const out: [unknown, unknown][] = [];
	eachEntry(collection, (value, key) => {
		out.push([key, value]);
	});
	return out as [CollectionKey<C>, CollectionValue<C>][];
}

/**
 * The number of entries in `collection`: the `size` of a `Map` or `Set`, the present elements of
 * an array (holes do not count), the length of a typed array, the code points of a string or the
 * own enumerable string keys of an object. Any other iterable is read to its end to count its
 * entries, so a one-shot iterator such as a generator is exhausted.
 * @param collection The collection to measure.
 * @returns The number of entries.
 * @example
 * ```ts
 * size({ a: 1, b: 2 }); // 2
 * size([1, , 3]); // 2
 * size("👍🏽"); // 2
 * ```
 */
export function size(collection: Collection): number {
	let n = 0;
	const count = () => {
		n++;
	};
	if (
		typeof collection === "object" &&
		collection !== null &&
		!Array.isArray(collection)
	) {
		const length = typedArrayLength(collection);
		if (length !== undefined) return length;
		const tag = nativeTag(collection);
		if (tag === "[object Map]") return mapSize(collection);
		if (tag === "[object Set]") return setSize(collection);
		eachIterableOrRecord(collection, count);
	} else eachEntry(collection, count);
	return n;
}

/**
 * True when `collection` has no entries, following the rules of {@link size}. An iterable is read
 * only until its first element and then closed, so a one-shot iterator such as a generator has
 * nothing left.
 * @param collection The collection to test.
 * @returns Whether it has no entries.
 * @example
 * ```ts
 * isEmpty({}); // true
 * isEmpty([, ,]); // true
 * isEmpty(new Map([[1, 2]])); // false
 * isEmpty(null); // true
 * ```
 */
export function isEmpty(collection: Collection): boolean {
	return !eachEntry(collection, () => true);
}

/** A nullish collection is empty and accepts any search value. */
export function includes(collection: null | undefined, value: unknown): boolean;
/**
 * True when `collection` contains `value`, compared with SameValueZero against its values (`NaN`
 * matches `NaN`, `0` matches `-0`). For a string, `value` is treated as a substring, as in
 * `String.prototype.includes`. An iterable is read until the first match (and then closed) or to
 * its end, so a one-shot iterator such as a generator is exhausted either way. A nullish
 * collection always returns `false`.
 * @param collection The collection to search.
 * @param value The value to look for.
 * @returns Whether the value is present.
 * @example
 * ```ts
 * includes({ a: 1 }, 1); // true
 * includes(new Map([["k", NaN]]), NaN); // true
 * includes("hello", "ell"); // true
 * includes(null, "x"); // false
 * ```
 */
export function includes<C extends Collection>(
	collection: C,
	value: C extends string ? string : CollectionValue<C>,
): boolean;
export function includes(collection: Collection, value: unknown): boolean {
	if (typeof collection === "string")
		return collection.includes(value as string);
	if (
		typeof collection === "object" &&
		collection !== null &&
		nativeTag(collection) === "[object Set]"
	)
		return Set.prototype.has.call(collection, value);
	return eachEntry(collection, (v) => sameValueZero(v, value));
}
