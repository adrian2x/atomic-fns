/**
 * True for strings and non-null objects whose `length` is a nonnegative safe integer.
 * The property can be inherited or supplied by a getter. No indexed properties are
 * required, so `{ length: 2 }` qualifies. Functions are excluded even though they have
 * a `length`. Unlike generic array methods such as `Array.prototype.slice`, this guard
 * does not coerce `length`.
 *
 * The guard is one-sided. A `false` result does not rule out a `{ length: number }` type.
 * @param value Any value.
 * @returns Whether `value` is array-like.
 * @example
 * ```ts
 * isArrayLike([1, 2]); // true
 * isArrayLike("abc"); // true
 * isArrayLike({ length: 1, 0: "a" }); // true
 * isArrayLike({ length: -1 }); // false
 * isArrayLike(() => {}); // false
 * ```
 */
export function isArrayLike(value: unknown): value is ArrayLike<unknown> {
	if (typeof value === "string") return true;
	if (value === null || typeof value !== "object") return false;
	const { length } = value as { length?: unknown };
	return (
		typeof length === "number" && Number.isSafeInteger(length) && length >= 0
	);
}
