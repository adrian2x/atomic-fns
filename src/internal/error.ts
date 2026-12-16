const objectTag = Function.prototype.call.bind(Object.prototype.toString) as (
	value: unknown,
) => string;

/**
 * Recognizes `Error`, its subclasses and `DOMException` across realms. Bun 1.4.5's native
 * `Error.isError` returns false for `DOMException`, so this does not delegate to it.
 */
export function isError(value: unknown): value is Error {
	if (value instanceof Object) {
		return value instanceof Error || value instanceof DOMException;
	}
	const tag = objectTag(value);
	return tag === "[object Error]" || tag === "[object DOMException]";
}
