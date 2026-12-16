import { assertFunction } from "../function/shared.ts";

type KeyOf<T> = (value: T) => unknown;
type Equals<T> = (a: T, b: T) => unknown;

const identity = <T>(value: T): T => value;

function splitLast<T, F>(
	rest: readonly unknown[],
	what: string,
): [Iterable<T>[], F] {
	const fn = rest[rest.length - 1];
	if (typeof fn !== "function") {
		throw new TypeError(`the last argument must be ${what}, got ${typeof fn}`);
	}
	// TypeScript cannot split a tuple whose rest element comes first, so the halves are cast.
	return [rest.slice(0, -1) as Iterable<T>[], fn as F];
}

// The types say Iterable, but xor and xorBy also accept array-likes without an iterator at runtime.
function iterableOf<T>(input: Iterable<T>): Iterable<T> {
	return typeof (input as { [Symbol.iterator]?: unknown } | null | undefined)?.[
		Symbol.iterator
	] === "function"
		? input
		: Array.from(input as unknown as ArrayLike<T>);
}

function keepFirstByKey<T>(
	lists: Iterable<Iterable<T>>,
	keyOf: (value: T) => unknown,
	keep: (key: unknown) => boolean,
): T[] {
	const seen = new Set<unknown>();
	const out: T[] = [];
	for (const list of lists) {
		for (const value of list) {
			const key = keyOf(value);
			if (seen.has(key)) continue;
			seen.add(key);
			if (keep(key)) out.push(value);
		}
	}
	return out;
}

function keySet<T>(
	list: Iterable<T>,
	keyOf: (value: T) => unknown,
): Set<unknown> {
	const keys = new Set<unknown>();
	for (const value of list) keys.add(keyOf(value));
	return keys;
}

function keepFirstByEquals<T>(
	lists: Iterable<Iterable<T>>,
	equals: (a: T, b: T) => unknown,
	keep: (value: T) => boolean,
): T[] {
	const out: T[] = [];
	for (const list of lists) {
		for (const value of list) {
			if (out.some((kept) => equals(value, kept)) || !keep(value)) continue;
			out.push(value);
		}
	}
	return out;
}

/**
 * `array` without the later elements that produce the same key as an earlier one. Use
 * `[...new Set(array)]` for plain `uniq`.
 * @param array The array to read.
 * @param keyOf Returns the key for an element, compared with SameValueZero.
 * @returns A new array of the first element for each key.
 * @example
 * ```ts
 * uniqBy([2.1, 1.2, 2.3], Math.floor); // [2.1, 1.2]
 * ```
 */
export function uniqBy<T>(
	array: Iterable<T>,
	keyOf: (value: T) => unknown,
): T[] {
	assertFunction(keyOf, "keyOf");
	return keepFirstByKey([array], keyOf, () => true);
}

/**
 * `array` without the later elements that `equals` matches to an earlier one. The number of
 * comparisons is at most the input length times the number of kept elements, which is quadratic in
 * the input size.
 * @param array The array to read.
 * @param equals Returns truthy when two elements count as the same; receives the element under test
 *   first and the kept element second.
 * @returns A new array of the first element of each group.
 * @example
 * ```ts
 * uniqWith([{ x: 1 }, { x: 1 }], (a, b) => a.x === b.x); // [{ x: 1 }]
 * ```
 */
export function uniqWith<T>(
	array: Iterable<T>,
	equals: (a: T, b: T) => unknown,
): T[] {
	assertFunction(equals, "equals");
	return keepFirstByEquals([array], equals, () => true);
}

/**
 * The distinct values from `array` that do not appear in any of `others`.
 * @param array The array to keep values from.
 * @param others The arrays whose values to exclude.
 * @returns A new array, in the order of `array`.
 * @example
 * ```ts
 * difference([2, 1, 2, 3], [2]); // [1, 3]
 * ```
 */
export function difference<T>(
	array: Iterable<T>,
	...others: Iterable<T>[]
): T[] {
	return differenceBy(array, ...others, identity);
}

/**
 * Like {@link difference}, but compares values by the key that `keyOf` returns for each one; the
 * key function comes last.
 * @param array The array to keep values from.
 * @param rest The arrays to exclude, followed by the key function.
 * @returns A new array, in the order of `array`.
 * @throws {TypeError} when the last argument is not a function.
 * @example
 * ```ts
 * differenceBy([2.1, 1.2], [2.3], Math.floor); // [1.2]
 * ```
 */
export function differenceBy<T>(
	array: Iterable<T>,
	...rest: [...others: Iterable<T>[], keyOf: (value: T) => unknown]
): T[] {
	const [others, keyOf] = splitLast<T, KeyOf<T>>(rest, "a key function");
	const excluded = new Set<unknown>();
	for (const other of others)
		for (const value of other) excluded.add(keyOf(value));
	return keepFirstByKey([array], keyOf, (key) => !excluded.has(key));
}

