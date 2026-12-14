import {
	assertNotHugeSparse,
	walkArray,
	hasArrayIndex,
} from "../../internal/sparse.ts";

function isIterable(x: unknown): x is Iterable<unknown> {
	if (x == null) return false;
	return typeof (x as Iterable<unknown>)[Symbol.iterator] === "function";
}

/**
 * Return `value` typed as an iterable, or throw `TypeError` before allocating if it is not
 * iterable.
 */
export function requireIterable<T>(value: unknown): Iterable<T> {
	if (!isIterable(value)) throw new TypeError("expected an iterable");
	return value as Iterable<T>;
}

/**
 * True when `value` is an array using the built-in array iterator, so iterating over it visits
 * every index up to `length`, including holes. An array with its own or a subclass's
 * `[Symbol.iterator]` iterates as that method defines and is treated like any other iterable.
 */
export function iteratesAsArray(value: unknown): value is unknown[] {
	return (
		Array.isArray(value) && value[Symbol.iterator] === Array.prototype.values
	);
}

/**
 * Copy an iterable into a new plain array with the values yielded by iterating it (holes read as
 * `undefined`). The copy never goes through `slice`, so an Array subclass's `Symbol.species`
 * cannot determine the result's class. Throws `TypeError` for non-iterables and `RangeError` for
 * huge sparse arrays, both before allocating.
 */
export function arrayFromIterable<T>(value: unknown): T[] {
	const it = requireIterable<T>(value);
	if (iteratesAsArray(it)) assertNotHugeSparse(it, hasArrayIndex);
	const out: T[] = [];
	for (const x of it) out.push(x);
	return out;
}

/**
 * Map an iterable into a new array. Throws `TypeError` for non-iterables and `RangeError` for huge
 * sparse arrays, both before allocating.
 */
export function arrayFromIterableMap<U>(
	value: unknown,
	mapFn: (item: unknown, index: number) => U,
): U[] {
	const it = requireIterable(value);
	if (iteratesAsArray(it)) assertNotHugeSparse(it, hasArrayIndex);
	const out: U[] = [];
	let i = 0;
	for (const x of it) {
		out.push(mapFn(x, i));
		i++;
	}
	return out;
}

/**
 * Visit array elements in time proportional to the number of own elements: each own value, and
 * each run of holes once as `undefined` at the run's start index. Return `false` from `visit` to
 * stop.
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
