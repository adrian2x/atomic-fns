import { assertFunction } from "../function/shared.ts";
import {
	assertNotHugeSparse,
	isCanonicalArrayIndex,
	walkArray,
} from "../internal/sparse.ts";

const MAX_ARRAY_LENGTH = 2 ** 32 - 1;

function defineArrayElement(array: unknown[], index: number, value: unknown) {
	const descriptor = {
		__proto__: null,
		value,
		writable: true,
		enumerable: true,
		configurable: true,
	};
	Object.defineProperty(array, index, descriptor);
}

/**
 * `array` split into consecutive chunks of `size` elements; the last chunk contains the remaining
 * elements.
 * @param array The array to split.
 * @param size The length of each chunk (a positive integer).
 * @returns A new array of new arrays.
 * @throws {TypeError} when `size` is not a number.
 * @throws {RangeError} when a numeric `size` is not a positive integer, or `array` is a huge sparse
 * array.
 * @example
 * ```ts
 * chunk([1, 2, 3, 4, 5], 2); // [[1, 2], [3, 4], [5]]
 * ```
 */
export function chunk<T>(array: readonly T[], size: number): T[][] {
	if (typeof size !== "number") {
		throw new TypeError("chunk size must be a number");
	}
	if (!Number.isInteger(size) || size < 1) {
		throw new RangeError(
			`chunk size must be a positive integer, got ${String(size)}`,
		);
	}
	assertNotHugeSparse(array);
	const slice =
		typeof array === "string"
			? String.prototype.slice
			: ArrayBuffer.isView(array)
				? Uint8Array.prototype.slice
				: Array.prototype.slice;
	const out: T[][] = [];
	for (let i = 0; i < array.length; i += size) {
		out.push(Reflect.apply(slice, array, [i, i + size]) as T[]);
	}
	return out;
}

/**
 * Rows built from the elements at each index of `arrays`: `zip(a, b)[i]` is `[a[i], b[i]]`. The
 * result matches the length of the longest input, with shorter inputs producing `undefined` (as in
 * lodash), so `zip(...zip(a, b))` restores `a` and `b` padded to the same length.
 * @param arrays The arrays to combine.
 * @returns A new array of rows.
 * @throws {RangeError} when an input is a huge sparse array.
 * @example
 * ```ts
 * zip(["a", "b"], [1, 2]); // [["a", 1], ["b", 2]]
 * zip(
 * 	...[
 * 		["a", 1],
 * 		["b", 2],
 * 	],
 * ); // [["a", "b"], [1, 2]]
 * ```
 */
export function zip<A extends readonly (readonly unknown[])[]>(
	...arrays: A
): { [K in keyof A]: A[K][number] | undefined }[] {
	let length = 0;
	for (const arr of arrays) {
		assertNotHugeSparse(arr);
		length = Math.max(length, arr.length);
	}
	return Array.from({ length }, (_, i) => arrays.map((arr) => arr[i])) as {
		[K in keyof A]: A[K][number] | undefined;
	}[];
}

/**
 * The numbers from `start` up to (but not including) `stop`, stepping by `step`, with Python's
 * bounds: `range(stop)` starts at 0, and a negative `step` counts down. Each element is
 * `start + i * step` (scaled when an intermediate would overflow), so fractional steps do not
 * drift. Numbers are doubles: neighbouring numbers
 * round to the same value past 2^53, or when `step` is smaller than the gap between doubles near
 * the bounds. The length cap is the longest array the platform allows, not a memory budget, so
 * bound `stop` yourself when it comes from untrusted input.
 * @param start The first number, or `stop` when it is the only argument.
 * @param stop The bound the numbers stop before.
 * @param step The distance between numbers; defaults to 1.
 * @returns A new array, empty when `start` is already past `stop`.
 * @throws {TypeError} when a bound or `step` is not a number.
 * @throws {RangeError} for a `NaN` or infinite bound, a zero or infinite `step`, or more than
 * 2^32 - 1 numbers.
 * @example
 * ```ts
 * range(4); // [0, 1, 2, 3]
 * range(1, 10, 3); // [1, 4, 7]
 * range(3, 0, -1); // [3, 2, 1]
 * ```
 */
export function range(stop: number): number[];
/** {@link range} from `start`, with an optional `step`. */
export function range(start: number, stop: number, step?: number): number[];
export function range(first: number, last?: number, by?: number): number[] {
	const [start, stop, step] =
		last === undefined
			? [0, first, 1]
			: [first, last, by === undefined ? 1 : by];
	for (const n of [start, stop, step]) {
		if (typeof n !== "number")
			throw new TypeError(
				`range bounds and step must be numbers, got ${typeof n}`,
			);
		if (!Number.isFinite(n))
			throw new RangeError("range bounds and step must be finite");
	}
	if (step === 0) throw new RangeError("range step must not be zero");
	if (step > 0 ? start >= stop : start <= stop) return [];
	const distance = stop - start;
	const steps = Number.isFinite(distance)
		? distance / step
		: (stop / 2 - start / 2) / (step / 2);
	let count = Math.max(1, Math.ceil(steps));
	const valueAt = (i: number): number => {
		const offset = i * step;
		return Number.isFinite(offset)
			? start + offset
			: 2 * (start / 2 + i * (step / 2));
	};
	const reachedStop = (value: number): boolean =>
		step > 0 ? value >= stop : value <= stop;
	// The estimate can round down to an integer even if its next value is still in bounds.
	if (count <= MAX_ARRAY_LENGTH && !reachedStop(valueAt(count))) count++;
	if (count > MAX_ARRAY_LENGTH)
		throw new RangeError(`range of ${String(count)} numbers is too long`);
	const out: number[] = [];
	for (let i = 0; i < count; i++) {
		const value = valueAt(i);
		if (reachedStop(value)) break;
		out.push(value);
	}
	return out;
}