/**
 * Like {@link difference}, but uses `equals` to decide which values match; the equality function
 * comes last.
 * @param array The array to keep values from.
 * @param rest The arrays to exclude, followed by the equality function, which receives the element
 *   under test first and the kept or excluded element second.
 * @returns A new array, in the order of `array`.
 * @throws {TypeError} when the last argument is not a function.
 * @example
 * ```ts
 * differenceWith([{ x: 1 }, { x: 2 }], [{ x: 1 }], (a, b) => a.x === b.x); // [{ x: 2 }]
 * ```
 */
export function differenceWith<T>(
	array: Iterable<T>,
	...rest: [...others: Iterable<T>[], equals: (a: T, b: T) => unknown]
): T[] {
	const [others, equals] = splitLast<T, Equals<T>>(
		rest,
		"an equality function",
	);
	const excluded = others.flatMap((other) => [...other]);
	return keepFirstByEquals(
		[array],
		equals,
		(value) => !excluded.some((other) => equals(value, other)),
	);
}

/**
 * The distinct values from the first array that appear in every other array.
 * @param arrays The arrays to intersect.
 * @returns A new array, in the order of the first array; `[]` when no arrays are given.
 * @example
 * ```ts
 * intersection([2, 1, 2], [2, 3], [4, 2]); // [2]
 * ```
 */
export function intersection<T>(...arrays: Iterable<T>[]): T[] {
	return intersectionBy(...arrays, identity);
}

/**
 * Like {@link intersection}, but compares values by the key that `keyOf` returns for each one; the
 * key function comes last.
 * @param rest The arrays to intersect, followed by the key function.
 * @returns A new array, in the order of the first array.
 * @throws {TypeError} when the last argument is not a function.
 * @example
 * ```ts
 * intersectionBy([2.1, 1.2], [2.3], Math.floor); // [2.1]
 * ```
 */
export function intersectionBy<T>(
	...rest: [...arrays: Iterable<T>[], keyOf: (value: T) => unknown]
): T[] {
	const [arrays, keyOf] = splitLast<T, KeyOf<T>>(rest, "a key function");
	if (arrays.length === 0) return [];
	const others = arrays.slice(1).map((other) => keySet(other, keyOf));
	return keepFirstByKey([arrays[0]], keyOf, (key) =>
		others.every((keys) => keys.has(key)),
	);
}

/**
 * The distinct values across all `arrays`, in order of first appearance.
 * @param arrays The arrays to join.
 * @returns A new array.
 * @example
 * ```ts
 * union([2], [1, 2], [3]); // [2, 1, 3]
 * ```
 */
export function union<T>(...arrays: Iterable<T>[]): T[] {
	return keepFirstByKey(arrays, identity, () => true);
}

/**
 * Like {@link union}, but compares values by the key that `keyOf` returns for each one; the key
 * function comes last.
 * @param rest The arrays to join, followed by the key function.
 * @returns A new array of the first value for each key.
 * @throws {TypeError} when the last argument is not a function.
 * @example
 * ```ts
 * unionBy([2.1], [1.2, 2.3], Math.floor); // [2.1, 1.2]
 * ```
 */
export function unionBy<T>(
	...rest: [...arrays: Iterable<T>[], keyOf: (value: T) => unknown]
): T[] {
	const [arrays, keyOf] = splitLast<T, KeyOf<T>>(rest, "a key function");
	return keepFirstByKey(arrays, keyOf, () => true);
}

/**
 * The distinct values that appear in exactly one of `arrays` (the symmetric difference for two
 * arrays), in order of first appearance.
 * @param arrays The arrays to compare.
 * @returns A new array.
 * @example
 * ```ts
 * xor([2, 1], [2, 3]); // [1, 3]
 * xor([1], [1], [1]); // []
 * ```
 */
export function xor<T>(...arrays: Iterable<T>[]): T[] {
	return xorBy(...arrays, identity);
}

/**
 * Like {@link xor}, but compares values by the key that `keyOf` returns for each one; the key
 * function comes last.
 * @param rest The arrays to compare, followed by the key function.
 * @returns A new array of the first value for each key that appears in only one array.
 * @throws {TypeError} when the last argument is not a function.
 * @example
 * ```ts
 * xorBy([2.1, 1.2], [2.3], Math.floor); // [1.2]
 * ```
 */
export function xorBy<T>(
	...rest: [...arrays: Iterable<T>[], keyOf: (value: T) => unknown]
): T[] {
	const [arrays, keyOf] = splitLast<T, KeyOf<T>>(rest, "a key function");
	const firstByKey = new Map<
		unknown,
		{ arrayIndex: number; value: T } | null
	>();
	for (let arrayIndex = 0; arrayIndex < arrays.length; arrayIndex++) {
		for (const value of iterableOf(arrays[arrayIndex])) {
			const key = keyOf(value);
			const first = firstByKey.get(key);
			if (first === undefined) firstByKey.set(key, { arrayIndex, value });
			// null keeps an excluded key so a later array cannot reintroduce it.
			else if (first !== null && first.arrayIndex !== arrayIndex)
				firstByKey.set(key, null);
		}
	}
	const out: T[] = [];
	for (const first of firstByKey.values()) {
		if (first !== null) out.push(first.value);
	}
	return out;
}
