/**
 * Sampling and permutation: `sample`, `sampleSize` and `shuffle`. Every function uses
 * `Math.random` unless passed `{ random }`, a function that returns numbers in `[0, 1)`.
 * `Math.random` is not cryptographically secure, so do not use it for tokens, keys or anything
 * secret; use `crypto.getRandomValues` instead.
 * @module random
 */
import {
	type Collection,
	type CollectionValue,
	collectValues,
} from "../collections/shape.ts";
import { isEnumerable } from "../internal/keys.ts";
import { typedArrayLength } from "../internal/kind.ts";

/**
 * The random source option every function in `atomic-fns/random` takes.
 * @example
 * ```ts
 * const options: RandomOptions = { random: () => 0 };
 * sample([1, 2, 3], options); // 1
 * ```
 */
export interface RandomOptions {
	/** Returns numbers in `[0, 1)`, like `Math.random` (the default). */
	random?: () => number;
}

const TWO_32 = 2 ** 32;
const TWO_53 = 2 ** 53;

/** Maximum number of candidates before the sampler falls back to the upper bound. */
const MAX_CANDIDATES = 64;

/** Below this count, sampling a longer array reads only the selected positions. */
const MIN_COPY_SAMPLE = 5;

/** The source specified in `options`, checked on every draw against the `[0, 1)` contract. */
function sourceOf(options: RandomOptions | undefined): () => number {
	const source = options?.random ?? Math.random;
	if (typeof source !== "function")
		throw new TypeError("random must be a function");
	return () => {
		const r: unknown = source();
		if (typeof r !== "number")
			throw new TypeError("random must return a number");
		if (!(r >= 0 && r < 1))
			throw new RangeError("random must return a number in [0, 1)");
		return r;
	};
}

/** The top 32 bits of one draw, which every source with at least 32 bits of precision fills. */
function draw32(source: () => number): number {
	return Math.floor(source() * TWO_32);
}

/** 53 random bits from two 32-bit chunks, so no bit depends on the precision of the source. */
function draw53(source: () => number): number {
	const high21 = Math.floor(draw32(source) / 2 ** 11);
	return high21 * TWO_32 + draw32(source);
}

function uniformIndex(min: number, max: number, source: () => number): number {
	const span = max - min + 1;
	// Typed arrays can have more than 2^32 elements.
	const narrow = span <= TWO_32;
	const drawSize = narrow ? TWO_32 : TWO_53;
	const bucket = (drawSize - (drawSize % span)) / span;
	for (let attempt = 0; attempt < MAX_CANDIDATES; attempt++) {
		const draw = narrow ? draw32(source) : draw53(source);
		const value = min + (draw - (draw % bucket)) / bucket;
		if (value <= max) return value;
	}
	return max;
}

/** Moves `size` uniformly drawn items to the front of `items` using Fisher-Yates and keeps them. */
function drawInPlace<T>(items: T[], size: number, source: () => number): T[] {
	for (let i = 0; i < size && i < items.length - 1; i++) {
		const j = uniformIndex(i, items.length - 1, source);
		[items[i], items[j]] = [items[j], items[i]];
	}
	items.length = size;
	return items;
}

function indexedLength(collection: Collection): number | undefined {
	if (Array.isArray(collection)) return collection.length;
	if (typeof collection === "object" && collection !== null)
		return typedArrayLength(collection);
	return undefined;
}

function drawPresentIndices(
	collection: object,
	length: number,
	size: number,
	source: () => number,
): number[] | undefined {
	const indices: number[] = [];
	const displaced = new Map<number, number>();
	for (let i = 0; i < size; i++) {
		const j = i < length - 1 ? uniformIndex(i, length - 1, source) : i;
		const index = displaced.get(j) ?? j;
		if (Array.isArray(collection) && !isEnumerable(collection, index)) {
			return undefined;
		}
		displaced.set(j, displaced.get(i) ?? i);
		indices.push(index);
	}
	return indices;
}

