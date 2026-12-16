const objectTag = Function.prototype.call.bind(Object.prototype.toString) as (
	value: unknown,
) => string;

/**
 * Recognizes `Error`, its subclasses and `DOMException` across realms. Returns true for
 * `DOMException` even on Bun 1.4.5, whose native `Error.isError` incorrectly returns false.
 *
 * For `value instanceof Object`, checks the local prototype chain. Prototype checks can
 * trigger proxy traps and propagate their exceptions. A reparented error can fail, and
 * `Object.create(DOMException.prototype)` can pass without a custom tag, yet `hash` or
 * `isEqual` can throw when reading its `name` or `message`.
 *
 * For other values, checks the object tag. A forged tag can pass, a custom tag can hide
 * an error, and a `Symbol.toStringTag` getter can run and throw.
 * @param value Any value.
 * @returns Whether `value` is an error.
 * @example
 * ```ts
 * isError(new TypeError("x")); // true
 * isError(new DOMException("Aborted", "AbortError")); // true
 * isError({ name: "Error", message: "x" }); // false
 * ```
 */
export function isError(value: unknown): value is Error {
	if (value instanceof Object) {
		return value instanceof Error || value instanceof DOMException;
	}
	const tag = objectTag(value);
	return tag === "[object Error]" || tag === "[object DOMException]";
}
