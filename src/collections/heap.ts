import { assertFunction } from "../function/shared.ts";
import {
	type Comparator,
	defaultCompare,
	sameValueZero,
} from "../internal/compare.ts";
import { arrayFromIterable } from "./internal/iterable.ts";

/**
 * Hole-based sift-up: compare while finding the final index, then shift and place once, so a
 * throwing comparator writes nothing.
 * @returns The index where `item` landed.
 */
function siftUp<T>(
	heap: T[],
	start: number,
	item: T,
	compareFn: Comparator<T>,
): number {
	let pos = start;
	while (pos > 0) {
		const parent = Math.floor((pos - 1) / 2);
		if (!(compareFn(heap[parent], item) > 0)) break;
		pos = parent;
	}
	let hole = start;
	while (hole > pos) {
		const parent = Math.floor((hole - 1) / 2);
		heap[hole] = heap[parent];
		hole = parent;
	}
	heap[hole] = item;
	return pos;
}

/**
 * Undo the last `siftUp(heap, start, ...)`, whose item landed at `pos`: move each ancestor on the
 * path back down to its old slot and drop slot `start`. Makes no comparisons.
 */
function undoSiftUp<T>(heap: T[], start: number, pos: number): void {
	const path: number[] = [];
	for (let index = start; index > pos; index = Math.floor((index - 1) / 2))
		path.push(index);
	path.push(pos);
	for (let k = path.length - 1; k > 0; --k) heap[path[k]] = heap[path[k - 1]];
	heap.length = start;
}

/** Hole-based sift-down over `heap[0..end)`, sifting `item` down from `start`. */
function siftDown<T>(
	heap: T[],
	start: number,
	end: number,
	item: T,
	compareFn: Comparator<T>,
): void {
	let steps = 0;
	let pos = start;
	const half = Math.floor(end / 2);
	while (pos < half) {
		let child = pos * 2 + 1;
		const right = child + 1;
		if (right < end && compareFn(heap[child], heap[right]) > 0) child = right;
		if (!(compareFn(heap[child], item) < 0)) break;
		steps++;
		pos = child;
	}
	// In one-based indexing, dropping the last bit gives the parent. Replay the path only
	// after all comparisons succeed. Array indices plus one fit in 32 unsigned bits.
	let hole = start;
	while (steps > 0) {
		steps--;
		const child = ((pos + 1) >>> steps) - 1;
		heap[hole] = heap[child];
		hole = child;
	}
	heap[hole] = item;
}

/**
 * A binary min-heap: `peek` and `pop` return the smallest item according to the comparator, so a
 * reversed comparator creates a max-heap. Extraction order among ties is unspecified. Iteration
 * follows heap order, not sorted order. `has` and `delete` use SameValueZero, like `Set`.
 * If the comparator throws, the heap is left unchanged: a `push` of several items then adds none
 * of them. Calling `push` with items, calling `pop` or `clear`, or deleting a present item on
 * the same heap from its comparator throws `TypeError`. Reads, `push()` with no items, deleting
 * an absent item and operations on other heaps are allowed.
 *
 * With the default comparator, items are numbers, bigints or strings, checked as they enter:
 * `NaN` throws `RangeError`, while `null`, `undefined` and other values throw `TypeError`; pass
 * a comparator to order them.
 *
 * @example
 * ```ts
 * const heap = new Heap([5, 1, 3]);
 * heap.push(2);
 * heap.pop(); // 1
 * heap.peek(); // 2
 * ```
 */
export class Heap<T> {
	readonly #heap: T[];
	readonly #compare: Comparator<T>;
	readonly #checksItems: boolean;
	#comparing = false;

