import { sameValueZero } from "../internal/compare.ts";
import {
	dateTime,
	mapEntries,
	mapGet,
	mapHas,
	mapSize,
	regexpFlags,
	regexpSource,
	setHas,
	setSize,
	setValues,
	typedArrayElementCount,
	typedArrayName,
} from "../internal/intrinsics.ts";
import {
	ERROR_LOCATION_KEYS,
	enumerableKeys,
	isEnumerable,
} from "../internal/keys.ts";
import {
	type ContentKind,
	contentKindOf,
	isFloatView,
	readBytes,
	sameClass,
	unbox,
} from "../internal/kind.ts";
import { ArrayIndexCursor } from "../internal/sparse.ts";
import { enterDepth, exitDepth, guardDepth } from "../internal/walk.ts";

/**
 * Decides a pair for {@link isEqualWith}: return `true` or `false` to give an answer, or
 * `undefined` to let `isEqualWith` compare the pair itself. `key` is the key, index, or Map key the
 * pair was found under, or `undefined` for the two values passed in.
 * @example
 * ```ts
 * const ignoreTimestamp: EqualityCustomizer = (_a, _b, key) =>
 * 	key === "timestamp" ? true : undefined;
 * isEqualWith({ timestamp: 1 }, { timestamp: 2 }, ignoreTimestamp); // true
 * ```
 */
export type EqualityCustomizer = (
	a: unknown,
	b: unknown,
	key: unknown,
) => boolean | undefined;

/**
 * Maximum number of tracked objects (or pairs, with a customizer) before a comparison throws
 * `RangeError`.
 */
const MAX_TRACKED = 2 ** 24;

/**
 * The pairs assumed to be equal during a comparison, so shared and cyclic structures are not walked
 * again. Any difference ends the whole comparison, so an assumption never needs to be undone.
 */
interface Assumptions {
	/** Returns whether `a` and `b` are already assumed to be equal; if not, marks them as such. */
	assumed(a: object, b: object): boolean;
}

/**
 * Tracks equal pairs with a union-find over encountered objects. Because `isEqual`'s own rules form
 * an equivalence relation, a pair in the same class is equal without walking it, and each object is
 * walked once.
 */
class EqualClasses implements Assumptions {
	readonly #ids = new Map<object, number>();
	readonly #parent: number[] = [];

	assumed(a: object, b: object): boolean {
		const [rx, ry] = [this.#root(this.#id(a)), this.#root(this.#id(b))];
		if (rx === ry) return true;
		this.#parent[rx] = ry;
		return false;
	}

	#id(value: object): number {
		let id = this.#ids.get(value);
		if (id === undefined) {
			if (this.#ids.size >= MAX_TRACKED) {
				throw new RangeError(
					`comparing more than ${String(MAX_TRACKED)} objects`,
				);
			}
			id = this.#parent.length;
			this.#ids.set(value, id);
			this.#parent.push(id);
		}
		return id;
	}

	#root(id: number): number {
		let root = id;
		while (this.#parent[root] !== root) root = this.#parent[root];
		while (this.#parent[id] !== root) {
			const next = this.#parent[id];
			this.#parent[id] = root;
			id = next;
		}
		return root;
	}
}

/**
 * Tracks equal pairs exactly as walked. A customizer need not be transitive (`a` near `b` and `b`
 * near `c` says nothing about `a` and `c`), so only a pair already walked is equal without walking
 * it again.
 */
class EqualPairs implements Assumptions {
	readonly #partners = new Map<object, Set<object>>();
	#size = 0;

	assumed(a: object, b: object): boolean {
		const partners = this.#partners.get(a);
		if (partners?.has(b)) return true;
		if (this.#size >= MAX_TRACKED) {
			throw new RangeError(`comparing more than ${String(MAX_TRACKED)} pairs`);
		}
		this.#size++;
		if (partners === undefined) this.#partners.set(a, new Set([b]));
		else partners.add(b);
		return false;
	}
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
	const length = typedArrayElementCount(a);
	if (length !== typedArrayElementCount(b)) return false;
	for (let i = 0; i < length; i++) if (a[i] !== b[i]) return false;
	return true;
}

