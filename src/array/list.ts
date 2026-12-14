import { assertNotHugeSparse } from "../internal/sparse.ts";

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
