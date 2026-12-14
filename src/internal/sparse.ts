/**
 * Sparse-array helpers with hole-run events.
 */

import { isEnumerable } from "./keys.ts";

type IndexPresence = (arr: readonly unknown[], index: number) => boolean;

/** Collection index presence before the walk switches to own enumerable keys. */
export function hasArrayIndex(arr: readonly unknown[], index: number): boolean {
	return index in arr;
}

/** ECMAScript canonical array index name (0 .. 2^32-2). */
export function isCanonicalArrayIndex(key: string): boolean {
	return /^(0|[1-9]\d*)$/.test(key) && Number(key) <= 0xffff_fffe;
}

/** Own enumerable array indices in the interval, in the order returned by `Object.keys`. */
function* arrayIndicesBetween(
	arr: readonly unknown[],
	start: number,
	end: number,
): Iterable<number> {
	for (const key of Object.keys(arr)) {
		if (!isCanonicalArrayIndex(key)) continue;
		const index = Number(key);
		if (index >= start && index < end) yield index;
	}
}

/** A present index, or a contiguous hole run `[start, end)`. */
type ArrayWalkEvent =
	| { readonly kind: "value"; readonly index: number; readonly value: unknown }
	| { readonly kind: "holeRun"; readonly start: number; readonly end: number };

type ArrayIndexWalkEvent =
	| { readonly kind: "index"; readonly index: number }
	| { readonly kind: "holeRun"; readonly start: number; readonly end: number };

export interface WalkOptions {
	/** Number of leading indices already visited, all present. */
	readonly start?: number;
	/** Reuse the sparse key list when new indices added during the walk need not be visited. */
	readonly snapshot?: boolean;
	/** Presence before the sparse switch. Sparse keys are always own and enumerable. */
	readonly present?: IndexPresence;
}

type IndexVisitor = (
	event: ArrayIndexWalkEvent,
	present: IndexPresence,
) => false | undefined;

/**
 * Number of holes a walk may visit one by one (beyond one per element seen) before switching to
 * Object.keys.
 */
const HOLE_BUDGET_BEFORE_KEYS = 256;

/**
 * Walks the indices of `arr` without expanding huge hole runs index by index. Dense indices
 * use the configured presence predicate, which defaults to own enumerable indices. Once the
 * hole count reaches {@link HOLE_BUDGET_BEFORE_KEYS} plus the elements seen so far, the walk
 * switches to own enumerable indices and skips long gaps using `Object.keys`.
 * The walk takes one sparse snapshot by default. Visitors that can add indices can opt into
 * fresh enumeration at later gaps, within the original length. Holes are reported as a single
 * `holeRun` event (`end` exclusive). Return `false` from `visit` to stop.
 */
export function walkArrayIndices(
	arr: readonly unknown[],
	visit: IndexVisitor,
	options: WalkOptions | IndexPresence = {},
): void {
	const {
		start = 0,
		snapshot = true,
		present = isEnumerable,
	} = typeof options === "function" ? { present: options } : options;
	const len = arr.length;
	let i = start;
	let elements = start;
	let holes = 0;
	let hasIndex = present;
	let sparseKeys: Set<number> | undefined;
	let refreshKeys = false;
	while (i < len) {
		if (hasIndex(arr, i)) {
			if (visit({ kind: "index", index: i }, hasIndex) === false) return;
			refreshKeys = true;
			i++;
			elements++;
			continue;
		}
		const holeStart = i;
		const holeLimit = HOLE_BUDGET_BEFORE_KEYS + elements;
		while (i < len && holes < holeLimit && !hasIndex(arr, i)) {
			i++;
			holes++;
		}
		const switchToKeys = holes >= holeLimit && i < len;
		if (switchToKeys) {
			const rest = arrayIndicesBetween(arr, i, len);
			if (snapshot) {
				walkSnapshot(arr, rest, holeStart, len, visit);
				return;
			}
			sparseKeys = new Set(rest);
			refreshKeys = false;
			hasIndex = hasLiveSparseIndex;
			i = len;
			for (const index of sparseKeys) i = Math.min(i, index);
			holes = 0;
			elements = 0;
		}
		if (
			visit({ kind: "holeRun", start: holeStart, end: i }, hasIndex) === false
		)
			return;
	}

	function hasLiveSparseIndex(array: readonly unknown[], index: number) {
		if (!isEnumerable(array, index)) return false;
		if (refreshKeys && !sparseKeys?.has(index)) {
			// A visitor can add an index without creating a gap large enough to rescan.
			sparseKeys = new Set(arrayIndicesBetween(array, index, len));
			refreshKeys = false;
		}
		return sparseKeys?.has(index) ?? false;
	}
}

function walkSnapshot(
	arr: readonly unknown[],
	indices: Iterable<number>,
	start: number,
	end: number,
	visit: IndexVisitor,
): void {
	let cursor = start;
	for (const index of Array.from(indices).sort((a, b) => a - b)) {
		if (!isEnumerable(arr, index)) continue;
		if (
			index > cursor &&
			visit({ kind: "holeRun", start: cursor, end: index }, isEnumerable) ===
				false
		)
			return;
		if (visit({ kind: "index", index }, isEnumerable) === false) return;
		cursor = index + 1;
	}
	if (cursor < end)
		visit({ kind: "holeRun", start: cursor, end }, isEnumerable);
}

const LIVE_INDEX_SCAN_SLACK = 1024;

/**
 * One side of a paired walk with its own hole budget, as in {@link walkArrayIndices}.
 * The sparse key list preserves the keys reported by Object.keys, including for proxies.
 */
