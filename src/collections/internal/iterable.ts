import {
	assertNotHugeSparse,
	hasArrayIndex,
	walkArray,
} from "../../internal/sparse.ts";

export function requireIteratorMethod<T>(
	value: unknown,
): Iterable<T>[typeof Symbol.iterator] {
	const method =
		value == null ? undefined : (value as Iterable<T>)[Symbol.iterator];
	if (typeof method !== "function") throw new TypeError("expected an iterable");
	return method;
}

const arrayValues = Array.prototype.values;
const arrayValuesSource = Function.prototype.toString.call(arrayValues);
const arrayIteratorNext = arrayValues.call([]).next;

/** Whether the resolved method is the native array values iterator, including across realms. */
export function isArrayIterator(
	method: Iterable<unknown>[typeof Symbol.iterator],
): boolean {
	if (method === arrayValues) return true;
	if (Function.prototype.toString.call(method) !== arrayValuesSource)
		return false;
	// Other natives can share the same source text. Check the iterator brand on an empty array.
	try {
		arrayIteratorNext.call(Reflect.apply(method, [], []));
		return true;
	} catch {
		return false;
	}
}

/** Iterate with the resolved method and the original receiver. */
export function withIterator<T>(
	value: unknown,
	method: Iterable<T>[typeof Symbol.iterator],
): Iterable<T> {
	return {
		[Symbol.iterator]: () => Reflect.apply(method, value, []),
	};
}

/** Retain the iterator after validation. */
export function requireIterable<T>(value: unknown): Iterable<T> {
	return withIterator(value, requireIteratorMethod<T>(value));
}

/** Retain the iterator after validation and guard native iteration on huge sparse arrays. */
export function checkedIterable<T>(value: unknown): Iterable<T> {
	const method = requireIteratorMethod<T>(value);
	if (Array.isArray(value) && isArrayIterator(method))
		assertNotHugeSparse(value, hasArrayIndex);
	return withIterator(value, method);
}

/**
 * Copy an iterable into a new plain array with the values yielded by iterating it (holes read as
 * `undefined`). The copy never goes through `slice`, so an Array subclass's `Symbol.species`
 * cannot determine the result's class. Throws `TypeError` for non-iterables and `RangeError` for
 * huge sparse arrays, both before allocating.
 */
export function arrayFromIterable<T>(value: unknown): T[] {
	return Array.from(checkedIterable<T>(value));
}

/**
 * Map an iterable into a new array. Throws `TypeError` for non-iterables and `RangeError` for huge
 * sparse arrays, both before allocating.
 */
export function arrayFromIterableMap<U>(
	value: unknown,
	mapFn: (item: unknown, index: number) => U,
): U[] {
	return Array.from(checkedIterable(value), mapFn);
}

/**
 * Visit indices present according to `in` until the sparse walk switches to own enumerable
 * indices. Visit each hole run once as `undefined` at its start. Return `false` to stop.
 */
export function forEachArrayElement<T>(
	arr: T[],
	visit: (value: T, index: number) => boolean | undefined,
): void {
	walkArray(
		arr,
		(ev) => {
			const result =
				ev.kind === "value"
					? visit(ev.value as T, ev.index)
					: visit(undefined as T, ev.start);
			return result === false ? false : undefined;
		},
		hasArrayIndex,
	);
}
