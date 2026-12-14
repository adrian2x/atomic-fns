/**
 * Sparse-array helpers with hole-run events.
 */

import { isEnumerable } from "./keys.ts";

/** ECMAScript canonical array index name (0 .. 2^32-2). */
export function isCanonicalArrayIndex(key: string): boolean {
	const index = Number(key) >>> 0;
	return index !== 0xffff_ffff && String(index) === key;
}

/** Own enumerable array indices in the interval, in the order returned by `Object.keys`. */
function* arrayIndicesBetween(
	arr: ArrayLike<unknown>,
	start: number,
	end: number,
): Iterable<number> {
	// An arguments object can address positions beyond the maximum array length.
	const limit = Array.isArray(arr) ? 0xffff_ffff : Number.MAX_SAFE_INTEGER;
	for (const key of Object.keys(arr)) {
		const index = Number(key);
		if (!Number.isInteger(index) || String(index) !== key) continue;
		if (index >= start && index < end && index < limit) yield index;
	}
}

function snapshotArrayIndices(
	arr: ArrayLike<unknown>,
	start: number,
	end: number,
): number[] {
	return Array.from(arrayIndicesBetween(arr, start, end)).sort((a, b) => a - b);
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
}

type IndexVisitor = (event: ArrayIndexWalkEvent) => false | undefined;

/**
 * Number of holes a walk may visit one by one (beyond one per element seen) before switching to
 * Object.keys.
 */
const HOLE_BUDGET_BEFORE_KEYS = 256;

/**
 * Walks the own enumerable indices of `arr`. Once the hole count reaches
 * {@link HOLE_BUDGET_BEFORE_KEYS} plus the elements seen so far, skip long gaps
 * using `Object.keys`.
 * Capture the remaining keys once and visit them in numeric order. Recheck presence before
 * each saved index is visited. Skip deleted indices and ignore additions after the snapshot.
 * Report holes as runs with an exclusive end. Return false from the visitor to stop.
 */
export function walkArrayIndices(
	arr: ArrayLike<unknown>,
	visit: IndexVisitor,
	{ start = 0 }: WalkOptions = {},
): void {
	const len = arr.length;
	let i = start;
	let elements = start;
	let holes = 0;
	while (i < len) {
		if (isEnumerable(arr, i)) {
			if (visit({ kind: "index", index: i }) === false) return;
			i++;
			elements++;
			continue;
		}
		const holeStart = i;
		const holeLimit = HOLE_BUDGET_BEFORE_KEYS + elements;
		while (i < len && holes < holeLimit && !isEnumerable(arr, i)) {
			i++;
			holes++;
		}
		if (holes >= holeLimit && i < len) {
			walkSnapshot(
				arr,
				snapshotArrayIndices(arr, i, len),
				holeStart,
				len,
				visit,
			);
			return;
		}
		if (visit({ kind: "holeRun", start: holeStart, end: i }) === false) return;
	}
}

function walkSnapshot(
	arr: ArrayLike<unknown>,
	indices: readonly number[],
	start: number,
	end: number,
	visit: IndexVisitor,
): void {
	let cursor = start;
	for (const index of indices) {
		if (!isEnumerable(arr, index)) continue;
		if (index > cursor) {
			if (visit({ kind: "holeRun", start: cursor, end: index }) === false)
				return;
			cursor = index;
			if (!isEnumerable(arr, index)) continue;
		}
		if (visit({ kind: "index", index }) === false) return;
		cursor = index + 1;
	}
	if (cursor < end) visit({ kind: "holeRun", start: cursor, end });
}

/**
 * Resumes an own enumerable index walk without reading values. Use either
 * {@link nextOwnIndex} for one array or {@link has} and {@link next} for a paired walk.
 */
export class ArrayIndexCursor {
	readonly #array: ArrayLike<unknown>;
	readonly #end: number;
	#holes = 0;
	#elements = 0;
	#keys: number[] | undefined;
	#offset = 0;
	#position = 0;

	constructor(array: ArrayLike<unknown>, end: number) {
		this.#array = array;
		this.#end = end;
	}

	get sparse(): boolean {
		return this.#keys !== undefined;
	}

	#takeSnapshot(from: number): number[] {
		const keys = snapshotArrayIndices(this.#array, from, this.#end);
		this.#keys = keys;
		return keys;
	}