/**
 * Removes from `array`, in place, every element for which `predicate` returns truthy, and returns
 * the removed elements, as lodash does. The predicate receives `(value, index, array)` for each
 * present element, with its original index, before `array` changes; holes are skipped and keep
 * their place next to the elements around them.
 * After enough holes, capture the remaining own enumerable keys once. Visit them in numeric
 * order, skipping deleted indices and reading values at visit time. Ignore later additions.
 * @param array The array to modify.
 * @param predicate Tests an element.
 * @returns A new array of the removed elements, in order.
 * @throws {TypeError} when `predicate` is not a function or the array cannot be rewritten.
 * @example
 * ```ts
 * const xs = [1, 2, 3, 4];
 * remove(xs, (n) => n % 2 === 0); // [2, 4]
 * xs; // [1, 3]
 * ```
 */
export function remove<T, S extends T>(
	array: T[],
	predicate: (value: T, index: number, array: T[]) => value is S,
): S[];
/** {@link remove} with a predicate that is not a type guard. */
export function remove<T>(
	array: T[],
	predicate: (value: T, index: number, array: T[]) => unknown,
): T[];
export function remove<T>(
	array: T[],
	predicate: (value: T, index: number, array: T[]) => unknown,
): T[] {
	assertFunction(predicate, "predicate");
	const removed: T[] = [];
	const kept: [index: number, value: T][] = [];
	walkArray(array, (event) => {
		if (event.kind !== "value") return;
		const value = event.value as T;
		if (predicate(value, event.index, array)) removed.push(value);
		else kept.push([event.index - removed.length, value]);
	});
	if (removed.length === 0) return [];
	const length = array.length - removed.length;
	// Truncation can delete higher indices before failing at a non-configurable index.
	if (!Object.getOwnPropertyDescriptor(array, "length")?.writable)
		throw new TypeError("array length is not writable");
	if (kept.length > 0 && !Object.isExtensible(array))
		throw new TypeError("cannot recreate elements on a non-extensible array");
	for (const key of Object.getOwnPropertyNames(array)) {
		if (
			isCanonicalArrayIndex(key) &&
			!Object.getOwnPropertyDescriptor(array, key)?.configurable
		)
			throw new TypeError(`cannot delete array index ${key}`);
	}
	array.length = 0;
	for (const [index, value] of kept) {
		defineArrayElement(array, index, value);
	}
	array.length = length;
	return removed;
}

function sliceWhile<T>(
	array: readonly T[],
	predicate: (value: T, index: number, array: readonly T[]) => unknown,
	part: "taken" | "dropped",
): T[] {
	assertFunction(predicate, "predicate");
	const out: T[] = [];
	const length = array.length;
	let boundary = length;
	let matching = true;
	walkArray(array, (event) => {
		if (event.kind !== "value") return;
		const value = event.value as T;
		if (matching) {
			if (predicate(value, event.index, array)) {
				if (part === "taken") out[event.index] = value;
				return;
			}
			matching = false;
			boundary = event.index;
		}
		if (part === "taken") return false;
		out[event.index - boundary] = value;
	});
	out.length = part === "taken" ? boundary : length - boundary;
	return out;
}

/**
 * `array` without its leading elements for which `predicate` returns truthy. Holes are skipped (as
 * in {@link remove}) and keep their place in the result.
 * @param array The array to read.
 * @param predicate Tests each present element; receives `(value, index, array)`.
 * @returns A new array starting from the first element that fails.
 * @example
 * ```ts
 * dropWhile([1, 2, 3, 1], (n) => n < 3); // [3, 1]
 * ```
 */
export function dropWhile<T>(
	array: readonly T[],
	predicate: (value: T, index: number, array: readonly T[]) => unknown,
): T[] {
	return sliceWhile(array, predicate, "dropped");
}

/**
 * The leading elements of `array` for which `predicate` returns truthy. Holes are skipped (as in
 * {@link remove}) and keep their place in the result.
 * @param array The array to read.
 * @param predicate Tests each present element; receives `(value, index, array)`.
 * @returns A new array up to the first element that fails.
 * @example
 * ```ts
 * takeWhile([1, 2, 3, 1], (n) => n < 3); // [1, 2]
 * ```
 */
export function takeWhile<T, S extends T>(
	array: readonly T[],
	predicate: (value: T, index: number, array: readonly T[]) => value is S,
): S[];
/** {@link takeWhile} with a predicate that is not a type guard. */
export function takeWhile<T>(
	array: readonly T[],
	predicate: (value: T, index: number, array: readonly T[]) => unknown,
): T[];
export function takeWhile<T>(
	array: readonly T[],
	predicate: (value: T, index: number, array: readonly T[]) => unknown,
): T[] {
	return sliceWhile(array, predicate, "taken");
}
