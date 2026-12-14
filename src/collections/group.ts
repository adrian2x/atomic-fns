import { assertFunction } from "../function/shared.ts";
import { Mean } from "../internal/mean.ts";
import { compareKeys, type KeyKind, keyKind } from "./order.ts";
import {
	type Collection,
	type CollectionCallback,
	type CollectionKey,
	type CollectionValue,
	eachEntry,
} from "./shape.ts";

type Callback = (value: unknown, key: unknown, collection: unknown) => unknown;

/**
 * A key that a key helper can order: a number, a bigint, a string, or `null` / `undefined` (last).
 * @example
 * ```ts
 * const sortKey = (name: string): SortKey => name.toLowerCase();
 * sortBy(["Bob", "alice"], sortKey); // ["alice", "Bob"]
 * ```
 */
export type SortKey = number | bigint | string | null | undefined;

/**
 * The values of `collection` grouped by the key returned by `keyOf` for each entry, in a
 * `null`-prototype object, like `Object.groupBy`.
 * @param collection The collection to group.
 * @param keyOf Returns the group key of one entry.
 * @returns An object mapping each key to its values, in order of first appearance.
 * @example
 * ```ts
 * groupBy([6.1, 4.2, 6.3], (n) => Math.floor(n)); // { 4: [4.2], 6: [6.1, 6.3] }
 * ```
 */
export function groupBy<C extends Collection, K extends PropertyKey>(
	collection: C,
	keyOf: CollectionCallback<C, K>,
): Partial<Record<K, CollectionValue<C>[]>> {
	assertFunction(keyOf, "keyOf");
	const fn = keyOf as Callback;
	const out = Object.create(null) as Record<PropertyKey, unknown[]>;
	eachEntry(collection, (value, key) => {
		const group = fn(value, key, collection) as PropertyKey;
		(out[group] ??= []).push(value);
	});
	return out as Partial<Record<K, CollectionValue<C>[]>>;
}

/**
 * The number of values in `collection` under each key returned by `keyOf`, in a `null`-prototype
 * object.
 * @param collection The collection to count.
 * @param keyOf Returns the key of one entry.
 * @returns An object mapping each key to its count.
 * @example
 * ```ts
 * countBy(["one", "two", "three"], (s) => s.length); // { 3: 2, 5: 1 }
 * ```
 */
export function countBy<C extends Collection, K extends PropertyKey>(
	collection: C,
	keyOf: CollectionCallback<C, K>,
): Partial<Record<K, number>> {
	assertFunction(keyOf, "keyOf");
	const fn = keyOf as Callback;
	const out = Object.create(null) as Record<PropertyKey, number>;
	eachEntry(collection, (value, key) => {
		const group = fn(value, key, collection) as PropertyKey;
		out[group] = (out[group] ?? 0) + 1;
	});
	return out as Partial<Record<K, number>>;
}

/**
 * The values of `collection` indexed by the key returned by `keyOf` for each entry, in a
 * `null`-prototype object; later values replace earlier ones with the same key.
 * @param collection The collection to index.
 * @param keyOf Returns the key of one entry.
 * @returns An object mapping each key to the last value with that key.
 * @example
 * ```ts
 * keyBy([{ id: "a", n: 1 }], (row) => row.id); // { a: { id: "a", n: 1 } }
 * ```
 */
export function keyBy<C extends Collection, K extends PropertyKey>(
	collection: C,
	keyOf: CollectionCallback<C, K>,
): Partial<Record<K, CollectionValue<C>>> {
	assertFunction(keyOf, "keyOf");
	const fn = keyOf as Callback;
	const out = Object.create(null) as Record<PropertyKey, unknown>;
	eachEntry(collection, (value, key) => {
		out[fn(value, key, collection) as PropertyKey] = value;
	});
	return out as Partial<Record<K, CollectionValue<C>>>;
}

/**
 * The values of `collection` split into those that pass `predicate` and those that fail it.
 * @param collection The collection to split.
 * @param predicate Tests one entry.
 * @returns `[pass, fail]`, each in order.
 * @example
 * ```ts
 * partition([1, 2, 3, 4], (n) => n % 2 === 0); // [[2, 4], [1, 3]]
 * ```
 */
export function partition<C extends Collection, S extends CollectionValue<C>>(
	collection: C,
	predicate: (
		value: CollectionValue<C>,
		key: CollectionKey<C>,
		collection: C,
	) => value is S,
): [pass: S[], fail: Exclude<CollectionValue<C>, S>[]];
/** {@link partition} with a predicate that is not a type guard. */
export function partition<C extends Collection>(
	collection: C,
	predicate: CollectionCallback<C, unknown>,
): [pass: CollectionValue<C>[], fail: CollectionValue<C>[]];
export function partition<C extends Collection>(
	collection: C,
	predicate: CollectionCallback<C, unknown>,
): [pass: CollectionValue<C>[], fail: CollectionValue<C>[]] {
	assertFunction(predicate, "predicate");
	const fn = predicate as Callback;
	const pass: unknown[] = [];
	const fail: unknown[] = [];
	eachEntry(collection, (value, key) => {
		(fn(value, key, collection) ? pass : fail).push(value);
	});
	return [pass, fail] as [CollectionValue<C>[], CollectionValue<C>[]];
}

