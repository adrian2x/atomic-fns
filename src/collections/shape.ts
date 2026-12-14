import { withIterator } from "./internal/iterable.ts";
import { nativeTag, typedArrayLength } from "../internal/intrinsics.ts";
import { walkArrayIndices } from "../internal/sparse.ts";

/**
 * Any value accepted by the collection helpers: an object, a string, or `null` / `undefined`
 * (treated as empty).
 * @example
 * ```ts
 * const source = new Set(["open", "closed"]) satisfies Collection;
 * orderBy(source, [(status) => status]); // ["closed", "open"]
 * ```
 */
export type Collection = object | string | null | undefined;

/**
 * The key a collection helper passes for `C`: an index for arrays, typed arrays, strings and other
 * iterables; the map key for a native `Map`; the value for a native `Set`; and an own string key
 * otherwise. Map and Set types also admit numeric positions because they can describe iterables
 * without native slots. A widened iterable type includes keys from native maps and sets assignable
 * to it.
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
			: C extends Iterable<infer Item>
				?
						| number
						| (Set<Item> extends C ? Item : never)
						| (Item extends unknown
								? Map<
										0 extends keyof Item ? Item[0] : unknown,
										1 extends keyof Item ? Item[1] : unknown
									> extends C
									? 0 extends keyof Item
										? Item[0]
										: unknown
									: never
								: never)
				: C extends object
					? string
					: never;

/**
 * The value a collection helper passes for `C`: an element, a code point, a map value, a set
 * member, or an own property value. Map and Set types include both the native values and the
 * elements yielded by their iterators. Pass `Array.from(source.values())` to use only the values.
 * An iterable type that can describe a map also includes the map values.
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
			:
					| Item
					| (Item extends unknown
							? Map<
									0 extends keyof Item ? Item[0] : unknown,
									1 extends keyof Item ? Item[1] : unknown
								> extends C
								? 1 extends keyof Item
									? Item[1]
									: unknown
								: never
							: never)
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
 * 	`${key}: ${typeof value === "number" ? value : value[1]}`;
 * const counts = new Map([
 * 	["pending", 3],
 * 	["done", 4],
 * ]);
 * orderBy(counts, [label]); // [4, 3]
 * ```
 */
export type CollectionCallback<C, R> = (
	value: CollectionValue<C>,
	key: CollectionKey<C>,
	collection: C,
) => R;

const mapEntries = Map.prototype.entries;
const setValues = Set.prototype.values;

/** A visitor taking `(value, key)`. */
type Visit = (value: unknown, key: unknown) => void;

/**
 * Visit own enumerable indices in numeric order.
 * After enough holes, snapshot the remaining keys. Recheck presence and read each value
 * at visit time, skipping deleted indices and ignoring additions after the snapshot.
 */
function eachIndex(arr: readonly unknown[], visit: Visit): void {
	walkArrayIndices(arr, (event) => {
		if (event.kind === "index") visit(arr[event.index], event.index);
	});
}

/**
 * Visit the entries of `collection` as `(value, key)` following the shape rules of
 * `atomic-fns/collections`.
 * Numbers, booleans, bigints and symbols have no entries, just as `Object.keys(5)` has none.
 * Sparse arrays use the key snapshot described in eachIndex.
 */
export function eachEntry(collection: unknown, visit: Visit): void {
	if (collection === null || collection === undefined) return;
	if (typeof collection === "string") {
		let i = 0;
		for (const ch of collection) visit(ch, i++);
		return;
	}
	if (typeof collection !== "object" && typeof collection !== "function")
		return;
	if (Array.isArray(collection)) {
		eachIndex(collection, visit);
		return;
	}
	const length = typedArrayLength(collection);
	if (length !== undefined) {
		const view = collection as ArrayLike<unknown>;
		for (let i = 0; i < length; i++) visit(view[i], i);
		return;
	}
	const tag = nativeTag(collection);
	if (tag === "[object Map]") {
		for (const [key, value] of mapEntries.call(collection) as MapIterator<
			[unknown, unknown]
		>)
			visit(value, key);
		return;
	}
	if (tag === "[object Set]") {
		for (const value of setValues.call(collection) as SetIterator<unknown>)
			visit(value, value);
		return;
	}
	eachIterableOrRecord(collection, visit);
}

export function collectValues<C extends Collection>(
	collection: C,
): CollectionValue<C>[] {
	const out: unknown[] = [];
	eachEntry(collection, (value) => {
		out.push(value);
	});
	return out as CollectionValue<C>[];
}

function eachIterableOrRecord(collection: object, visit: Visit): void {
	const iterator = (collection as Partial<Iterable<unknown>>)[Symbol.iterator];
	if (typeof iterator === "function") {
		let i = 0;
		for (const value of withIterator(collection, iterator)) visit(value, i++);
		return;
	}
	const record = collection as Record<string, unknown>;
	for (const key of Object.keys(record)) visit(record[key], key);
}
