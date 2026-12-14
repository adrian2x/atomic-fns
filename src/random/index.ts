/**
 * Random numbers and draws: `random`, `randomInt`, `sample`, `sampleSize` and `shuffle`. Every
 * function uses `Math.random` unless passed `{ random }`, a function that returns numbers in
 * `[0, 1)`. `Math.random` is not cryptographically secure, so do not use it for tokens, keys or
 * anything secret; use `atomic-fns/id` or `crypto.getRandomValues` instead.
 * @module random
 */
import { values } from "../collections/entries.ts";
import {
	type Collection,
	type CollectionValue,
	eachEntry,
} from "../collections/shape.ts";
import { isEnumerable } from "../internal/keys.ts";
import { typedArrayLength } from "../internal/kind.ts";

/**
 * The random source option every function in `atomic-fns/random` takes.
 * @example
 * ```ts
 * const options: RandomOptions = { random: () => 0 };
 * randomInt(1, 6, options); // 1
 * ```
 */
export interface RandomOptions {
	/** Returns numbers in `[0, 1)`, like `Math.random` (the default). */
	random?: () => number;
}

/**
 * Options for {@link random}.
 * @example
 * ```ts
 * const options: RandomNumberOptions = { float: true };
 * random(1, 6, options);
 * ```
 */
export interface RandomNumberOptions extends RandomOptions {
	/** Return a float in `[min, max)` even when both bounds are integers. */
	float?: boolean;
}

const TWO_32 = 2 ** 32;
const TWO_53 = 2 ** 53;

const MAX_CANDIDATES = 64;

function isOptionsArgument(x: unknown): x is RandomNumberOptions {
	return typeof x === "object" && x !== null;
}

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

function uniformInt(min: number, max: number, source: () => number): number {
	// A span of up to 2^32 values uses one 32-bit draw; a wider span uses a 53-bit draw, and a span
	// wider than 2^53 adds a coin flip for the top bit.
	const narrow = max - min < TWO_32;
	const wide = max - min >= TWO_53;
	const drawSize = narrow ? TWO_32 : TWO_53;
	const span = wide ? TWO_53 : max - min + 1;
	const bucket = (drawSize - (drawSize % span)) / span;
	for (let attempt = 0; attempt < MAX_CANDIDATES; attempt++) {
		const draw = narrow ? draw32(source) : draw53(source);
		const top = wide && source() >= 0.5 ? TWO_53 : 0;
		const value = min + top + (draw - (draw % bucket)) / bucket;
		if (value <= max) return value;
	}
	throw new RangeError(
		`Failed to draw an integer after ${MAX_CANDIDATES} rejected candidates`,
	);
}

/** Moves `size` uniformly drawn items to the front of `items` using Fisher-Yates and keeps them. */
function drawInPlace<T>(items: T[], size: number, source: () => number): T[] {
	for (let i = 0; i < size && i < items.length - 1; i++) {
		const j = uniformInt(i, items.length - 1, source);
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
		const j = uniformInt(i, length - 1, source);
		const index = displaced.get(j) ?? j;
		if (!isEnumerable(collection, index)) return undefined;
		displaced.set(j, displaced.get(i) ?? i);
		indices.push(index);
	}
	return indices;
}

/**
 * Draws a random integer from `min` to `max` (inclusive), across any span of safe integers.
 * With an independent, uniform source of draws in [0, 1) with at least 32 bits of precision,
 * rejection sampling gives every accepted integer the same probability. Each candidate uses
 * one to three source draws, depending on the span.
 * @param min The lower bound (inclusive).
 * @param max The upper bound (inclusive).
 * @param options `random`, the source of randomness.
 * @returns The integer.
 * @throws {TypeError} when a bound is not a number, or when `random` is not a function or returns a
 *   non-number.
 * @throws {RangeError} when a bound is not a safe integer, `max < min`, or `random` returns a
 *   number outside `[0, 1)`. Also thrown after 64 rejected candidates.
 * @example
 * ```ts
 * randomInt(1, 6); // a die roll
 * ```
 */