/**
 * `'asc'` or `'desc'`: the sort direction for a key in {@link orderBy}.
 * @example
 * ```ts
 * const direction: SortOrder = "desc";
 * orderBy([1, 3, 2], [(n) => n], [direction]); // [3, 2, 1]
 * ```
 */
export type SortOrder = "asc" | "desc";

function directionsOf(
	keyCount: number,
	orders: readonly unknown[],
): (1 | -1)[] {
	if (!Array.isArray(orders))
		throw new TypeError("orders must be an array of sort orders");
	const orderCount = orders.length;
	if (orderCount > keyCount)
		throw new TypeError(
			`${orderCount} sort orders given for ${keyCount} key functions`,
		);
	const directions: (1 | -1)[] = [];
	for (let i = 0; i < orderCount; i++) {
		const order = orders[i];
		if (order !== "asc" && order !== "desc")
			throw new TypeError(`unknown sort order ${String(order)}`);
		directions.push(order === "desc" ? -1 : 1);
	}
	return directions;
}

function sortEntries(
	collection: unknown,
	keyFns: readonly unknown[],
	orders: readonly unknown[],
): unknown[] {
	const keyCount = keyFns.length;
	const directions = directionsOf(keyCount, orders);
	const keysOf: Callback[] = [];
	for (let i = 0; i < keyCount; i++) {
		const fn = keyFns[i];
		assertFunction(fn, "keyOf");
		keysOf.push(fn as Callback);
	}
	const kinds: (KeyKind | undefined)[] = [];
	const rows: { value: unknown; keys: SortKey[] }[] = [];
	eachEntry(collection, (value, key) => {
		const keys = new Array<SortKey>(keysOf.length);
		for (let i = 0; i < keyCount; i++) {
			const fn = keysOf[i];
			const k = fn(value, key, collection);
			if (k != null) {
				const kind = keyKind(k);
				if (kinds[i] === undefined) kinds[i] = kind;
				else if (kinds[i] !== kind)
					throw new TypeError("cannot order a string key against a number key");
			}
			keys[i] = k as SortKey;
		}
		rows.push({ value, keys });
	});
	rows.sort((x, y) => {
		for (let i = 0; i < keyCount; i++) {
			// Each column was validated above. Nullish keys always sort last.
			const a = x.keys[i];
			const b = y.keys[i];
			if (a == null) {
				if (b != null) return 1;
			} else if (b == null) return -1;
			else if (a < b) return i < directions.length ? -directions[i] : -1;
			else if (a > b) return i < directions.length ? directions[i] : 1;
		}
		return 0;
	});
	return rows.map((row) => row.value);
}

/**
 * The values of `collection` sorted in ascending order by the keys returned by `keyOf`, using the
 * default key order: numbers and bigints by value, strings by UTF-16 code units, `null` and
 * `undefined` last. The sort is stable, and multiple key functions break ties in turn.
 * @param collection The collection to sort.
 * @param keyOf One key function, or a list of them.
 * @returns A new sorted array.
 * @throws {RangeError} when a key is `NaN`.
 * @throws {TypeError} when a callback is missing or not a function, or when a key is a string
 *   compared against a number or has an unsupported type.
 * @example
 * ```ts
 * sortBy([{ n: 2 }, { n: 1 }], (row) => row.n); // [{ n: 1 }, { n: 2 }]
 * ```
 */
export function sortBy<C extends Collection>(
	collection: C,
	keyOf:
		| CollectionCallback<C, SortKey>
		| readonly CollectionCallback<C, SortKey>[],
): CollectionValue<C>[] {
	const fns: readonly unknown[] = Array.isArray(keyOf) ? keyOf : [keyOf];
	return sortEntries(collection, fns, []) as CollectionValue<C>[];
}

/**
 * {@link sortBy} with a direction per key: `orders[i]` is `'asc'` (the default) or `'desc'` for
 * `keyOf[i]`. `null` and `undefined` keys stay last in either direction.
 * @param collection The collection to sort.
 * @param keyOf The key functions, in priority order.
 * @param orders The direction of each key.
 * @returns A new sorted array.
 * @throws {TypeError} when `keyOf` or `orders` is not an array, an order is unknown, there are
 *   more orders than key functions, or a callback or key is invalid under {@link sortBy}.
 * @throws {RangeError} when a key is `NaN`.
 * @example
 * ```ts
 * const users = [
 * 	{ name: "b", age: 1 },
 * 	{ name: "a", age: 2 },
 * 	{ name: "b", age: 3 },
 * ];
 * orderBy(users, [(u) => u.name, (u) => u.age], ["asc", "desc"]);
 * // [{ name: "a", age: 2 }, { name: "b", age: 3 }, { name: "b", age: 1 }]
 * ```
 */