	/**
	 * Build a heap from `items` in linear time.
	 * @param items Initial items, copied. `null` means none.
	 * @param compareFn Called as `compareFn(a, b)` without a receiver. A negative result orders
	 * `a` first, a positive result orders `b` first, and zero means a tie. Replacing zero with
	 * numeric `NaN` gives the same results. The order must be consistent and transitive, with
	 * tied items ordered the same way relative to every other item. Defaults to the primitive
	 * order (numbers, bigints and strings).
	 * @throws {TypeError} when `items` is not iterable, `compareFn` is not a function, or the default
	 * comparator cannot order an item.
	 * @throws {RangeError} when `items` is a huge sparse array, or holds `NaN` under the default
	 * comparator.
	 */
	constructor(
		items?: Iterable<T> | null,
		compareFn?: ((a: T, b: T) => number) | null,
	) {
		if (compareFn != null && typeof compareFn !== "function") {
			throw new TypeError("comparator must be a function");
		}
		this.#compare = compareFn ?? defaultCompare;
		this.#checksItems = compareFn == null;
		const heap = arrayFromIterable<T>(items ?? []);
		if (this.#checksItems) for (const item of heap) defaultCompare(item, item);
		for (let parent = Math.floor(heap.length / 2) - 1; parent >= 0; --parent) {
			siftDown(heap, parent, heap.length, heap[parent], this.#compare);
		}
		this.#heap = heap;
	}

	#assertWritable(): void {
		if (this.#comparing)
			throw new TypeError("cannot modify a heap from its comparator");
	}

	/** The number of items. */
	get size(): number {
		return this.#heap.length;
	}

	/** `'Heap'`, for `Object.prototype.toString`. */
	get [Symbol.toStringTag](): string {
		return "Heap";
	}

	/**
	 * Add items. With no items, return the current size. If the comparator throws, no items
	 * are added.
	 * @returns The new size.
	 * @throws {TypeError} when the default comparator cannot order an item or the heap's
	 * comparator calls this method with items.
	 * @throws {RangeError} when an item is `NaN` under the default comparator.
	 */
	push(...items: T[]): number {
		const heap = this.#heap;
		if (items.length === 1 && this.#checksItems) {
			const item = items[0];
			defaultCompare(item, item);
			siftUp(heap, heap.length, item, defaultCompare);
			return heap.length;
		}
		if (items.length === 0) return heap.length;
		this.#assertWritable();
		const firstStart = heap.length;
		const landed: number[] | undefined = items.length > 1 ? [] : undefined;
		const custom = !this.#checksItems;
		if (custom) this.#comparing = true;
		try {
			if (landed) {
				for (const item of items) {
					if (!custom) defaultCompare(item, item);
					landed.push(siftUp(heap, heap.length, item, this.#compare));
				}
			} else {
				siftUp(heap, firstStart, items[0], this.#compare);
			}
		} catch (error) {
			if (landed)
				for (let k = landed.length - 1; k >= 0; --k)
					undoSiftUp(heap, firstStart + k, landed[k]);
			throw error;
		} finally {
			if (custom) this.#comparing = false;
		}
		return heap.length;
	}

	/**
	 * Remove and return the smallest item, or `undefined` when empty.
	 * @throws {TypeError} when the heap's comparator calls this method.
	 */
	pop(): T | undefined {
		const heap = this.#heap;
		const end = heap.length - 1;
		if (end < 0) return undefined;
		const top = heap[0];
		if (this.#checksItems) {
			siftDown(heap, 0, end, heap[end], defaultCompare);
		} else {
			this.#assertWritable();
			this.#comparing = true;
			try {
				siftDown(heap, 0, end, heap[end], this.#compare);
			} finally {
				this.#comparing = false;
			}
		}
		heap.pop();
		return top;
	}

	/** The smallest item without removing it, or `undefined` when empty. */
	peek(): T | undefined {
		return this.#heap[0];
	}

	/** Whether `item` is in the heap (SameValueZero). */
	has(item: T): boolean {
		return this.#heap.includes(item);
	}

	/**
	 * Remove one occurrence of `item` (SameValueZero).
	 * @returns Whether it was present.
	 * @throws {TypeError} when the heap's comparator calls this method for a present item.
	 */
	delete(item: T): boolean {
		const heap = this.#heap;
		const index = heap.findIndex((x) => sameValueZero(x, item));
		if (index < 0) return false;
		this.#assertWritable();
		if (index === 0) {
			this.pop();
			return true;
		}
		const end = heap.length - 1;
		if (index < end) {
			const last = heap[end];
			const parent = Math.floor((index - 1) / 2);
			const compareFn = this.#compare;
			const custom = !this.#checksItems;
			if (custom) this.#comparing = true;
			try {
				if (compareFn(heap[parent], last) > 0)
					siftUp(heap, index, last, compareFn);
				else siftDown(heap, index, end, last, compareFn);
			} finally {
				if (custom) this.#comparing = false;
			}
		}
		heap.pop();
		return true;
	}

	/**
	 * Remove every item.
	 * @throws {TypeError} when the heap's comparator calls this method.
	 */
	clear(): void {
		this.#assertWritable();
		this.#heap.length = 0;
	}

	/** The items, in heap order. */
	values(): IteratorObject<T> {
		return this.#heap.values();
	}

	/** The items, in heap order, as `Set.prototype.keys` gives them. */
	keys(): IteratorObject<T> {
		return this.values();
	}

	/** `[item, item]` pairs, in heap order, as `Set.prototype.entries` gives them. */
	entries(): IteratorObject<[T, T]> {
		return this.values().map((v): [T, T] => [v, v]);
	}

	/** Call `callback(item, item, heap)` for each item, in heap order. */
	forEach(
		callback: (value: T, key: T, heap: this) => void,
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
