import { sameValueZero } from "../internal/compare.ts";
import {
	closeIterator,
	closeThenThrow,
	isObject,
} from "../internal/iterator.ts";

const noArgs: [] = [];

/**
 * Searches a direct synchronous iterator by SameValueZero after consuming `skippedElements` values
 * (default 0). A match closes the iterator before returning true. Exhaustion returns false.
 * A skip of `Infinity` consumes the iterator to exhaustion. Errors from iteration or closing
 * on a match propagate. Skip validation precedes the `next` lookup. An invalid skip closes the
 * iterator and preserves the validation error. Use `includes` to search collections and strings.
 * @see https://github.com/tc39/proposal-iterator-includes
 * @param iterator - A synchronous iterator with a `next()` method.
 * @param searchElement - The value to find.
 * @param skippedElements - The number of yielded values to skip.
 * @returns Whether the iterator yielded a match after the skip.
 * @throws {TypeError} For a malformed iterator, a non-number skip other than undefined,
 * or a non-integral skip other than either infinity.
 * @throws {RangeError} For a negative integral skip, `-Infinity`, or a finite skip above
 * `Number.MAX_SAFE_INTEGER`.
 * @example
 * ```ts
 * iteratorIncludes([1, NaN, 3].values(), NaN, 1); // true
 * ```
 */
export function iteratorIncludes(
	iterator: {
		next(): { done?: boolean; value?: unknown };
		return?: ((...args: never[]) => object) | null;
	},
	searchElement: unknown,
	skippedElements = 0,
): boolean {
	if (!isObject(iterator)) throw new TypeError("expected an iterator object");
	if (skippedElements !== 0 && skippedElements !== Infinity) {
		if (skippedElements !== -Infinity && !Number.isInteger(skippedElements))
			closeThenThrow(
				iterator,
				new TypeError("expected an integral skip or Infinity"),
			);
		if (skippedElements < 0 || skippedElements > Number.MAX_SAFE_INTEGER)
			closeThenThrow(iterator, new RangeError("iterator skip out of range"));
	}

	const next = iterator.next;
	let remaining = skippedElements;
	while (true) {
		const step = Reflect.apply(next, iterator, noArgs);
		if (!isObject(step))
			throw new TypeError("iterator next must produce an object");
		if (step.done) return false;
		const value = step.value;
		if (remaining > 0) remaining--;
		else if (sameValueZero(value, searchElement)) {
			closeIterator(iterator);
			return true;
		}
	}
}