export function randomInt(
	min: number,
	max: number,
	options?: RandomOptions,
): number {
	if (typeof min !== "number" || typeof max !== "number") {
		throw new TypeError("min and max must be numbers");
	}
	if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)) {
		throw new RangeError("min and max must be safe integers");
	}
	if (max < min) throw new RangeError("max must be >= min");
	return uniformInt(min, max, sourceOf(options));
}

/**
 * Returns a random number from `min` (default 0) to `max` (default 1), as in lodash: an integer
 * with both bounds inclusive, or a float in `[min, max)` when `float` is set or either bound is not
 * a safe integer. When only one number is given, it is used as `max`.
 * @param min The lower bound, or `max` when it is the only number.
 * @param max The upper bound.
 * @param options `float` and `random`.
 * @returns The random number.
 * @throws {TypeError} when a bound is not a number, or when `random` is not a function or returns a
 *   non-number.
 * @throws {RangeError} when a bound is not finite, `max < min`, or `random` returns a number
 *   outside `[0, 1)`. Integer sampling also throws after 64 rejected candidates.
 * @example
 * ```ts
 * random(5); // an integer from 0 to 5
 * random(1.5, 2.5); // a float in [1.5, 2.5)
 * random(0, 1, { float: true }); // a float in [0, 1)
 * ```
 */
export function random(options?: RandomNumberOptions): number;
/** A random number from 0 to `max`. */
export function random(max: number, options?: RandomNumberOptions): number;
/** A random number from `min` to `max`. */
export function random(
	min: number,
	max: number,
	options?: RandomNumberOptions,
): number;
/**
 * @param first `min`, `max`, or the options.
 * @param second `max`, or the options.
 * @param third The options.
 */
export function random(
	first?: number | RandomNumberOptions,
	second?: number | RandomNumberOptions,
	third?: RandomNumberOptions,
): number {
	const options = [first, second, third].find(isOptionsArgument);
	const bounds: number[] = [];
	for (const bound of [first, second]) {
		if (bound === undefined || isOptionsArgument(bound)) continue;
		if (typeof bound !== "number")
			throw new TypeError("min and max must be numbers");
		bounds.push(bound);
	}
	const [min, max] = bounds.length === 2 ? bounds : [0, bounds[0] ?? 1];
	if (!Number.isFinite(min) || !Number.isFinite(max)) {
		throw new RangeError("min and max must be finite");
	}
	if (max < min) throw new RangeError("max must be >= min");
	const source = sourceOf(options);
	if (
		!options?.float &&
		Number.isSafeInteger(min) &&
		Number.isSafeInteger(max)
	) {
		return uniformInt(min, max, source);
	}
	const r = source();
	const value = min * (1 - r) + max * r;
	return value >= min && value < max ? value : min;
}