type IndexedView = ArrayBufferView & {
	readonly [index: number]: number | bigint | undefined;
};

function typedElementsEqual(
	a: IndexedView,
	b: IndexedView,
	length: number,
	customizer: EqualityCustomizer,
): boolean {
	for (let i = 0; i < length; i++) {
		const left = a[i];
		const right = b[i];
		if (left === undefined || right === undefined) {
			// A previous callback invalidated an index. Distinguish shrinkage from detachment.
			if (left === undefined) readBytes(a);
			if (right === undefined) readBytes(b);
			return false;
		}
		const answer = customizer(left, right, i);
		if (answer === undefined ? !sameValueZero(left, right) : !answer)
			return false;
	}
	return true;
}

function viewsEqual(
	a: ArrayBufferView,
	b: ArrayBufferView,
	customizer: EqualityCustomizer | undefined,
): boolean {
	const name = typedArrayName(a);
	if (name !== typedArrayName(b)) return false;
	if (name === undefined || (customizer === undefined && !isFloatView(a)))
		return bytesEqual(readBytes(a), readBytes(b));
	const left = a as IndexedView;
	const right = b as IndexedView;
	const length = typedArrayElementCount(a);
	const otherLength = typedArrayElementCount(b);
	// A detached typed array reports zero elements, just like an attached empty one.
	if (length === 0) readBytes(a);
	if (otherLength === 0) readBytes(b);
	if (length !== otherLength) return false;
	if (customizer !== undefined)
		return typedElementsEqual(left, right, length, customizer);
	for (let i = 0; i < length; i++)
		if (!sameValueZero(left[i], right[i])) return false;
	return true;
}

interface Pair {
	left: unknown;
	right: unknown;
	key: unknown;
}

interface Frame {
	readonly parent: Frame | undefined;
	/** True supplies the next pair, false ends comparison, and undefined finishes this frame. */
	next(pair: Pair): boolean | undefined;
}

type Fields = Record<PropertyKey, unknown>;

class RecordFrame implements Frame {
	#offset = 0;
	readonly #length: number;
	readonly #keys: readonly PropertyKey[];
	readonly #left: Fields;
	readonly #right: Fields;
	readonly parent: Frame | undefined;

	constructor(
		left: object,
		right: object,
		keys: readonly PropertyKey[],
		parent: Frame | undefined,
	) {
		this.#left = left as Fields;
		this.#right = right as Fields;
		this.#keys = keys;
		this.#length = keys.length;
		this.parent = parent;
	}

