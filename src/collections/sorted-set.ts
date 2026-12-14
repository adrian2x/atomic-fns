import { assertFunction } from "../function/shared.ts";
import { createSetMap, insertIfAbsent, type SortedMap } from "./sorted-map.ts";

/**
 * A set whose values stay sorted, backed by the same B+ tree as {@link SortedMap}. It has `Set`'s
 * core method names (`has`, `add`, `delete`, `keys`, ...), so it can be passed to `Set`'s ES2025
 * set algebra (`union`, `intersection`, ...), though it has none of those methods itself. It
 * iterates in order and adds `first`, `last`, `lower`, `higher`, `floor`, `ceiling`, `at`, `rank`
 * in O(log n), and range queries in O(log n + k) for k values. `clone` takes O(1) and `removeRange`
 * takes O(log n). Calling `add` with a value that the comparator treats as equal keeps the existing
 * value. The set treats `-0` as `+0` for storage and all comparisons. With the default comparator,
 * values are numbers, bigints or strings: `NaN` throws `RangeError`, and `null`, `undefined` and
 * other values throw `TypeError`. Pass a comparator to order them.
 *
 * The comparator is called without a receiver. It must be pure, return finite numbers, and
 * return 0 when a value is compared with itself.
 * On an empty set, point lookups validate the probe by comparing it with itself. Ordered lookups
 * also apply when native `Set` methods call this set's `has` method. For example,
 * `new Set(['x']).isSubsetOf(new SortedSet([1]))` throws `TypeError`.
 *
 * @example
 * ```ts
 * const ids = new SortedSet([30, 10, 20, 10]);
 * [...ids]; // [10, 20, 30]
 * ids.higher(10); // 20
 * ids.rank(25); // 2
 * ```
 */
export class SortedSet<T = unknown> {
	#map: SortedMap<T, true>;

	/**
	 * Create a set holding `values`; when values repeat, the first one seen is kept.
	 * @param values Initial values. `null` means none, as for `Set`.
	 * @param compareFn Comparator. Defaults to the primitive order (numbers, bigints and strings).
	 * @throws {TypeError} when `values` is not iterable or the comparator cannot order a value.
	 * @throws {RangeError} when `values` is a huge sparse array, or holds `NaN` under the default
	 * comparator.
	 */
	constructor(
		values?: Iterable<T> | null,
		compareFn?: ((a: T, b: T) => number) | null,
	) {
		this.#map = createSetMap(values, compareFn);
	}

	/** The number of values. */
	get size(): number {
		return this.#map.size;
	}

	/** `'SortedSet'`, for `Object.prototype.toString`. */
	get [Symbol.toStringTag](): string {
		return "SortedSet";
	}

