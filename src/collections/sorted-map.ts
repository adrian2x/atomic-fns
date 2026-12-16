import { assertFunction } from "../function/shared.ts";
import { type Comparator, defaultCompare } from "../internal/compare.ts";
import { arrayFromIterableMap } from "./internal/iterable.ts";

const NODE_CAPACITY = 64;
const MIN_FILL = 32;

interface LeafNode<K, V> {
	readonly kind: "leaf";
	owner: object;
	keys: K[];
	values: V[] | undefined;
}

interface BranchNode<K, V> {
	readonly kind: "branch";
	owner: object;
	children: TreeNode<K, V>[];
	maxKeys: K[];
	total: number;
}

type TreeNode<K, V> = LeafNode<K, V> | BranchNode<K, V>;

interface PathFrame<K, V> {
	node: BranchNode<K, V>;
	index: number;
}

/** A key position in a leaf, with the branch frames that lead to it from the root. */
interface Cursor<K, V> {
	branches: PathFrame<K, V>[];
	leaf: LeafNode<K, V>;
	index: number;
}

/** Where a seek lands: at or past `key` in the walk's direction, or strictly past it when `exclusive`. */
interface SeekStart<K> {
	key: K;
	exclusive: boolean;
}

/** The step through key positions. */
type Direction = 1 | -1;
const ASCENDING: Direction = 1;
const DESCENDING: Direction = -1;

function keyCountUnder<K, V>(n: TreeNode<K, V>): number {
	return n.kind === "leaf" ? n.keys.length : n.total;
}

function itemCount<K, V>(n: TreeNode<K, V>): number {
	return n.kind === "leaf" ? n.keys.length : n.children.length;
}

/** The largest key under `n`. Only an empty root leaf has no key, and it is never queried. */
function lastKeyOf<K, V>(n: TreeNode<K, V>): K {
	return n.kind === "leaf"
		? n.keys[n.keys.length - 1]
		: n.maxKeys[n.maxKeys.length - 1];
}

function emptyLeaf<K, V>(owner: object, keyOnly: boolean): LeafNode<K, V> {
	return { kind: "leaf", owner, keys: [], values: keyOnly ? undefined : [] };
}

function valueAt<K, V>(leaf: LeafNode<K, V>, index: number): V {
	return leaf.values === undefined ? (true as V) : leaf.values[index];
}

function isNonPrimitive(value: unknown): value is object {
	return Object(value) === value;
}

function assertOptions(options: unknown): void {
	if (options !== undefined && !isNonPrimitive(options)) {
		throw new TypeError("options must be an object");
	}
}

function positiveZero<K>(key: K): K {
	return key === 0 ? (0 as K) : key;
}

/** Columns rather than `[key, value]` pairs, since a bulk load holds every item at once. */
function readEntries<K, V>(
	entries: Iterable<readonly [K, V]>,
): { keys: K[]; values: V[] } {
	const values: V[] = [];
	const keys = arrayFromIterableMap(entries, (entry): K => {
		if (!isNonPrimitive(entry))
			throw new TypeError("entries must be [key, value] pairs");
		const pair = entry as readonly [K, V];
		values.push(pair[1]);
		return positiveZero(pair[0]);
	});
	return { keys, values };
}

function resolveLimit(limit: number | undefined): number {
	if (limit === undefined || limit === Infinity) return Infinity;
	if (typeof limit !== "number") throw new TypeError("limit must be a number");
	if (!Number.isInteger(limit) || limit < 0) {
		throw new RangeError("limit must be a non-negative integer or Infinity");
	}
	return limit;
}

/** Assigned in the `SortedMap` static block, the only code with access to its private state. */
export let createSetMap: <T>(
	values?: Iterable<T> | null,
	compareFn?: Comparator<T> | null,
) => SortedMap<T, true>;

/** Assigned in the `SortedMap` static block, the only code with access to its private state. */
export let insertIfAbsent: <K, V>(
	map: SortedMap<K, V>,
	key: K,
	value: V,
) => boolean;

/**
 * A map that keeps its keys sorted, backed by a copy-on-write B+ tree with subtree counts. It uses
 * `Map`'s method names and iterates in key order. It also provides order queries (`firstKey`,
 * `lastKey`, `lower`, `higher`, `floor`, `ceiling`), position queries (`at`, `rank`) and range
 * operations (`range`, `entriesBetween`, `updateRange`, `removeRange`). It clones in O(1) by sharing
 * nodes until either map writes. Keys the comparator considers equal are treated as the
 * same key, and `-0` is stored as `+0`, as in `Map`. With the default comparator, keys are
 * numbers, bigints or strings: `NaN` throws `RangeError`, while `null`, `undefined` and other
 * values throw `TypeError`. Pass a comparator to order them.
 *
 * Point queries take O(log n). On an unchanged map, `range` and `entriesBetween` take O(log n + k)
 * for k entries. `updateRange` takes O(k log n) for k visited entries in a nonempty range.
 * `removeRange` takes O(log n) by dropping whole subtrees between its boundary keys.
 *
 * The comparator is called without a receiver. It must be pure, return a finite number for every
 * pair, and return 0 when comparing a key with itself. A non-finite result or a nonzero
 * self-comparison throws `TypeError`. Subtracting numbers fails for
 * `Infinity` and `NaN` keys (`Infinity - x` is not finite); the default comparator handles every
 * number except `NaN`.
 *
 * Under a strict total order, modifying the map while iterating never repeats a key: after a
 * structural change, the cursor re-seeks to the key following the last one yielded. Iteration ends
 * unless the loop keeps inserting keys ahead of the cursor, as with `Map`.
 *
 * @example
 * ```ts
 * const scores = new SortedMap([
 * 	["carol", 7],
 * 	["alice", 9],
 * ]);
 * scores.set("bob", 8);
 * [...scores.keys()]; // ["alice", "bob", "carol"]
 * scores.at(-1); // ["carol", 7]
 * scores.rank("bob"); // 1
 * ```
 */