	next(pair: Pair): boolean | undefined {
		while (this.#offset < this.#length) {
			const index = this.#offset++;
			if (!(index in this.#keys)) continue;
			const key = this.#keys[index];
			if (!isEnumerable(this.#right, key)) return false;
			pair.left = this.#left[key];
			pair.right = this.#right[key];
			pair.key = key;
			return true;
		}
		return undefined;
	}
}

function recordFrame(
	a: object,
	b: object,
	parent: Frame | undefined,
	ignored?: ReadonlySet<PropertyKey>,
): RecordFrame | false {
	const keysOf = (value: object) => {
		const keys = enumerableKeys(value);
		return ignored === undefined
			? keys
			: keys.filter((key) => !ignored.has(key));
	};
	const keys = keysOf(a);
	if (keys.length !== keysOf(b).length) return false;
	return new RecordFrame(a, b, keys, parent);
}

class ArrayFrame implements Frame {
	#index = 0;
	readonly #end: number;
	readonly #left: ArrayLike<unknown>;
	readonly #right: ArrayLike<unknown>;
	readonly #leftIndices: ArrayIndexCursor;
	readonly #rightIndices: ArrayIndexCursor;
	readonly parent: Frame | undefined;

	constructor(
		left: ArrayLike<unknown>,
		right: ArrayLike<unknown>,
		end: number,
		parent: Frame | undefined,
	) {
		this.#left = left;
		this.#right = right;
		this.#end = end;
		this.#leftIndices = new ArrayIndexCursor(left, end);
		this.#rightIndices = new ArrayIndexCursor(right, end);
		this.parent = parent;
	}

	next(pair: Pair): true | undefined {
		const left = this.#leftIndices;
		const right = this.#rightIndices;
		const end = this.#end;
		while (this.#index < end) {
			const index = this.#index++;
			const hasLeft = left.has(index);
			const hasRight = right.has(index);
			if (hasLeft || hasRight) {
				// Select both indices before either read. Each side can change before its read.
				pair.left =
					hasLeft && isEnumerable(this.#left, index)
						? this.#left[index]
						: undefined;
				pair.right =
					hasRight && isEnumerable(this.#right, index)
						? this.#right[index]
						: undefined;
				pair.key = index;
				return true;
			}
			if (this.#index < end && left.sparse && right.sparse) {
				const leftNext = left.next(this.#index);
				const rightNext = right.next(this.#index);
				// biome-ignore lint/complexity/useMathMinMax: arguments can have a BigInt length.
				this.#index = leftNext < rightNext ? leftNext : rightNext;
			}
		}
		return undefined;
	}
}

type PairIterator = Generator<
	readonly [left: unknown, right: unknown, key: unknown],
	false | undefined
>;

const pairPrototype = Object.getPrototypeOf(mapPairs.prototype) as PairIterator;
const apply = Reflect.apply;
const nextPair = pairPrototype.next;
const closePairs = pairPrototype.return;

class IteratorFrame implements Frame {
	readonly #pairs: PairIterator;
	readonly parent: Frame | undefined;

	constructor(pairs: PairIterator, parent: Frame | undefined) {
		this.#pairs = pairs;
		this.parent = parent;
	}

	next(pair: Pair): boolean | undefined {
		const step = apply(nextPair, this.#pairs, []);
		if (step.done) return step.value;
		pair.left = step.value[0];
		pair.right = step.value[1];
		pair.key = step.value[2];
		return true;
	}

	close(): void {
		apply(closePairs, this.#pairs, [undefined]);
	}
}

function* mapPairs(
	a: Map<unknown, unknown>,
	b: Map<unknown, unknown>,
): PairIterator {
	for (const [key, value] of mapEntries.call(a)) {
		if (!mapHas.call(b, key)) return false;
		yield [value, mapGet.call(b, key), key];
	}
	return undefined;
}

function setsEqual(a: Set<unknown>, b: Set<unknown>): boolean {
	if (setSize(a) !== setSize(b)) return false;
	for (const value of setValues.call(a)) {
		if (!setHas.call(b, value)) return false;
	}
	return true;
}

function* errorPairs(a: Error, b: Error): PairIterator {
	yield [a.name, b.name, "name"];
	yield [a.message, b.message, "message"];
	const x = a as unknown as Fields;
	const y = b as unknown as Fields;
	for (const key of ["cause", "errors"]) {
		const has = Object.hasOwn(a, key);
		if (has !== Object.hasOwn(b, key)) return false;
		if (has) yield [x[key], y[key], key];
	}
	return undefined;
}

class ErrorFrame extends IteratorFrame {
	readonly #left: Error;
	readonly #right: Error;
	#records: RecordFrame | undefined;

	constructor(left: Error, right: Error, parent: Frame | undefined) {
		super(errorPairs(left, right), parent);
		this.#left = left;
		this.#right = right;
	}

	override next(pair: Pair): boolean | undefined {
		if (this.#records === undefined) {
			const next = super.next(pair);
			if (next !== undefined) return next;
			const records = recordFrame(
				this.#left,
				this.#right,
				undefined,
				ERROR_LOCATION_KEYS,
			);
			if (records === false) return false;
			this.#records = records;
		}
		return this.#records.next(pair);
	}
}

function regExpsEqual(a: RegExp, b: RegExp): boolean {
	return (
		regexpSource(a) === regexpSource(b) &&
		regexpFlags(a) === regexpFlags(b) &&
		sameValueZero(a.lastIndex, b.lastIndex)
	);
}

function compareContent(
	a: object,
	b: object,
	kind: ContentKind,
	parent: Frame | undefined,
	customizer: EqualityCustomizer | undefined,
): boolean | Frame {
	switch (kind) {
		case "boxed":
			return sameValueZero(unbox(a), unbox(b));
		case "date":
			return sameValueZero(dateTime(a), dateTime(b));
		case "regexp":
			return regExpsEqual(a as RegExp, b as RegExp);
		case "buffer":
			return bytesEqual(
				readBytes(a as ArrayBuffer),
				readBytes(b as ArrayBuffer),
			);
		case "view":
			return viewsEqual(a as ArrayBufferView, b as ArrayBufferView, customizer);
		case "array":
		case "arguments": {
			const left = a as ArrayLike<unknown>;
			const right = b as ArrayLike<unknown>;
			const length = left.length;
			return (
				length === right.length && new ArrayFrame(left, right, length, parent)
			);
		}
		case "error":
			return new ErrorFrame(a as Error, b as Error, parent);
		case "map": {
			const left = a as Map<unknown, unknown>;
			const right = b as Map<unknown, unknown>;
			return (
				mapSize(left) === mapSize(right) &&
				new IteratorFrame(mapPairs(left, right), parent)
			);
		}
		case "set":
			return setsEqual(a as Set<unknown>, b as Set<unknown>);
		default:
			return recordFrame(a, b, parent);
	}
}

function comparePair(
	a: unknown,
	b: unknown,
	key: unknown,
	assumptions: Assumptions,
	parent: Frame | undefined,
	customizer: EqualityCustomizer | undefined,
): boolean | Frame {
	if (customizer !== undefined) {
		const answer = customizer(a, b, key);
		if (answer !== undefined) return Boolean(answer);
	}
	if (sameValueZero(a, b)) return true;
	if (
		typeof a !== "object" ||
		typeof b !== "object" ||
		a === null ||
		b === null
	)
		return false;
	const kind = contentKindOf(a);
	if (kind === "other" || kind !== contentKindOf(b) || !sameClass(a, b))
		return false;
	if (assumptions.assumed(a, b)) return true;
	enterDepth();
	let frame: Frame | undefined;
	try {
		const result = compareContent(a, b, kind, parent, customizer);
		if (typeof result !== "boolean") frame = result;
		return result;
	} finally {
		if (frame === undefined) exitDepth();
	}
}

function unwind(frame: Frame | undefined, throwing: boolean): void {
	let failure: { error: unknown } | undefined;
	while (frame !== undefined) {
		try {
			if (frame instanceof IteratorFrame) frame.close();
		} catch (error) {
			// IteratorClose keeps an existing exception, including one from a child frame.
			if (!throwing && failure === undefined) failure = { error };
		} finally {
			exitDepth();
			frame = frame.parent;
		}
	}
	if (failure !== undefined) throw failure.error;
}

function equalValues(
	a: unknown,
	b: unknown,
	customizer?: EqualityCustomizer,
): boolean {
	const assumptions =
		customizer === undefined ? new EqualClasses() : new EqualPairs();
	const root = comparePair(a, b, undefined, assumptions, undefined, customizer);
	if (typeof root === "boolean") return root;
	let frame: Frame | undefined = root;
	const pair: Pair = { left: undefined, right: undefined, key: undefined };
	let throwing = false;
	try {
		while (frame !== undefined) {
			const next = frame.next(pair);
			if (next === false) return false;
			if (next === undefined) {
				frame = frame.parent;
				exitDepth();
				continue;
			}
			const result = comparePair(
				pair.left,
				pair.right,
				pair.key,
				assumptions,
				frame,
				customizer,
			);
			if (result === false) return false;
			if (result !== true) frame = result;
		}
		return true;
	} catch (error) {
		throwing = true;
		throw error;
	} finally {
		unwind(frame, throwing);
	}
}

/**
 * Checks deep structural equality, matching lodash's `isEqual` with the platform's rules.
 * Primitives compare by SameValueZero, so `NaN` equals `NaN`, `0` equals `-0`, and `1` does not
 * equal `1n`. Plain objects compare by own enumerable keys (including symbols). Arrays and
 * `arguments` compare by length and own enumerable indexed values. A hole equals `undefined`.
 * `Map` compares by key membership and then value, and
 * `Set` by membership. Dates compare by time, RegExps by source, flags, and `lastIndex`
 * (SameValueZero), and boxed primitives by their primitive. Typed arrays, `DataView`, and
 * `ArrayBuffer` compare by content. Errors compare by name,
 * message, own `cause` and `errors`, and own enumerable properties (excluding `stack`, as well as
 * JavaScriptCore's `line`, `column`, and `sourceURL`), as Node's `isDeepStrictEqual` does. Both
 * sides must be of the same class, or its counterpart from another realm. Any other object (a class
 * instance, function, or promise) equals only itself; use {@link isEqualWith} to compare such
 * types.
 *
 * Cycles and shared objects are compared once each. Nesting past 1000 levels, or more than 2^24
 * objects in one comparison, throws `RangeError`. Identical references compare equal before
 * reading their contents.
 * @param a Any value.
 * @param b Any value.
 * @returns Whether `a` and `b` are structurally equal.
 * @throws {TypeError} when comparing the content of detached storage or a DataView with
 * inaccessible bounds.
 * @example
 * ```ts
 * class Point {
 * 	constructor(
 * 		public x: number,
 * 		public y: number,
 * 	) {}
 * }
 * isEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }); // true
 * isEqual(new Map([[1, NaN]]), new Map([[1, NaN]])); // true
 * isEqual(new Set([{}]), new Set([{}])); // false: members are matched by SameValueZero
 * isEqual(new Point(1, 2), new Point(1, 2)); // false: class instances compare by identity
 * ```
 */
export function isEqual(a: unknown, b: unknown): boolean {
	return guardDepth(() => equalValues(a, b));
}

/**
 * Like {@link isEqual}, with a `customizer` that may decide any pair first. The customizer receives
 * exactly three arguments `(a, b, key)` with no receiver. A strict callback sees `undefined`
 * as `this` unless explicitly bound. The root key is `undefined`. Returning `true` or `false`
 * decides that pair, while returning `undefined` falls back to `isEqual`'s rules.
 * When the customizer defers on distinct typed arrays of the same kind and length, elements
 * are read live in index order within the initial length, with numeric keys. If a resize
 * removes an index still needed, comparison returns `false`. `ArrayBuffer` and `DataView`
 * bytes are compared directly without element callbacks.
 * Use this to compare class instances by their fields, or values of a type like `Decimal` by its
 * own `equals`. Set members and Map keys still match by SameValueZero and never reach the
 * customizer; to compare those by content, decide the Set or Map pair itself.
 *
 * The customizer need not be transitive (a tolerance such as `Math.abs(a - b) <= 1` works), so each
 * walked object pair is tracked individually rather than grouped into a class. A shared pair is
 * walked once, and two cycles of different lengths are walked until they align, which counts toward
 * the nesting limit. Nesting past 1000 levels, or more than 2^24 pairs in one comparison, throws
 * `RangeError`.
 * @param a Any value.
 * @param b Any value.
 * @param customizer Decides a pair, or returns `undefined` to fall through.
 * @returns Whether `a` and `b` are equal under `customizer`.
 * @throws {TypeError} when a deferred pair requires reading detached storage or a DataView with
 * inaccessible bounds.
 * @example
 * ```ts
 * class Point {
 * 	constructor(
 * 		public x: number,
 * 		public y: number,
 * 	) {}
 * }
 * const byFields = (a: unknown, b: unknown) =>
 * 	a instanceof Point && b instanceof Point
 * 		? a.x === b.x && a.y === b.y
 * 		: undefined;
 * isEqualWith([new Point(1, 2)], [new Point(1, 2)], byFields); // true
 * ```
 */
export function isEqualWith(
	a: unknown,
	b: unknown,
	customizer: EqualityCustomizer,
): boolean {
	if (typeof customizer !== "function")
		throw new TypeError("customizer must be a function");
	return guardDepth(() => equalValues(a, b, customizer));
}
