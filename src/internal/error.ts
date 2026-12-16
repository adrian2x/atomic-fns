const objectTag = Function.prototype.call.bind(Object.prototype.toString) as (
	value: unknown,
) => string;

/**
 * Recognizes `Error`, its subclasses and `DOMException` across realms. Bun 1.4.5's native
 * `Error.isError` returns false for `DOMException`, so the second check covers it.
 */
export function isError(value: unknown): value is Error {
	return Error.isError(value) || isDOMException(value);
}

function isDOMException(value: unknown): boolean {
	return value instanceof Object
		? value instanceof DOMException
		: objectTag(value) === "[object DOMException]";
}