/**
 * Returns a random value from a collection, or `undefined` when it has no values. Collections
 * follow the `atomic-fns/collections` shapes: an object yields its own enumerable values, an array
 * its elements (skipping holes), a string its code points, a `Map` or `Set` its values, and any
 * other iterable its items. For arrays and typed arrays, only selected positions are read unless an
 * array hole triggers a full scan. Sparse arrays may consume extra draws, so their seeded results
 * can differ from sampling their collected values.
 * @param collection The collection to draw from.
 * @param options `random`, the source of randomness.
 * @returns The value drawn.
 * @throws {TypeError} when `random` is not a function or returns a non-number.
 * @throws {RangeError} when `random` returns a number outside `[0, 1)`.
 * @example
 * ```ts
 * sample([1, 2, 3]); // 1, 2 or 3
 * sample({ a: 1, b: 2 }); // 1 or 2
 * ```
 */
export function sample<C extends Collection>(
	collection: C,
	options?: RandomOptions,
): CollectionValue<C> | undefined {
	const source = sourceOf(options);
	const length = indexedLength(collection);
	if (length !== undefined) {
		if (length === 0) return undefined;
		const index = uniformIndex(0, length - 1, source);
		if (!Array.isArray(collection) || isEnumerable(collection, index)) {
			return (collection as ArrayLike<CollectionValue<C>>)[index];
		}
	}
	const items = collectValues(collection);
	if (items.length === 0) return undefined;
	return items[uniformIndex(0, items.length - 1, source)];
}

/**
 * Returns `n` values from distinct positions in a collection, in random order, or all values when
 * the collection has fewer than `n`. Sampling follows {@link sample}, including its collection
 * shapes and sparse-array behavior. Full samples, as well as samples of at least five values
 * covering at least half of an array or typed array, copy its values before drawing. Smaller
 * partial samples read only selected positions unless a missing position triggers a full scan. When
 * `n` is 0, no values are read.
 * @param collection The collection to draw from.
 * @param n Number of values to draw.
 * @param options `random`, the source of randomness.
 * @returns The values drawn.
 * @throws {TypeError} when `n` is not a number, or when `random` is not a function or returns a
 *   non-number.
 * @throws {RangeError} when `n` is not a non-negative safe integer or `random` returns a number
 *   outside `[0, 1)`.
 * @example
 * ```ts
 * sampleSize([1, 2, 3], 2); // two of them, such as [3, 1]
 * sampleSize([1, 2, 3], 4); // all three, shuffled
 * ```
 */
export function sampleSize<C extends Collection>(
	collection: C,
	n: number,
	options?: RandomOptions,
): CollectionValue<C>[] {
	if (typeof n !== "number") throw new TypeError("n must be a number");
	if (!Number.isSafeInteger(n) || n < 0)
		throw new RangeError("n must be a non-negative safe integer");
	const source = sourceOf(options);
	if (n === 0) return [];
	const length = indexedLength(collection);
	const readsDrawnPositionsOnly =
		length !== undefined &&
		n < length &&
		(n < MIN_COPY_SAMPLE || n < length / 2);
	if (readsDrawnPositionsOnly) {
		const indices = drawPresentIndices(collection as object, length, n, source);
		if (indices !== undefined) {
			const items = collection as ArrayLike<CollectionValue<C>>;
			return indices.map((index) => items[index]);
		}
	}
	const items = collectValues(collection);
	return drawInPlace(items, Math.min(n, items.length), source);
}

/**
 * Returns the values of a collection in random order using a Fisher-Yates shuffle. It never mutates
 * `collection`; collections follow the shapes of {@link sample}.
 * @param collection The collection to shuffle.
 * @param options `random`, the source of randomness.
 * @returns A new array of the values.
 * @throws {TypeError} when `random` is not a function or returns a non-number.
 * @throws {RangeError} when `random` returns a number outside `[0, 1)`.
 * @example
 * ```ts
 * shuffle([1, 2, 3, 4]); // such as [3, 1, 4, 2]
 * ```
 */
export function shuffle<C extends Collection>(
	collection: C,
	options?: RandomOptions,
): CollectionValue<C>[] {
	const source = sourceOf(options);
	const items = collectValues(collection);
	return drawInPlace(items, items.length, source);
}
