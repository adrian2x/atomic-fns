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

/** Own enumerable array indices at or after `start`, in `Object.keys` order. */
function arrayIndicesFrom(arr: readonly unknown[], start: number): number[] {
	const indices: number[] = [];
	for (const key of Object.keys(arr)) {
		if (!isCanonicalArrayIndex(key)) continue;
		const index = Number(key);
		if (index >= start) indices.push(index);
	}
	return indices;
}

/** A present index, or a contiguous hole run `[start, end)`. */
type ArrayWalkEvent =
	| { readonly kind: "value"; readonly index: number; readonly value: unknown }
	| { readonly kind: "holeRun"; readonly start: number; readonly end: number };

type ArrayIndexWalkEvent =
	| { readonly kind: "index"; readonly index: number }
	| { readonly kind: "holeRun"; readonly start: number; readonly end: number };

/**
 * Number of holes a walk may visit one by one (beyond one per element seen) before switching to
 * Object.keys.
 */
const HOLE_BUDGET_BEFORE_KEYS = 256;

/**
 * Walks the indices of `arr` without expanding huge hole runs index by index. The presence
 * predicate defaults to own enumerable indices. Once the hole count passes
 * {@link HOLE_BUDGET_BEFORE_KEYS} plus
 * the elements seen so far, it calls `Object.keys` once and continues over only the remaining
 * canonical indices, keeping the cost proportional to the elements regardless of how they are
 * spaced. Holes are reported as a single `holeRun` event (`end` exclusive). Return `false` from
 * `visit` to stop.
 */
export function walkArrayIndices(
	arr: readonly unknown[],
	visit: (event: ArrayIndexWalkEvent) => false | undefined,
	present: IndexPresence = isEnumerable,
): void {
	const len = arr.length;
	let i = 0;
	let elements = 0;
	let holes = 0;
	while (i < len) {
		if (present(arr, i)) {
			if (visit({ kind: "index", index: i }) === false) return;
			i++;
			elements++;
			continue;
		}
		const holeStart = i;
		const holeLimit = HOLE_BUDGET_BEFORE_KEYS + elements;
		while (i < len && !present(arr, i) && holes < holeLimit) {
			i++;
			holes++;
		}
		const switchToKeys = holes >= holeLimit && i < len;
		if (switchToKeys) {
			const rest = arrayIndicesFrom(arr, i);
			let cursor = holeStart;
			for (const idx of rest) {
				if (
					idx > cursor &&
					visit({ kind: "holeRun", start: cursor, end: idx }) === false
				)
					return;
				if (visit({ kind: "index", index: idx }) === false) return;
				cursor = idx + 1;
			}
			if (cursor < len) visit({ kind: "holeRun", start: cursor, end: len });
			return;
		}
		if (visit({ kind: "holeRun", start: holeStart, end: i }) === false) return;
	}
}

/** Like {@link walkArrayIndices}, also providing the value at each index. */
export function walkArray(
	arr: readonly unknown[],
	visit: (event: ArrayWalkEvent) => false | undefined,
	present: IndexPresence = isEnumerable,
): void {
	walkArrayIndices(
		arr,
		(event) =>
			visit(
				event.kind === "index"
					? { kind: "value", index: event.index, value: arr[event.index] }
					: event,
			),
		present,
	);
}

/** Absolute length at or below which per-index consumers never treat an array as huge-sparse. */
const HUGE_SPARSE_ABOVE_LENGTH = 2 ** 24;

/** Slack added to twice the own index count in the huge-sparse test. */
const HUGE_SPARSE_SLACK = 1024;

/**
 * True when `arr.length` is above {@link HUGE_SPARSE_ABOVE_LENGTH} and exceeds `2 * ownIndexCount`
 * plus {@link HUGE_SPARSE_SLACK}, meaning a dense `0..length` walk would spend most of its time on
 * holes. Counts via {@link walkArrayIndices}, stopping early for a dense array as soon as its own
 * indices prove it cannot qualify.
 */
function isHugeSparse(
	arr: readonly unknown[],
	present: IndexPresence,
): boolean {
	const len = arr.length;
	if (len <= HUGE_SPARSE_ABOVE_LENGTH) return false;
	// own > (len - SLACK) / 2  =>  len < 2 * own + SLACK, so the final test is false: stop there.
	const denseOwn = (len - HUGE_SPARSE_SLACK) / 2;
	let own = 0;
	walkArrayIndices(
		arr,
		(ev) => {
			if (ev.kind !== "index") return;
			own++;
			if (own > denseOwn) return false;
		},
		present,
	);
	return len > 2 * own + HUGE_SPARSE_SLACK;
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