	/** Like {@link walkArrayIndices}, with the hole events discarded. */
	nextOwnIndex(): number | undefined {
		const keys = this.#keys;
		if (keys !== undefined) return this.#nextSnapshotIndex(keys);
		const index = this.#position;
		if (!(index < this.#end)) return undefined;
		if (!isEnumerable(this.#array, index)) return this.#nextAfterHole();
		this.#elements++;
		return this.#position++;
	}

	#nextAfterHole(): number | undefined {
		const holeLimit = HOLE_BUDGET_BEFORE_KEYS + this.#elements;
		do {
			const start = this.#position;
			while (
				this.#position < this.#end &&
				this.#holes < holeLimit &&
				!isEnumerable(this.#array, this.#position)
			) {
				this.#position++;
				this.#holes++;
			}
			if (this.#holes >= holeLimit && this.#position < this.#end) {
				const keys = this.#takeSnapshot(this.#position);
				this.#position = start;
				return this.#nextSnapshotIndex(keys);
			}
			if (!(this.#position < this.#end)) return undefined;
		} while (!isEnumerable(this.#array, this.#position));
		this.#elements++;
		return this.#position++;
	}

	#nextSnapshotIndex(keys: readonly number[]): number | undefined {
		while (this.#offset < keys.length) {
			const index = keys[this.#offset++];
			if (!isEnumerable(this.#array, index)) continue;
			if (index > this.#position) {
				// The hole-run walk probes again at each gap boundary.
				this.#position = index;
				if (!isEnumerable(this.#array, index)) continue;
			}
			this.#position = index + 1;
			return index;
		}
		return undefined;
	}

	next(from: number): number {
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
				if (isEnumerable(this.#array, index)) {
					this.#elements++;
					return true;
				}
				this.#holes++;
				return false;
			}
			this.#takeSnapshot(index);
		}
		return this.next(index) === index && isEnumerable(this.#array, index);
	}
}

/**
 * Compare indices selected by either side in numeric order within the original length.
 * Each side snapshots its remaining keys once it switches to sparse traversal. Recheck saved indices for
 * presence before comparison and let the caller read values at that point. Each side
 * ignores indices added after its snapshot.
 */
export function everyArrayIndexPair(
	a: ArrayLike<unknown>,
	b: ArrayLike<unknown>,
	end: number,
	test: (index: number, left: boolean, right: boolean) => boolean,
): boolean {
	const left = new ArrayIndexCursor(a, end);
	const right = new ArrayIndexCursor(b, end);
	let i = 0;
	while (i < end) {
		const hasLeft = left.has(i);
		const hasRight = right.has(i);
		if (hasLeft || hasRight) {
			if (!test(i, hasLeft, hasRight)) return false;
			i++;
		} else {
			i++;
			if (i < end && left.sparse && right.sparse) {
				const [leftNext, rightNext] = [left.next(i), right.next(i)];
				// biome-ignore lint/complexity/useMathMinMax: Math.min throws on a BigInt length, which an arguments object can hold
				i = leftNext < rightNext ? leftNext : rightNext;
			}
		}
	}
	return true;
}

/** Like {@link walkArrayIndices}, reading the value at visit time and skipping deleted sparse indices. */
export function walkArray(
	arr: readonly unknown[],
	visit: (event: ArrayWalkEvent) => false | undefined,
	options?: WalkOptions,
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
 * True when `arr.length` is above {@link HUGE_SPARSE_ABOVE_LENGTH} and exceeds twice the
 * own enumerable index count plus {@link HUGE_SPARSE_SLACK}. Stop counting as soon as the
 * array is too dense to qualify.
 */
function isHugeSparse(arr: readonly unknown[]): boolean {
	const len = arr.length;
	if (len <= HUGE_SPARSE_ABOVE_LENGTH) return false;
	const denseCount = (len - HUGE_SPARSE_SLACK) / 2;
	let count = 0;
	walkArrayIndices(arr, (ev) => {
		if (ev.kind !== "index") return;
		count++;
		if (count > denseCount) return false;
	});
	return len > 2 * count + HUGE_SPARSE_SLACK;
}

/** Throws when `arr` is a huge sparse array that must not be expanded per-index. */
export function assertNotHugeSparse(arr: readonly unknown[]): void {
	if (isHugeSparse(arr)) {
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