/**
 * Returns a random value from a collection, or `undefined` when it has no values. Collections
 * follow the `atomic-fns/collections` shapes: an object yields its own enumerable values, an array
 * its elements (skipping holes), a string its code points, a `Map` or `Set` its values, and any
 * other iterable its items. For arrays and typed arrays, if the selected position is not an own
 * enumerable index, sampling collects the present values and draws again. This may consume extra
 * draws, so seeded results can differ from sampling the collected values directly.
 * Records and recognized Maps and Sets are collected before the first index draw. They use one
 * index draw when nonempty, including singletons. Keep native prototypes intact so Maps and
 * Sets are recognized even when they supply an iterator.
 * Strings and other iterables are read to the end in one pass, retaining one value. The input
 * must be finite. Sampling makes an index draw for each value after the first, before advancing
 * the iterator. During these draws, `random` must leave the input unchanged. Seeded results for
 * strings and other iterables can differ from 2.x and from sampling an array of the same values.
 * @param collection The collection to draw from.
 * @param options `random`, the source of randomness.
 * @returns The value drawn.
 * @throws {TypeError} when `random` is not a function or returns a non-number.
 * @throws {RangeError} when `random` returns a number outside `[0, 1)` or an index draw rejects
 *   64 consecutive candidates.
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
	if (length === undefined) {
		let items: CollectionValue<C>[] | undefined;
		let selected: CollectionValue<C> | undefined;
		let index = 0;
		eachEntry(
			collection,
			(value) => {
				(items ??= []).push(value as CollectionValue<C>);
			},
			(value) => {
				if (index === 0 || uniformInt(0, index, source) === 0)
					selected = value as CollectionValue<C>;
				index++;
			},
		);
		return items === undefined
			? selected
			: items[uniformInt(0, items.length - 1, source)];
	}
	if (length === 0) return undefined;
	const index = uniformInt(0, length - 1, source);
	const indexed = collection as ArrayLike<CollectionValue<C>>;
	if (isEnumerable(indexed, index)) {
		return indexed[index];
	}
	const items = values(collection);
	if (items.length === 0) return undefined;
	return items[uniformInt(0, items.length - 1, source)];
}

/**
 * Returns `n` values from distinct positions in a collection, in random order, or all values when
 * the collection has fewer than `n`. Sampling follows {@link sample}, including its collection
 * shapes and sparse-array behavior. For arrays and typed arrays, when `0 < n < length`, all
 * positions are drawn before reading their values. If a selected position is missing during the
 * draw or before its value is read, sampling collects the present values and draws again.
 * Collecting values can run getters for previously read positions again. Full indexed samples
 * collect values before drawing. Records and recognized Maps and Sets do the same.
 * These snapshots make one index draw per returned value, skipping the draw when only one
 * position remains.
 * Strings and other finite iterables are read to the end in one pass, retaining up to `n` values.
 * Sampling makes an index draw for each value past the first `n`, before advancing the iterator.
 * During these draws, `random` must leave the input unchanged. After traversal, sampling shuffles
 * the retained values with one index draw for each position except the last. Seeded results for
 * strings and other iterables can differ from 2.x and from sampling an array of the same values.
 * When `n` is 0, no values are read.
 * @param collection The collection to draw from.
 * @param n Number of values to draw.
 * @param options `random`, the source of randomness.
 * @returns The values drawn.
 * @throws {TypeError} when `n` is not a number, or when `random` is not a function or returns a
 *   non-number.
 * @throws {RangeError} when `n` is not a non-negative safe integer or `random` returns a number
 *   outside `[0, 1)`. Also thrown when an index draw rejects 64 consecutive candidates.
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
	if (length === undefined) {
		const items: CollectionValue<C>[] = [];
		let index = 0;
		eachEntry(
			collection,
			(value) => {
				items.push(value as CollectionValue<C>);
			},
			(value) => {
				if (index < n) items.push(value as CollectionValue<C>);
				else {
					const slot = uniformInt(0, index, source);
					if (slot < n) items[slot] = value as CollectionValue<C>;
				}
				index++;
			},
		);
		return drawInPlace(items, Math.min(n, items.length), source);
	}
	if (n < length) {
		const indexed = collection as ArrayLike<CollectionValue<C>>;
		const indices = drawPresentIndices(indexed, length, n, source);
		if (indices !== undefined) {
			const selected: CollectionValue<C>[] = [];
			for (const index of indices) {
				if (!isEnumerable(indexed, index)) break;
				selected.push(indexed[index]);
			}
			if (selected.length === n) return selected;
		}
	}
	const items = values(collection);
	return drawInPlace(items, Math.min(n, items.length), source);
}

/**
 * Returns the values of a collection in random order using a Fisher-Yates shuffle. It never mutates
 * `collection`; collections follow the shapes of {@link sample}.
 * @param collection The collection to shuffle.
 * @param options `random`, the source of randomness.
 * @returns A new array of the values.
 * @throws {TypeError} when `random` is not a function or returns a non-number.
 * @throws {RangeError} when `random` returns a number outside `[0, 1)` or an index draw rejects
 *   64 consecutive candidates.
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
	const items = values(collection);
	return drawInPlace(items, items.length, source);
}