export class SortedMap<K = unknown, V = unknown> {
	#root: TreeNode<K, V>;
	#size = 0;
	readonly #compareFn: Comparator<K>;
	#token: object = {};
	#version = 0;
	#keyOnly = false;

	static {
		createSetMap = <T>(
			values?: Iterable<T> | null,
			compareFn?: Comparator<T> | null,
		) => {
			const map = new SortedMap<T, true>(undefined, compareFn);
			map.#keyOnly = true;
			map.#root = emptyLeaf(map.#token, map.#keyOnly);
			if (values != null) {
				const keys = arrayFromIterableMap<T>(values, (key) =>
					positiveZero(key as T),
				);
				map.#bulkLoad(keys, undefined);
			}
			return map;
		};
		insertIfAbsent = (map, key, value) => map.#set(key, value, "keep");
	}

	/**
	 * Create a map from `entries`. Sorted input loads in linear time; for duplicate keys, the last
	 * entry wins, as in `Map`.
	 * @param entries Initial `[key, value]` pairs. `null` means none, as for `Map`.
	 * @param compareFn Key comparator. Defaults to the primitive order (numbers, bigints and strings).
	 * @throws {TypeError} when `entries` is not iterable, contains a value that is not an entry, or
	 * the comparator cannot order a key.
	 */
	constructor(
		entries?: Iterable<readonly [K, V]> | null,
		compareFn?: ((a: K, b: K) => number) | null,
	) {
		this.#compareFn = compareFn ?? defaultCompare;
		if (typeof this.#compareFn !== "function") {
			throw new TypeError("comparator must be a function");
		}
		this.#root = emptyLeaf(this.#token, this.#keyOnly);
		if (entries != null) {
			const { keys, values } = readEntries(entries);
			this.#bulkLoad(keys, values);
		}
	}

	/** The number of entries. */
	get size(): number {
		return this.#size;
	}

	/** `'SortedMap'`, for `Object.prototype.toString`. */
	get [Symbol.toStringTag](): string {
		return "SortedMap";
	}

	/** Remove every entry. */
	clear(): void {
		this.#root = emptyLeaf(this.#token, this.#keyOnly);
		this.#size = 0;
		this.#version++;
	}

	/** The value for `key`, or `undefined` when it is absent. O(log n). */
	get(key: K): V | undefined {
		this.#validateEmptyProbe(key);
		const { leaf, pos, found } = this.#locate(key);
		return found ? valueAt(leaf, pos) : undefined;
	}

	/**
	 * Insert or replace `key`. Replacing also stores the new key object. O(log n).
	 * @returns `this`
	 * @throws {TypeError} when the comparator cannot order `key`; the map is unchanged.
	 */
	set(key: K, value: V): this {
		this.#set(key, value, "replace");
		return this;
	}

