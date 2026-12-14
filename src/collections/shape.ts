import { withIterator } from "./internal/iterable.ts";
import { nativeTag, typedArrayLength } from "../internal/intrinsics.ts";
import { walkArrayIndices } from "../internal/sparse.ts";

/**
 * Any value accepted by the collection helpers: an object, a string, or `null` / `undefined`
 * (treated as empty).
 * @example
 * ```ts
 * const source: Collection = new Set(["open", "closed"]);
 * values(source); // ["open", "closed"]
 * ```
 */
export type Collection = object | string | null | undefined;

/**
 * The key a collection helper passes for `C`: an index for arrays, typed arrays, strings and other
 * iterables; the map key for a native `Map`; the value for a native `Set`; and an own string key
 * otherwise. Map and Set types also admit numeric positions because they can describe iterables
 * without native slots.
 * @example
 * ```ts
 * const key: CollectionKey<Map<number, string>> = 1042;
 * ```
 */
export type CollectionKey<C> = C extends string
	? number
	: C extends ReadonlyMap<infer K, unknown>
		? K | number
		: C extends ReadonlySet<infer V>
			? V | number
			: C extends Iterable<unknown>
				? number
				: C extends object
					? string
					: never;

/**
 * The value a collection helper passes for `C`: an element, a code point, a map value, a set
 * member, or an own property value. Map and Set types include both the native values and the
 * elements yielded by their iterators. Pass `Array.from(source.values())` to use only the values.
 * @example
 * ```ts
 * const count: CollectionValue<Map<string, number>> = 3;
 * ```
 */
export type CollectionValue<C> = C extends string
	? string
	: C extends Iterable<infer Item>
		? C extends ReadonlyMap<unknown, infer V> | ReadonlySet<infer V>
			? Item | V
			: Item
		: C extends object
			? [keyof C] extends [never]
				? unknown
				: C[keyof C]
			: never;

/**
 * `(value, key, collection)`, with the value and key determined by the collection's shape.
 * @example
 * ```ts
 * const label: CollectionCallback<Map<string, number>, string> = (value, key) =>
 * 	`${key}: ${value}`;
 * map(new Map([["pending", 3]]), label); // ["pending: 3"]
 * ```
 */
export type CollectionCallback<C, R> = (
	value: CollectionValue<C>,
	key: CollectionKey<C>,
	collection: C,
) => R;

const mapEntries = Map.prototype.entries;
const setValues = Set.prototype.values;

/** A visitor taking `(value, key)`; returning `true` stops the walk. */
export type Visit = (
	value: unknown,
	key: unknown,
) => boolean | undefined | void;

/**
 * Visit own enumerable indices in numeric order until the visitor returns true.
 * After enough holes, snapshot the remaining keys. Recheck presence and read each value
 * at visit time, skipping deleted indices and ignoring additions after the snapshot.
 */
export function eachIndex(arr: readonly unknown[], visit: Visit): boolean {
	let stopped = false;
	walkArrayIndices(arr, (event) => {
		if (
			event.kind === "index" &&
			visit(arr[event.index], event.index) === true
		) {
			stopped = true;
			return false;
		}
	});
	return stopped;
}

/**
 * Visit the entries of `collection` as `(value, key)` following the shape rules of
 * `atomic-fns/collections`, until a visitor returns `true`. Returns whether it stopped early.
 * `visitIterable` can override `visit` for strings and generic iterables.
 * Numbers, booleans, bigints and symbols have no entries, just as `Object.keys(5)` has none.
 * Sparse arrays use the key snapshot described in eachIndex.
 */
export function eachEntry(
	collection: unknown,
	visit: Visit,
	visitIterable: Visit = visit,
): boolean {
	if (collection === null || collection === undefined) return false;
	if (typeof collection === "string") {
		let i = 0;
		for (const ch of collection)
			if (visitIterable(ch, i++) === true) return true;
		return false;
	}
	if (typeof collection !== "object" && typeof collection !== "function")
		return false;
	if (Array.isArray(collection)) return eachIndex(collection, visit);
	const length = typedArrayLength(collection);
	if (length !== undefined) {
		const view = collection as ArrayLike<unknown>;
		for (let i = 0; i < length; i++)
			if (visit(view[i], i) === true) return true;
		return false;
	}
	const tag = nativeTag(collection);
	if (tag === "[object Map]") {
		for (const [key, value] of mapEntries.call(collection) as MapIterator<
			[unknown, unknown]
		>) {
			if (visit(value, key) === true) return true;
		}
		return false;
	}
	if (tag === "[object Set]") {
		for (const value of setValues.call(collection) as SetIterator<unknown>) {
			if (visit(value, value) === true) return true;
		}
		return false;
	}
	return eachIterableOrRecord(collection, visit, visitIterable);
}

export function eachIterableOrRecord(
	collection: object,
	visit: Visit,
	visitIterable: Visit = visit,
): boolean {
	const iterator = (collection as Partial<Iterable<unknown>>)[Symbol.iterator];
	if (typeof iterator === "function") {
		let i = 0;
		for (const value of withIterator(collection, iterator))
			if (visitIterable(value, i++) === true) return true;
		return false;
	}
	const record = collection as Record<string, unknown>;
	for (const key of Object.keys(record))
		if (visit(record[key], key) === true) return true;
	return false;
}

/**
 * Every `[key, value]` pair of `collection` in order (as listed by `entries`), for helpers that
 * walk from the end.
 */
export function entryList(
	collection: unknown,
): [key: unknown, value: unknown][] {
	const out: [unknown, unknown][] = [];
	eachEntry(collection, (value, key) => {
		out.push([key, value]);
	});
	return out;
}