export function orderBy<C extends Collection>(
	collection: C,
	keyOf: readonly CollectionCallback<C, SortKey>[],
	orders: readonly SortOrder[] = [],
): CollectionValue<C>[] {
	if (!Array.isArray(keyOf))
		throw new TypeError("keyOf must be an array of key functions");
	return sortEntries(collection, keyOf, orders) as CollectionValue<C>[];
}

function extremum(
	collection: unknown,
	keyOf: Callback,
	direction: 1 | -1,
): unknown {
	assertFunction(keyOf, "keyOf");
	let best: unknown;
	let bestKey: unknown;
	eachEntry(collection, (value, key) => {
		const k = keyOf(value, key, collection);
		if (k == null) return;
		keyKind(k);
		if (bestKey === undefined || compareKeys(k, bestKey, direction) < 0) {
			best = value;
			bestKey = k;
		}
	});
	return best;
}

/**
 * The value in `collection` with the smallest key, using the default key order (the first on a
 * tie). Entries whose key is `null` or `undefined` are skipped.
 * @param collection The collection to search.
 * @param keyOf Returns the key of one entry.
 * @returns The value found, or `undefined` when no entry has a key.
 * @throws {RangeError} for a `NaN` key; {@link sortBy} lists the `TypeError` cases.
 * @example
 * ```ts
 * minBy([{ n: 2 }, { n: 1 }], (row) => row.n); // { n: 1 }
 * ```
 */
export function minBy<C extends Collection>(
	collection: C,
	keyOf: CollectionCallback<C, SortKey>,
): CollectionValue<C> | undefined {
	return extremum(collection, keyOf as Callback, 1) as
		| CollectionValue<C>
		| undefined;
}

/**
 * The value in `collection` with the largest key, using the default key order (the first on a
 * tie). Entries whose key is `null` or `undefined` are skipped.
 * @param collection The collection to search.
 * @param keyOf Returns the key of one entry.
 * @returns The value found, or `undefined` when no entry has a key.
 * @throws {RangeError} for a `NaN` key; {@link sortBy} lists the `TypeError` cases.
 * @example
 * ```ts
 * maxBy({ a: 3, b: 7 }, (n) => n); // 7
 * ```
 */
export function maxBy<C extends Collection>(
	collection: C,
	keyOf: CollectionCallback<C, SortKey>,
): CollectionValue<C> | undefined {
	return extremum(collection, keyOf as Callback, -1) as
		| CollectionValue<C>
		| undefined;
}

function eachNumber<C extends Collection>(
	collection: C,
	valueOf: CollectionCallback<C, number>,
	visit: (value: number) => void,
): void {
	assertFunction(valueOf, "valueOf");
	const fn = valueOf as Callback;
	eachEntry(collection, (value, key) => {
		const n = fn(value, key, collection);
		if (typeof n !== "number")
			throw new TypeError(`expected a number, got ${typeof n}`);
		visit(n);
	});
}

/**
 * The left-to-right sum of the numbers returned by `valueOf` for the entries of `collection`,
 * or `0` when empty.
 * @param collection The collection to add up.
 * @param valueOf Returns the number of one entry.
 * @returns The sum.
 * @throws {TypeError} when `valueOf` is not a function or returns anything but a number.
 * @example
 * ```ts
 * sumBy([{ n: 4 }, { n: 2 }], (row) => row.n); // 6
 * ```
 */
export function sumBy<C extends Collection>(
	collection: C,
	valueOf: CollectionCallback<C, number>,
): number {
	let sum = 0;
	eachNumber(collection, valueOf, (n) => {
		sum += n;
	});
	return sum;
}

/**
 * The mean of the numbers returned by `valueOf` for the entries of `collection`, or `NaN` when
 * empty.
 * @param collection The collection to average.
 * @param valueOf Returns the number of one entry.
 * @returns The mean.
 * @throws {TypeError} when `valueOf` is not a function or returns anything but a number.
 * @example
 * ```ts
 * meanBy([{ n: 4 }, { n: 2 }], (row) => row.n); // 3
 * ```
 */
export function meanBy<C extends Collection>(
	collection: C,
	valueOf: CollectionCallback<C, number>,
): number {
	const average = new Mean();
	eachNumber(collection, valueOf, (n) => average.add(n));
	return average.value();
}