	#set(key: K, value: V, onExisting: "replace" | "keep"): boolean {
		key = positiveZero(key);
		const path: PathFrame<K, V>[] = [];
		const { leaf, pos, found } = this.#locate(key, path);
		if (found && onExisting === "keep") return false;
		this.#assertReflexive(key);
		const ownedLeaf = this.#ownPath(path, leaf);
		if (found) {
			ownedLeaf.keys[pos] = key;
			if (ownedLeaf.values !== undefined) ownedLeaf.values[pos] = value;
			this.#refreshSeparators(path);
		} else {
			ownedLeaf.keys.splice(pos, 0, key);
			ownedLeaf.values?.splice(pos, 0, value);
			this.#size++;
			for (const frame of path) frame.node.total++;
			this.#refreshSeparators(path);
			this.#splitOverfull(path, ownedLeaf);
		}
		this.#version++;
		return !found;
	}

	/** Whether `key` is present. O(log n). */
	has(key: K): boolean {
		this.#validateEmptyProbe(key);
		return this.#locate(key).found;
	}

	/**
	 * Remove `key`. O(log n).
	 * @returns Whether it was present.
	 */
	delete(key: K): boolean {
		this.#validateEmptyProbe(key);
		const path: PathFrame<K, V>[] = [];
		const { leaf, pos, found } = this.#locate(key, path);
		if (!found) return false;
		const ownedLeaf = this.#ownPath(path, leaf);
		ownedLeaf.keys.splice(pos, 1);
		ownedLeaf.values?.splice(pos, 1);
		this.#size--;
		for (const frame of path) frame.node.total--;
		this.#refreshSeparators(path);
		this.#mergeUnderfull(path, ownedLeaf);
		this.#version++;
		return true;
	}

	/**
	 * The entry at `index` in key order, following `Array.prototype.at` rules (negative indices count
	 * from the end), or `undefined` if out of range. O(log n), with no comparator calls.
	 */
	at(index: number): [K, V] | undefined {
		let i = Math.trunc(index) || 0;
		if (i < 0) i += this.#size;
		if (i < 0 || i >= this.#size) return undefined;
		let node = this.#root;
		while (node.kind === "branch") {
			let c = 0;
			while (i >= keyCountUnder(node.children[c])) {
				i -= keyCountUnder(node.children[c]);
				c++;
			}
			node = node.children[c];
		}
		return [node.keys[i], valueAt(node, i)];
	}

	/**
	 * `[key, value]` pairs in ascending key order.
	 * @param lowestKey Start at the first key at or above it. Omitted (or `undefined`) means the
	 * first key.
	 */
	entries(lowestKey?: K): IteratorObject<[K, V]> {
		const start =
			lowestKey === undefined
				? undefined
				: { key: lowestKey, exclusive: false };
		return this.#walk(ASCENDING, start);
	}

	/**
	 * `[key, value]` pairs in descending key order.
	 * @param highestKey Start at the last key at or below it. Omitted (or `undefined`) means the last
	 * key.
	 */
	entriesDescending(highestKey?: K): IteratorObject<[K, V]> {
		const start =
			highestKey === undefined
				? undefined
				: { key: highestKey, exclusive: false };
		return this.#walk(DESCENDING, start);
	}

	/** The keys, in order. */
	keys(): IteratorObject<K> {
		return this.entries().map(([k]) => k);
	}

	/** The values, in key order. */
	values(): IteratorObject<V> {
		return this.entries().map(([, v]) => v);
	}

	/** Call `callback(value, key, map)` for each entry, in key order. */
	forEach(
		callback: (value: V, key: K, map: this) => void,
		thisArg?: unknown,
	): void {
		assertFunction(callback, "callback");
		for (const [k, v] of this.entries())
			Reflect.apply(callback, thisArg, [v, k, this]);
	}

	/** `[key, value]` pairs, in key order. */
	[Symbol.iterator](): IteratorObject<[K, V]> {
		return this.entries();
	}

	/**
	 * The number of keys that sort before `key`: its index when present, or where it would go
	 * otherwise. O(log n).
	 * @throws {TypeError} when the comparator cannot order `key`.
	 */
	rank(key: K): number {
		return this.#rankBound(key, false);
	}

	#rankBound(key: K, afterEqual: boolean, version?: number): number {
		this.#validateEmptyProbe(key);
		if (version !== undefined) this.#assertRemoveRangeVersion(version);
		let before = 0;
		let node = this.#root;
		while (node.kind === "branch") {
			const index = this.#bound(node.maxKeys, key, afterEqual, version);
			if (index >= node.children.length) return before + node.total;
			for (let i = 0; i < index; i++) before += keyCountUnder(node.children[i]);
			node = node.children[index];
		}
		return before + this.#bound(node.keys, key, afterEqual, version);
	}

	/**
	 * The upper bound with `afterEqual`, else the lower bound. With `version`, each comparison is
	 * followed by the `removeRange` mutation check, kept apart so `get`, `set` and `has` skip it.
	 */
	#bound(
		keys: readonly K[],
		key: K,
		afterEqual: boolean,
		version: number | undefined,
	): number {
		if (version === undefined)
			return afterEqual
				? this.#upperBound(keys, key)
				: this.#lowerBound(keys, key);
		let lo = 0;
		let hi = keys.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			const order = this.#cmp(keys[mid], key);
			this.#assertRemoveRangeVersion(version);
			if (afterEqual ? order <= 0 : order < 0) lo = mid + 1;
			else hi = mid;
		}
		return lo;
	}

	/** The smallest key, or `undefined` when empty. */
	firstKey(): K | undefined {
		let n = this.#root;
		while (n.kind === "branch") n = n.children[0];
		return n.keys[0];
	}

	/** The largest key, or `undefined` when empty. */
	lastKey(): K | undefined {
		let n = this.#root;
		while (n.kind === "branch") n = n.children[n.children.length - 1];
		return n.keys.at(-1);
	}

	/** The entry with the least key above `key`, or `undefined`. */
	higher(key: K): [K, V] | undefined {
		return this.#entryAt(this.#seek(ASCENDING, { key, exclusive: true }));
	}

	/** The entry with the greatest key below `key`, or `undefined`. */
	lower(key: K): [K, V] | undefined {
		return this.#entryAt(this.#seek(DESCENDING, { key, exclusive: true }));
	}

	/** The entry with the least key at or above `key`, or `undefined`. */
	ceiling(key: K): [K, V] | undefined {
		return this.#entryAt(this.#seek(ASCENDING, { key, exclusive: false }));
	}

	/** The entry with the greatest key at or below `key`, or `undefined`. */
	floor(key: K): [K, V] | undefined {
		return this.#entryAt(this.#seek(DESCENDING, { key, exclusive: false }));
	}

	/**
	 * Iterate lazily over entries in `[from, to)`. Bounds stay in comparator order even in
	 * reverse. O(log n + k) for k entries on an unchanged map.
	 * @param options `inclusiveStart` defaults to true, `inclusiveEnd` and `reverse` to false.
	 * Each flag keeps its default unless it is a boolean. `limit` caps the number of entries
	 * in traversal order (default `Infinity`).
	 * @throws {TypeError} when options are invalid, `limit` is not a number or the comparator
	 * cannot order the bounds, including `NaN` against a nonnumeric value in default order.
	 * @throws {RangeError} when the default comparator compares `NaN` with a number or bigint,
	 * or when a numeric limit is neither a non-negative integer nor `Infinity`.
	 * @example
	 * ```ts
	 * const map = new SortedMap([
	 * 	[1, "a"],
	 * 	[2, "b"],
	 * 	[3, "c"],
	 * ]);
	 * map
	 * 	.range(1, 3, { reverse: true })
	 * 	.map(([key]) => key)
	 * 	.toArray(); // [2, 1]
	 * ```
	 */
	range(
		from: K,
		to: K,
		options?: {
			inclusiveStart?: boolean;
			inclusiveEnd?: boolean;
			reverse?: boolean;
			limit?: number;
		},
	): IteratorObject<[K, V]> {
		const limit = this.#rangeLimit(from, to, options);
		if (limit === 0) return [][Symbol.iterator]();
		const { inclusiveStart, inclusiveEnd, reverse } = options ?? {};
		if (this.#cmp(from, to) > 0) return [][Symbol.iterator]();
		return this.#walkBetween(from, to, {
			inclusiveStart: inclusiveStart !== false,
			inclusiveEnd: inclusiveEnd === true,
			reverse: reverse === true,
		}).take(limit);
	}

	/**
	 * The entries with keys in `[from, to)` (or `[from, to]` with `inclusiveEnd`), in key order.
	 * @param options `inclusiveEnd` includes `to` (default false); `limit` caps how many entries are
	 * collected (a non-negative integer or `Infinity`, the default).
	 * @throws {TypeError} when `limit` is not a number.
	 * @throws {RangeError} when `limit` is a number but not a non-negative integer or
	 * `Infinity`.
	 * @example
	 * ```ts
	 * new SortedMap([
	 * 	[1, "a"],
	 * 	[2, "b"],
	 * 	[3, "c"],
	 * ]).entriesBetween(1, 3); // [[1, "a"], [2, "b"]]
	 * ```
	 */
	entriesBetween(
		from: K,
		to: K,
		options?: { inclusiveEnd?: boolean; limit?: number },
	): [K, V][] {
		const limit = this.#rangeLimit(from, to, options);
		if (limit === 0) return [];
		const out: [K, V][] = [];
		const range = this.#range(from, to, {
			inclusiveEnd: options?.inclusiveEnd === true,
		});
		for (const entry of range) {
			out.push(entry);
			if (out.length >= limit) break;
		}
		return out;
	}

	/**
	 * Visit the entries with keys in `[from, to)` (or `[from, to]` with `inclusiveEnd`) in key order,
	 * and change them in one atomic step: if `update` or the comparator throws, the map is left
	 * unchanged. `update(value, key, map)` returns `{ replace: value }`, `{ remove: true }`,
	 * `{ stop: true }` or `null`/`undefined` to leave the entry alone; `stop: true` on either of the
	 * first two ends after this entry.
	 * @returns The number of entries visited.
	 * @throws {TypeError} when `update` returns a primitive, an object with none of `replace`,
	 * `remove` and `stop`, or an object with both `replace` and a truthy `remove`.
	 * @example
	 * ```ts
	 * const stock = new SortedMap([
	 * 	["apple", 3],
	 * 	["pear", 0],
	 * ]);
	 * stock.updateRange("a", "z", (n) =>
	 * 	n === 0 ? { remove: true } : { replace: n - 1 },
	 * );
	 * [...stock]; // [["apple", 2]]
	 * ```
	 */
	updateRange(
		from: K,
		to: K,
		update: (
			value: V,
			key: K,
			map: this,
		) =>
			| { replace: V; stop?: true }
			| { remove: true; stop?: true }
			| { stop: true }
			| null
			| undefined,
		options?: { inclusiveEnd?: boolean },
	): number {
		assertOptions(options);
		const range = this.#range(from, to, {
			inclusiveEnd: options?.inclusiveEnd === true,
		});
		let next = range.next();
		// An empty range writes nothing, so it keeps the copy-on-write token and later writes in place.
		if (next.done === true) return 0;
		return this.#atomic(() => {
			let visited = 0;
			for (; next.done !== true; next = range.next()) {
				const [k, v] = next.value;
				visited++;
				const r = update(v, k, this);
				if (r == null) continue;
				if (!isNonPrimitive(r)) {
					throw new TypeError(
						"update must return an object, null or undefined",
					);
				}
				if (!("replace" in r || "remove" in r || "stop" in r)) {
					throw new TypeError(
						"update must return { replace }, { remove } or { stop }",
					);
				}
				const remove = "remove" in r && r.remove;
				if (remove && "replace" in r) {
					throw new TypeError("an update cannot both replace and remove");
				}
				if (remove) this.delete(k);
				else if ("replace" in r) this.set(k, r.replace);
				if ("stop" in r && r.stop) break;
			}
			return visited;
		});
	}

	/**
	 * Remove the entries with keys in `[from, to)` (or `[from, to]` with `inclusiveEnd`) in one
	 * atomic step. All comparisons complete before the tree edit. If the comparator throws or
	 * changes this map during a comparison, removal aborts and any writes by the comparator remain.
	 * O(log n).
	 * This method edits the tree directly. Subclasses should override `removeRange` to customize it.
	 * @returns The number of entries removed.
	 * @throws {TypeError} when the comparator changes this map while finding the range.
	 * @example
	 * ```ts
	 * const log = new SortedMap([
	 * 	[1, "a"],
	 * 	[5, "b"],
	 * 	[9, "c"],
	 * ]);
	 * log.removeRange(0, 5, { inclusiveEnd: true }); // 2
	 * ```
	 */
	removeRange(from: K, to: K, options?: { inclusiveEnd?: boolean }): number {
		assertOptions(options);
		const inclusiveEnd = options?.inclusiveEnd === true;
		const version = this.#version;
		const order = this.#cmp(from, to);
		this.#assertRemoveRangeVersion(version);
		if (order > 0) return 0;
		const start = this.#rankBound(from, false, version);
		if (start === this.#size) return 0;
		const end = this.#rankBound(to, inclusiveEnd, version);
		if (start >= end) return 0;

		// All comparisons have finished. The edit uses only subtree sizes.
		const removed = end - start;
		let root =
			removed === this.#size
				? emptyLeaf<K, V>(this.#token, this.#keyOnly)
				: this.#removeRanks(this.#root, start, end);
		while (root.kind === "branch" && root.children.length === 1)
			root = root.children[0];
		this.#root = root;
		this.#size -= removed;
		this.#version++;
		return removed;
	}

	#assertRemoveRangeVersion(version: number): void {
		if (this.#version !== version) {
			throw new TypeError(
				"comparator must not mutate the collection during removeRange",
			);
		}
	}

	/**
	 * An O(1) copy: the two maps share nodes until either one writes, copying only the path it
	 * changes. The copy keeps the class and comparator.
	 * @throws {TypeError} when the constructed copy does not have this map's comparator (for example,
	 * because a subclass constructor does not pass `compareFn` to `SortedMap`).
	 */
	clone(): this {
		const copy = Reflect.construct(this.constructor, [
			undefined,
			this.#compareFn,
		]) as this;
		if (copy.#compareFn !== this.#compareFn) {
			throw new TypeError(
				"clone needs the constructor to pass (entries, compareFn) on to SortedMap",
			);
		}
		copy.#root = this.#root;
		copy.#size = this.#size;
		copy.#keyOnly = this.#keyOnly;
		this.#token = {};
		return copy;
	}

	/** Validate default-order and set probes even when the tree has no key to compare. */
	#validateEmptyProbe(key: K): void {
		if (
			this.#size === 0 &&
			(this.#keyOnly || this.#compareFn === defaultCompare)
		)
			this.#assertReflexive(key);
	}

	#cmp(a: K, b: K): number {
		const compareFn = this.#compareFn;
		const r = compareFn(a, b);
		if (typeof r !== "number" || !Number.isFinite(r)) {
			throw new TypeError("comparator must return a finite number");
		}
		return r;
	}

	#assertReflexive(key: K): void {
		if (this.#cmp(key, key) !== 0) {
			throw new TypeError(
				"comparator must return 0 for a key compared with itself",
			);
		}
	}

	#lowerBound(keys: readonly K[], key: K): number {
		let lo = 0;
		let hi = keys.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (this.#cmp(keys[mid], key) < 0) lo = mid + 1;
			else hi = mid;
		}
		return lo;
	}

	#upperBound(keys: readonly K[], key: K): number {
		let lo = 0;
		let hi = keys.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (this.#cmp(keys[mid], key) <= 0) lo = mid + 1;
			else hi = mid;
		}
		return lo;
	}

	/** Find the leaf and position for a key. Writes also collect the path to the leaf. */
	#locate(
		key: K,
		path?: PathFrame<K, V>[],
	): {
		leaf: LeafNode<K, V>;
		pos: number;
		found: boolean;
	} {
		let node = this.#root;
		while (node.kind === "branch") {
			// A key above every separator goes at the end of the last child.
			const index = Math.min(
				this.#lowerBound(node.maxKeys, key),
				node.children.length - 1,
			);
			path?.push({ node, index });
			node = node.children[index];
		}
		const pos = this.#lowerBound(node.keys, key);
		const found =
			pos < node.keys.length && this.#cmp(node.keys[pos], key) === 0;
		return { leaf: node, pos, found };
	}

	/** `node` itself when this map owns it, or a copy owned by this map otherwise. */
	#own<N extends TreeNode<K, V>>(node: N): N {
		if (node.owner === this.#token) return node;
		const copy: TreeNode<K, V> =
			node.kind === "leaf"
				? {
						kind: "leaf",
						owner: this.#token,
						keys: node.keys.slice(),
						values: node.values?.slice(),
					}
				: {
						kind: "branch",
						owner: this.#token,
						children: node.children.slice(),
						maxKeys: node.maxKeys.slice(),
						total: node.total,
					};
		return copy as N;
	}

	#link<N extends TreeNode<K, V>>(
		parent: PathFrame<K, V> | undefined,
		node: N,
	): N {
		if (parent === undefined) this.#root = node;
		else parent.node.children[parent.index] = node;
		return node;
	}

	/** Own every node from the root down to `leaf`, pointing `path` at the owned branches. */
	#ownPath(path: PathFrame<K, V>[], leaf: LeafNode<K, V>): LeafNode<K, V> {
		let parent: PathFrame<K, V> | undefined;
		for (const frame of path) {
			frame.node = this.#link(parent, this.#own(frame.node));
			parent = frame;
		}
		return this.#link(parent, this.#own(leaf));
	}

	#refreshSeparators(path: PathFrame<K, V>[]): void {
		for (let depth = path.length - 1; depth >= 0; depth--) {
			const { node, index } = path[depth];
			node.maxKeys[index] = lastKeyOf(node.children[index]);
		}
	}

	/** Move the upper half of an overfull `node` into a new right sibling and return that sibling. */
	#splitOff(node: TreeNode<K, V>): TreeNode<K, V> {
		const mid = Math.ceil(itemCount(node) / 2);
		if (node.kind === "leaf") {
			return {
				kind: "leaf",
				owner: this.#token,
				keys: node.keys.splice(mid),
				values: node.values?.splice(mid),
			};
		}
		const children = node.children.splice(mid);
		let total = 0;
		for (const child of children) total += keyCountUnder(child);
		node.total -= total;
		return {
			kind: "branch",
			owner: this.#token,
			children,
			maxKeys: node.maxKeys.splice(mid),
			total,
		};
	}

	/** Split `leaf` and then each ancestor on `path` while it exceeds capacity. */
	#splitOverfull(path: PathFrame<K, V>[], leaf: LeafNode<K, V>): void {
		let node: TreeNode<K, V> = leaf;
		for (
			let depth = path.length - 1;
			itemCount(node) > NODE_CAPACITY;
			depth--
		) {
			const right = this.#splitOff(node);
			if (depth < 0) {
				this.#root = {
					kind: "branch",
					owner: this.#token,
					children: [node, right],
					maxKeys: [lastKeyOf(node), lastKeyOf(right)],
					total: keyCountUnder(node) + keyCountUnder(right),
				};
				return;
			}
			const { node: parent, index } = path[depth];
			parent.children.splice(index + 1, 0, right);
			parent.maxKeys[index] = lastKeyOf(node);
			parent.maxKeys.splice(index + 1, 0, lastKeyOf(right));
			node = parent;
		}
	}

	/**
	 * Refill `leaf` and then each ancestor on `path` while it holds less than the minimum fill, by
	 * borrowing one item from a sibling that can spare it, or otherwise merging with that sibling.
	 */
	#mergeUnderfull(path: PathFrame<K, V>[], leaf: LeafNode<K, V>): void {
		let node: TreeNode<K, V> = leaf;
		for (
			let depth = path.length - 1;
			depth >= 0 && itemCount(node) < MIN_FILL;
			depth--
		) {
			const { node: parent, index: i } = path[depth];
			const j = i > 0 ? i - 1 : i + 1;
			const sibling = this.#own(parent.children[j]);
			parent.children[j] = sibling;
			const leftIndex = Math.min(i, j);
			if (itemCount(sibling) > MIN_FILL) {
				this.#borrow(node, sibling, j < i ? "before" : "after");
				parent.maxKeys[leftIndex] = lastKeyOf(parent.children[leftIndex]);
				return;
			}
			this.#merge(parent.children[leftIndex], parent.children[leftIndex + 1]);
			parent.children.splice(leftIndex + 1, 1);
			parent.maxKeys.splice(leftIndex, 1);
			node = parent;
		}
		if (this.#root.kind === "branch" && this.#root.children.length === 1) {
			this.#root = this.#root.children[0];
		}
	}

	/** Remove a nonempty proper subrange of `node`, keeping its original height. */
	#removeRanks(
		node: TreeNode<K, V>,
		start: number,
		end: number,
	): TreeNode<K, V> {
		if (node.kind === "leaf") {
			const leaf = this.#own(node);
			leaf.keys.splice(start, end - start);
			leaf.values?.splice(start, end - start);
			return leaf;
		}

		const children: TreeNode<K, V>[] = [];
		let offset = 0;
		for (const child of node.children) {
			const size = keyCountUnder(child);
			const lo = Math.max(0, start - offset);
			const hi = Math.min(size, end - offset);
			if (lo >= hi) children.push(child);
			else if (lo !== 0 || hi !== size)
				children.push(this.#removeRanks(child, lo, hi));
			offset += size;
		}
		this.#refillChildren(children);
		return this.#withChildren(this.#own(node), children);
	}

	#withChildren(
		branch: BranchNode<K, V>,
		children: TreeNode<K, V>[],
	): BranchNode<K, V> {
		branch.children = children;
		branch.maxKeys = children.map(lastKeyOf);
		branch.total = 0;
		for (const child of children) branch.total += keyCountUnder(child);
		return branch;
	}

	/** Merge underfull children with a neighbor, splitting the pair again if it exceeds capacity. */
	#refillChildren(children: TreeNode<K, V>[]): void {
		let i = 0;
		while (children.length > 1 && i < children.length) {
			if (itemCount(children[i]) >= MIN_FILL) {
				i++;
				continue;
			}
			const leftIndex = Math.max(0, i - 1);
			const left = this.#own(children[leftIndex]);
			const right = children[leftIndex + 1];
			if (
				left.kind === "branch" &&
				right.kind === "branch" &&
				(left.children.length === 1 || right.children.length === 1)
			) {
				// A lone child may itself be underfull. Repair it once it has neighbors.
				const joined = [...left.children, ...right.children];
				this.#refillChildren(joined);
				this.#withChildren(left, joined);
			} else {
				this.#merge(left, right);
			}
			children[leftIndex] = left;
			if (itemCount(left) > NODE_CAPACITY) {
				children[leftIndex + 1] = this.#splitOff(left);
				i = leftIndex + 2;
			} else {
				children.splice(leftIndex + 1, 1);
				i = leftIndex;
			}
		}
	}

	/**
	 * Move one item into `node` from `sibling` (a node at the same depth): the sibling's last item
	 * when it sits before `node`, or its first otherwise.
	 */
	#borrow(
		node: TreeNode<K, V>,
		sibling: TreeNode<K, V>,
		siblingSide: "before" | "after",
	): void {
		const at = siblingSide === "before" ? -1 : 0;
		if (node.kind === "leaf") {
			const donor = sibling as LeafNode<K, V>;
			const keys = donor.keys.splice(at, 1);
			const values = donor.values?.splice(at, 1);
			if (siblingSide === "before") {
				node.keys.unshift(...keys);
				if (values !== undefined) node.values?.unshift(...values);
			} else {
				node.keys.push(...keys);
				if (values !== undefined) node.values?.push(...values);
			}
			return;
		}
		const donor = sibling as BranchNode<K, V>;
		const children = donor.children.splice(at, 1);
		const maxKeys = donor.maxKeys.splice(at, 1);
		const moved = keyCountUnder(children[0]);
		donor.total -= moved;
		node.total += moved;
		if (siblingSide === "before") {
			node.children.unshift(...children);
			node.maxKeys.unshift(...maxKeys);
		} else {
			node.children.push(...children);
			node.maxKeys.push(...maxKeys);
		}
	}

	/** Append the items of `right` to `left`, its sibling at the same depth. */
	#merge(left: TreeNode<K, V>, right: TreeNode<K, V>): void {
		if (left.kind === "leaf") {
			const from = right as LeafNode<K, V>;
			left.keys.push(...from.keys);
			if (from.values !== undefined) left.values?.push(...from.values);
			return;
		}
		const from = right as BranchNode<K, V>;
		left.children.push(...from.children);
		left.maxKeys.push(...from.maxKeys);
		left.total += from.total;
	}

	#entryAt(cursor: Cursor<K, V> | undefined): [K, V] | undefined {
		if (cursor === undefined) return undefined;
		return [cursor.leaf.keys[cursor.index], valueAt(cursor.leaf, cursor.index)];
	}

	/** Descend from `node` to its first key (`ASCENDING`) or its last, pushing frames onto `branches`. */
	#edge(
		node: TreeNode<K, V>,
		branches: PathFrame<K, V>[],
		direction: Direction,
	): Cursor<K, V> {
		while (node.kind === "branch") {
			const index = direction === ASCENDING ? 0 : node.children.length - 1;
			branches.push({ node, index });
			node = node.children[index];
		}
		return {
			branches,
			leaf: node,
			index: direction === ASCENDING ? 0 : node.keys.length - 1,
		};
	}

	/** Advance the cursor using its own branch stack, or return `undefined` past the end. */
	#step(cursor: Cursor<K, V>, direction: Direction): Cursor<K, V> | undefined {
		const index = cursor.index + direction;
		if (index >= 0 && index < cursor.leaf.keys.length) {
			cursor.index = index;
			return cursor;
		}
		const branches = cursor.branches;
		while (branches.length > 0) {
			const top = branches[branches.length - 1];
			const next = top.index + direction;
			if (next >= 0 && next < top.node.children.length) {
				top.index = next;
				return this.#edge(top.node.children[next], branches, direction);
			}
			branches.pop();
		}
		return undefined;
	}

	/**
	 * The first key position in `direction` from `start`: when ascending, the least key at or above
	 * `start.key`; when descending, the greatest key at or below it (strictly above or below when
	 * `exclusive`). With no `start`, the first or last key.
	 */
	#seek(
		direction: Direction,
		start: SeekStart<K> | undefined,
	): Cursor<K, V> | undefined {
		if (this.#size === 0) {
			if (start !== undefined) this.#validateEmptyProbe(start.key);
			return undefined;
		}
		const branches: PathFrame<K, V>[] = [];
		if (start === undefined) return this.#edge(this.#root, branches, direction);
		const { key, exclusive } = start;
		// Ascending-exclusive and descending-inclusive split the keys after those equal to `key`.
		const afterEqual = (direction === ASCENDING) === exclusive;
		const split = (keys: readonly K[]) =>
			afterEqual ? this.#upperBound(keys, key) : this.#lowerBound(keys, key);
		let node = this.#root;
		while (node.kind === "branch") {
			const index = Math.min(split(node.maxKeys), node.children.length - 1);
			branches.push({ node, index });
			node = node.children[index];
		}
		const at = split(node.keys);
		const index = direction === ASCENDING ? at : at - 1;
		if (index >= 0 && index < node.keys.length)
			return { branches, leaf: node, index };
		// The answer, if any, is the nearest key of the next leaf in `direction`.
		const edge = direction === ASCENDING ? node.keys.length - 1 : 0;
		return this.#step({ branches, leaf: node, index: edge }, direction);
	}

	*#walk(
		direction: Direction,
		start: SeekStart<K> | undefined,
	): Generator<[K, V], void, unknown> {
		let cursor = this.#seek(direction, start);
		while (cursor !== undefined) {
			const k = cursor.leaf.keys[cursor.index];
			const v = valueAt(cursor.leaf, cursor.index);
			const seenVersion = this.#version;
			yield [k, v];
			cursor =
				this.#version === seenVersion
					? this.#step(cursor, direction)
					: this.#seek(direction, { key: k, exclusive: true });
		}
	}

	#rangeLimit(from: K, to: K, options?: { limit?: number }): number {
		assertOptions(options);
		const limit = resolveLimit(options?.limit);
		if (limit === 0 && this.#compareFn === defaultCompare)
			defaultCompare(from, to);
		return limit;
	}

	*#range(
		from: K,
		to: K,
		options: { inclusiveEnd: boolean },
	): Generator<[K, V], void, unknown> {
		if (this.#cmp(from, to) > 0) return;
		yield* this.#walkBetween(from, to, options);
	}

	/** Walk the bounded entries in traversal order, re-seeking after the map changes. */
	*#walkBetween(
		from: K,
		to: K,
		{
			inclusiveStart = true,
			inclusiveEnd,
			reverse = false,
		}: {
			inclusiveStart?: boolean;
			inclusiveEnd: boolean;
			reverse?: boolean;
		},
	): Generator<[K, V], void, unknown> {
		const low = { key: from, exclusive: !inclusiveStart };
		const high = { key: to, exclusive: !inclusiveEnd };
		const direction = reverse ? DESCENDING : ASCENDING;
		const start = reverse ? high : low;
		const end = reverse ? low : high;
		for (const entry of this.#walk(direction, start)) {
			const c = this.#cmp(entry[0], end.key) * direction;
			if (end.exclusive ? c >= 0 : c > 0) return;
			yield entry;
		}
	}

	#atomic<T>(fn: () => T): T {
		const snapshotRoot = this.#root;
		const snapshotSize = this.#size;
		this.#token = {};
		try {
			return fn();
		} catch (err) {
			this.#root = snapshotRoot;
			this.#size = snapshotSize;
			this.#version++;
			throw err;
		}
	}

	#bulkLoad(keys: K[], values: V[] | undefined): void {
		for (const key of keys) this.#assertReflexive(key);
		const alreadySorted = keys.every(
			(key, i) => i === 0 || this.#cmp(keys[i - 1], key) < 0,
		);
		const sorted = alreadySorted
			? { keys, values }
			: this.#sortedUniqueColumns(keys, values);
		const n = sorted.keys.length;
		const leafCount = Math.max(1, Math.ceil(n / NODE_CAPACITY));
		const leaves: LeafNode<K, V>[] = [];
		const base = Math.floor(n / leafCount);
		const extra = n % leafCount;
		let offset = 0;
		for (let i = 0; i < leafCount; i++) {
			const end = offset + base + (i < extra ? 1 : 0);
			leaves.push({
				kind: "leaf",
				owner: this.#token,
				keys: sorted.keys.slice(offset, end),
				values: sorted.values?.slice(offset, end),
			});
			offset = end;
		}
		let level: TreeNode<K, V>[] = leaves;
		while (level.length > 1) {
			const branchCount = Math.ceil(level.length / NODE_CAPACITY);
			const next: BranchNode<K, V>[] = [];
			const childrenPerBranch = Math.floor(level.length / branchCount);
			const branchesWithExtraChild = level.length % branchCount;
			let childOffset = 0;
			for (let i = 0; i < branchCount; i++) {
				const size = childrenPerBranch + (i < branchesWithExtraChild ? 1 : 0);
				const children = level.slice(childOffset, childOffset + size);
				childOffset += size;
				let total = 0;
				for (const c of children) total += keyCountUnder(c);
				next.push({
					kind: "branch",
					owner: this.#token,
					children,
					maxKeys: children.map(lastKeyOf),
					total,
				});
			}
			level = next;
		}
		this.#root = level[0];
		this.#size = n;
	}

	#sortedUniqueColumns(
		keys: K[],
		values: V[] | undefined,
	): { keys: K[]; values: V[] | undefined } {
		// The sort is stable, so equal keys stay in input order: sets keep the first, maps the last.
		const order = keys
			.map((_, i) => i)
			.sort((a, b) => this.#cmp(keys[a], keys[b]));
		const sorted: { keys: K[]; values: V[] | undefined } = {
			keys: [],
			values: values === undefined ? undefined : [],
		};
		const keepsFirstDuplicate = values === undefined;
		for (const i of order) {
			const last = sorted.keys.length - 1;
			const slot =
				last >= 0 && this.#cmp(sorted.keys[last], keys[i]) === 0
					? last
					: last + 1;
			if (slot === last && keepsFirstDuplicate) continue;
			sorted.keys[slot] = keys[i];
			if (sorted.values !== undefined && values !== undefined)
				sorted.values[slot] = values[i];
		}
		return sorted;
	}
}