	/**
	 * Insert `value` unless an equal value is present. O(log n).
	 * @returns `this`
	 * @throws {TypeError} when the comparator cannot order `value`; the set is unchanged.
	 */
	add(value: T): this {
		insertIfAbsent(this.#map, value, true);
		return this;
	}

	/** Whether a value equal to `value` is present. O(log n). */
	has(value: T): boolean {
		return this.#map.has(value);
	}

	/**
	 * Remove the value equal to `value`. O(log n).
	 * @returns Whether it was present.
	 */
	delete(value: T): boolean {
		return this.#map.delete(value);
	}

	/** Remove every value. */
	clear(): void {
		this.#map.clear();
	}

	/** The smallest value, or `undefined` when empty. */
	first(): T | undefined {
		return this.#map.firstKey();
	}

	/** The largest value, or `undefined` when empty. */
	last(): T | undefined {
		return this.#map.lastKey();
	}

	/** The greatest value below `value`, or `undefined`. */
	lower(value: T): T | undefined {
		return this.#map.lower(value)?.[0];
	}

	/** The least value above `value`, or `undefined`. */
	higher(value: T): T | undefined {
		return this.#map.higher(value)?.[0];
	}

	/** The greatest value at or below `value`, or `undefined`. */
	floor(value: T): T | undefined {
		return this.#map.floor(value)?.[0];
	}

	/** The least value at or above `value`, or `undefined`. */
	ceiling(value: T): T | undefined {
		return this.#map.ceiling(value)?.[0];
	}

	/**
	 * The value at `index` in order (following `Array.prototype.at` rules), or `undefined` if out of
	 * range. O(log n).
	 */
	at(index: number): T | undefined {
		return this.#map.at(index)?.[0];
	}

	/**
	 * The number of values that sort before `value`: its index when present, or where it would go
	 * otherwise. O(log n).
	 * @throws {TypeError} when the comparator cannot order `value`.
	 */
	rank(value: T): number {
		return this.#map.rank(value);
	}

	/**
	 * The values in `[from, to)` (or `[from, to]` with `inclusiveEnd`), in order.
	 * @param options `inclusiveEnd` includes `to` (default false); `limit` caps how many values are
	 * collected (a non-negative integer or `Infinity`, the default).
	 * @throws {TypeError} when `options` is neither `undefined` nor an object, `limit` is not a
	 * number, or the comparator cannot order `from` or `to`.
	 * @throws {RangeError} when `limit` is a number but not a non-negative integer or `Infinity`.
	 * @example
	 * ```ts
	 * new SortedSet([1, 2, 3, 4]).valuesBetween(2, 4); // [2, 3]
	 * ```
	 */
	valuesBetween(
		from: T,
		to: T,
		options?: { inclusiveEnd?: boolean; limit?: number },
	): T[] {
		return this.#map.entriesBetween(from, to, options).map(([v]) => v);
	}

	/**
	 * Remove values in `[from, to)`, including `to` only when `inclusiveEnd` is true.
	 * All comparisons complete before the tree edit. If the comparator throws or changes this set
	 * during a comparison, removal aborts and any writes by the comparator remain. O(log n).
	 * @returns The number of values removed.
	 * @throws {TypeError} when options are invalid or the comparator cannot order the bounds,
	 * including `NaN` against a nonnumeric value in default order, or when the comparator changes
	 * this set while finding the range.
	 * @throws {RangeError} when the default comparator compares `NaN` with a number or bigint.
	 * @example
	 * ```ts
	 * const ids = new SortedSet([1, 2, 3]);
	 * ids.removeRange(1, 3); // 2
	 * [...ids]; // [3]
	 * ```
	 */
	removeRange(from: T, to: T, options?: { inclusiveEnd?: boolean }): number {
		return this.#map.removeRange(from, to, options);
	}

	/**
	 * Make an independent `SortedSet` with the same values and comparator in O(1).
	 * The sets share tree nodes until either writes.
	 * @example
	 * ```ts
	 * const ids = new SortedSet([1, 2]);
	 * const copy = ids.clone();
	 * ids.delete(1);
	 * [...copy]; // [1, 2]
	 * ```
	 */
	clone(): SortedSet<T> {
		const copy = new SortedSet<T>();
		copy.#map = this.#map.clone();
		return copy;
	}

	/** The values, largest first. */
	valuesDescending(): IteratorObject<T> {
		return this.#map.entriesDescending().map(([v]) => v);
	}

	/** The values, in order. */
	values(): IteratorObject<T> {
		return this.#map.keys();
	}

	/** The values, in order, as `Set.prototype.keys` gives them. */
	keys(): IteratorObject<T> {
		return this.#map.keys();
	}

	/** `[value, value]` pairs, in order, as `Set.prototype.entries` gives them. */
	entries(): IteratorObject<[T, T]> {
		return this.#map.keys().map((v): [T, T] => [v, v]);
	}

	/** Call `callback(value, value, set)` for each value, in order. */
	forEach(
		callback: (value: T, key: T, set: this) => void,
		thisArg?: unknown,
	): void {
		assertFunction(callback, "callback");
		for (const v of this.values())
			Reflect.apply(callback, thisArg, [v, v, this]);
	}

	/** Same as {@link values}. */
	[Symbol.iterator](): IteratorObject<T> {
		return this.values();
	}
}