class ArrayIndexCursor {
	readonly #array: readonly unknown[];
	readonly #end: number;
	#holes = 0;
	#elements: number;
	#keys: number[] | undefined;
	#offset = 0;
	#dirty = false;

	constructor(array: readonly unknown[], end: number, start: number) {
		this.#array = array;
		this.#end = end;
		this.#elements = start;
	}

	get sparse(): boolean {
		return this.#keys !== undefined;
	}

	#refresh(from: number): void {
		this.#keys = Array.from(
			arrayIndicesBetween(this.#array, from, this.#end),
		).sort((a, b) => a - b);
		this.#offset = 0;
		this.#dirty = false;
	}

	#nextListed(from: number): number {
		const keys = this.#keys;
		if (keys === undefined) return this.#end;
		while (this.#offset < keys.length && keys[this.#offset] < from) {
			this.#offset++;
		}
		return keys[this.#offset] ?? this.#end;
	}

	has(index: number): boolean {
		if (!this.sparse) {
			if (this.#holes < HOLE_BUDGET_BEFORE_KEYS + this.#elements) {
				if (hasArrayIndex(this.#array, index)) {
					this.#elements++;
					return true;
				}
				this.#holes++;
				return false;
			}
			this.#refresh(index);
		}
		const listed = this.#nextListed(index) === index;
		if ((!listed && !this.#dirty) || !isEnumerable(this.#array, index))
			return false;
		if (listed) return true;
		// An enumerable index missing from the list may have just been added.
		this.#refresh(index);
		return this.#nextListed(index) === index;
	}

	afterComparison(): void {
		if (this.sparse) this.#dirty = true;
	}

	next(from: number): number {
		const listed = this.#nextListed(from);
		if (!this.#dirty) return listed;
		// Scan short gaps in place. Across long gaps, re-enumerate to find new indices
		// without walking up to the array length. Scale the scan with the remaining keys.
		const remaining = (this.#keys?.length ?? 0) - this.#offset;
		if (listed - from <= LIVE_INDEX_SCAN_SLACK + remaining) return from;
		this.#refresh(from);
		return this.#nextListed(from);
	}
}

/** Compare the observed union in order, within the length captured before reading elements. */
export function everyArrayIndexPair(
	a: readonly unknown[],
	b: readonly unknown[],
	start: number,
	end: number,
	test: (index: number, left: boolean, right: boolean) => boolean,
): boolean {
	const left = new ArrayIndexCursor(a, end, start);
	const right = new ArrayIndexCursor(b, end, start);
	let i = start;
	while (i < end) {
		const hasLeft = left.has(i);
		const hasRight = right.has(i);
		if (hasLeft || hasRight) {
			if (!test(i, hasLeft, hasRight)) return false;
			left.afterComparison();
			right.afterComparison();
			i++;
		} else {
			i++;
			if (i < end && left.sparse && right.sparse) {
				i = Math.min(left.next(i), right.next(i));
			}
		}
	}
	return true;
}

/** Like {@link walkArrayIndices}, also providing the value at each index. */
export function walkArray(
	arr: readonly unknown[],
	visit: (event: ArrayWalkEvent) => false | undefined,
	options?: WalkOptions | IndexPresence,
): void {
	walkArrayIndices(
		arr,
		(event) =>
			visit(
				event.kind === "index"
					? { kind: "value", index: event.index, value: arr[event.index] }
					: event,
			),
		options,
	);
}

/** Absolute length at or below which per-index consumers never treat an array as huge-sparse. */
const HUGE_SPARSE_ABOVE_LENGTH = 2 ** 24;

/** Slack added to twice the visited index count in the huge-sparse test. */
const HUGE_SPARSE_SLACK = 1024;

/**
 * True when `arr.length` is above {@link HUGE_SPARSE_ABOVE_LENGTH} and exceeds twice the visited
 * index count plus {@link HUGE_SPARSE_SLACK}. {@link walkArrayIndices} counts indices using
 * the presence predicate until it switches to own enumerable keys. Stop counting as soon as
 * the array is too dense to qualify.
 */
function isHugeSparse(
	arr: readonly unknown[],
	present: IndexPresence,
): boolean {
	const len = arr.length;
	if (len <= HUGE_SPARSE_ABOVE_LENGTH) return false;
	const denseCount = (len - HUGE_SPARSE_SLACK) / 2;
	let count = 0;
	walkArrayIndices(
		arr,
		(ev) => {
			if (ev.kind !== "index") return;
			count++;
			if (count > denseCount) return false;
		},
		present,
	);
	return len > 2 * count + HUGE_SPARSE_SLACK;
}

/** Throws when `arr` is a huge sparse array that must not be expanded per-index. */
export function assertNotHugeSparse(
	arr: readonly unknown[],
	present: IndexPresence = isEnumerable,
): void {
	if (isHugeSparse(arr, present)) {
		throw new RangeError("sparse array too large");
	}
}

/**
 * Extends an array without reserving dense backing storage for a large run of holes.
 * Creating then removing the last index leaves the new length in place.
 */
export function growArray(
	array: unknown[],
	length: number,
	keyCount: number,
): void {
	if (length <= array.length) return;
	if (
		length - array.length >= 1024 &&
		Number.isInteger(length) &&
		length <= 0xffff_ffff &&
		length > 2 * keyCount &&
		Object.isExtensible(array)
	) {
		const lastIndex = length - 1;
		Object.defineProperty(array, lastIndex, { configurable: true });
		Reflect.deleteProperty(array, lastIndex);
	} else {
		array.length = length;
	}
}
