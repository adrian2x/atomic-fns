export function isObject(value: unknown): value is object {
	if (typeof value === "object") return value !== null;
	// Browsers report typeof document.all as "undefined" even though it is an object.
	return (
		typeof value === "function" ||
		(typeof value === "undefined" && value !== undefined)
	);
}

export function closeIterator(iterator: { return?: unknown }): void {
	const close = iterator.return;
	if (close == null) return;
	if (!isObject(Reflect.apply(close as () => unknown, iterator, [])))
		throw new TypeError("iterator return must produce an object");
}

export function closeThenThrow(
	iterator: { return?: unknown },
	error: Error,
): never {
	try {
		closeIterator(iterator);
	} catch {
		// IteratorClose preserves an existing throw completion.
	}
	throw error;
}
