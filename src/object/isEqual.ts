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
	bytesOf,
	type ContentKind,
	contentKindOf,
	sameClass,
	unbox,
} from "../internal/kind.ts";
import { hasArrayIndex, everyArrayIndexPair } from "../internal/sparse.ts";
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
		const x = this.#ids.get(a);
		const y = this.#ids.get(b);
		if (x === undefined || y === undefined) {
			// Identity was checked first, so two missing entries mean two new objects.
			const added = x === y ? 2 : 1;
			if (this.#ids.size + added > MAX_TRACKED) {
				throw new RangeError(
					`comparing more than ${String(MAX_TRACKED)} objects`,
				);
			}
			// New objects can join the same class immediately, without finding its root.
			const id = x ?? y ?? this.#parent.length;
			if (id === this.#parent.length) this.#parent.push(id);
			if (x === undefined) this.#ids.set(a, id);
			if (y === undefined) this.#ids.set(b, id);
			return false;
		}
		if (x === y) return true;
		const rx = this.#root(x);
		const ry = this.#root(y);
		if (rx === ry) return true;
		this.#parent[rx] = ry;
		return false;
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
	readonly #first = new Map<object, object>();
	#others: Map<object, Set<object>> | undefined;
	#size = 0;

	assumed(a: object, b: object): boolean {
		const first = this.#first.get(a);
		const others = first === undefined ? undefined : this.#others?.get(a);
		if (first === b || others?.has(b)) return true;
		if (this.#size >= MAX_TRACKED) {
			throw new RangeError(`comparing more than ${String(MAX_TRACKED)} pairs`);
		}
		this.#size++;
		if (first === undefined) this.#first.set(a, b);
		else if (others !== undefined) others.add(b);
		else {
			this.#others ??= new Map();
			this.#others.set(a, new Set([b]));
		}
		return false;
	}
}

class Session {
	readonly customizer: EqualityCustomizer | undefined;
	readonly #left: object;
	readonly #right: object;
	#assumptions: Assumptions | undefined;

	constructor(a: object, b: object, customizer?: EqualityCustomizer) {
		this.#left = a;
		this.#right = b;
		this.customizer = customizer;
	}

	assumed(a: object, b: object): boolean {
		// Flat comparisons never need a table. Seed it before checking the first
		// nested pair, which might already point back to the root.
		if (this.#assumptions === undefined) {
			this.#assumptions =
				this.customizer === undefined ? new EqualClasses() : new EqualPairs();
			this.#assumptions.assumed(this.#left, this.#right);
		}
		return this.#assumptions.assumed(a, b);
	}
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
	const length = a.length;
	if (length !== b.length) return false;
	for (let i = 0; i < length; i++) if (a[i] !== b[i]) return false;
	return true;
}

type TypedView = ArrayBufferView & {
	readonly [index: number]: number | bigint;
};

function viewsEqual(
	a: ArrayBufferView,
	b: ArrayBufferView,
	session: Session,
): boolean {
	const name = typedArrayName(a);
	if (name !== typedArrayName(b)) return false;
	// Compare bigint storage directly unless the callback needs the values.
	if (
		name === undefined ||
		(session.customizer === undefined &&
			(name === "BigInt64Array" || name === "BigUint64Array"))
	)
		return bytesEqual(bytesOf(a), bytesOf(b));
	const length = typedArrayElementCount(a);
	if (length !== typedArrayElementCount(b)) return false;
	const left = a as TypedView;
	const right = b as TypedView;
	const customizer = session.customizer;
	if (customizer !== undefined) {
		for (let i = 0; i < length; i++) {
			const x = left[i];
			const y = right[i];
			const answer = customizer(x, y, i);
			if (answer !== undefined) {
				if (!answer) return false;
			} else if (x !== y && !(x !== x && y !== y)) return false;
		}
		return true;
	}
	for (let i = 0; i < length; i++)
		if (!sameValueZero(left[i], right[i])) return false;
	return true;
}

function recordsEqual(
	a: object,
	b: object,
	session: Session,
	ignored?: ReadonlySet<PropertyKey>,
): boolean {
	let keys = enumerableKeys(a);
	let other = enumerableKeys(b);
	if (ignored !== undefined) {
		keys = keys.filter((key) => !ignored.has(key));
		other = other.filter((key) => !ignored.has(key));
	}
	if (keys.length !== other.length) return false;
	const x = a as Record<PropertyKey, unknown>;
	const y = b as Record<PropertyKey, unknown>;
	for (let i = 0; i < keys.length; i++) {
		const key = keys[i];
		if (key !== other[i] && !isEnumerable(b, key)) return false;
		if (!equalValues(x[key], y[key], key, session)) return false;
	}
	return true;
}

function arraysEqual(a: unknown[], b: unknown[], session: Session): boolean {
	const length = a.length;
	if (length !== b.length) return false;
	let i = 0;
	for (; i < length && hasArrayIndex(a, i) && hasArrayIndex(b, i); i++) {
		const left = a[i];
		const right = b[i];
		if (session.customizer === undefined && left === right) continue;
		if (!equalValues(left, right, i, session)) return false;
	}
	return (
		i === length ||
		everyArrayIndexPair(a, b, i, length, (index, left, right) =>
			equalValues(
				left ? a[index] : undefined,
				right ? b[index] : undefined,
				index,
				session,
			),
		)
	);
}

function mapsEqual(
	a: Map<unknown, unknown>,
	b: Map<unknown, unknown>,
	session: Session,
): boolean {
	if (mapSize(a) !== mapSize(b)) return false;
	for (const [key, value] of mapEntries.call(a)) {
		if (!mapHas.call(b, key)) return false;
		if (!equalValues(value, mapGet.call(b, key), key, session)) return false;
	}
	return true;
}

function setsEqual(a: Set<unknown>, b: Set<unknown>): boolean {
	if (setSize(a) !== setSize(b)) return false;
	for (const value of setValues.call(a)) {
		if (!setHas.call(b, value)) return false;
	}
	return true;
}

/**
 * Name, message, own `cause` and `errors`, and own enumerable properties except the location keys
 * an engine adds, as `isDeepStrictEqual` reads them.
 */
function errorsEqual(a: Error, b: Error, session: Session): boolean {
	if (!equalValues(a.name, b.name, "name", session)) return false;
	if (!equalValues(a.message, b.message, "message", session)) return false;
	const [x, y] = [
		a as unknown as Record<string, unknown>,
		b as unknown as Record<string, unknown>,
	];
	for (const key of ["cause", "errors"]) {
		const has = Object.hasOwn(a, key);
		if (has !== Object.hasOwn(b, key)) return false;
		if (has && !equalValues(x[key], y[key], key, session)) return false;
	}
	return recordsEqual(a, b, session, ERROR_LOCATION_KEYS);
}

function regExpsEqual(a: RegExp, b: RegExp): boolean {
	return (
		regexpSource(a) === regexpSource(b) &&
		regexpFlags(a) === regexpFlags(b) &&
		sameValueZero(a.lastIndex, b.lastIndex)
	);
}

function contentEqual(
	a: object,
	b: object,
	kind: ContentKind,
	session: Session,
): boolean {
	switch (kind) {
		case "boxed":
			return sameValueZero(unbox(a), unbox(b));
		case "date":
			return sameValueZero(dateTime(a), dateTime(b));
		case "regexp":
			return regExpsEqual(a as RegExp, b as RegExp);
		case "buffer":
			return bytesEqual(bytesOf(a as ArrayBuffer), bytesOf(b as ArrayBuffer));
		case "view":
			return viewsEqual(a as ArrayBufferView, b as ArrayBufferView, session);
		case "array":
		case "arguments":
			return arraysEqual(a as unknown[], b as unknown[], session);
		case "error":
			return errorsEqual(a as Error, b as Error, session);
		case "map":
			return mapsEqual(
				a as Map<unknown, unknown>,
				b as Map<unknown, unknown>,
				session,
			);
		case "set":
			return setsEqual(a as Set<unknown>, b as Set<unknown>);
		default:
			return recordsEqual(a, b, session);
	}
}

function equalValues(
	a: unknown,
	b: unknown,
	key: unknown,
	session?: Session,
	customizer = session?.customizer,
): boolean {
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
	if (session?.assumed(a, b)) return true;
	const current = session ?? new Session(a, b, customizer);
	enterDepth();
	try {
		return contentEqual(a, b, kind, current);
	} finally {
		exitDepth();
	}
}

/**
 * Checks deep structural equality, matching lodash's `isEqual` with the platform's rules.
 * Primitives compare by SameValueZero, so `NaN` equals `NaN`, `0` equals `-0`, and `1` does not
 * equal `1n`. Plain objects compare by own enumerable keys (including symbols). Arrays compare by
 * length and indexed values. Each array counts inherited and non-enumerable indices until its
 * walk switches to own enumerable keys to skip long gaps. A hole equals `undefined`.
 * `Map` compares by key membership and then value, and
 * `Set` by membership. Dates compare by time, RegExps by source, flags, and `lastIndex`
 * (SameValueZero), and boxed primitives by their primitive. Typed arrays, `DataView`, and
 * `ArrayBuffer` compare by content, and `arguments` compares like an array. Errors compare by name,
 * message, own `cause` and `errors`, and own enumerable properties (excluding `stack`, as well as
 * JavaScriptCore's `line`, `column`, and `sourceURL`), as Node's `isDeepStrictEqual` does. Both
 * sides must be of the same class, or its counterpart from another realm. Any other object (a class
 * instance, function, or promise) equals only itself; use {@link isEqualWith} to compare such
 * types.
 *
 * Cycles and shared objects are compared once each. Nesting past 1000 levels, or more than 2^24
 * objects in one comparison, throws `RangeError`. Mutating inputs during comparison is unsupported.
 * @param a Any value.
 * @param b Any value.
 * @returns Whether `a` and `b` are structurally equal.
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
	if (sameValueZero(a, b)) return true;
	return guardDepth(() => equalValues(a, b, undefined));
}

/**
 * Calls `customizer(a, b, key)` without a receiver before comparing each pair. The root key is
 * `undefined`. Return a boolean to decide the pair or `undefined` to use {@link isEqual}'s rules.
 * For distinct typed arrays of the same class, kind and length, the callback receives pairs of
 * `number` or `bigint` values with numeric indices in order. Decide `DataView` and `ArrayBuffer`
 * pairs as a whole. Set members and Map keys match by SameValueZero and are never visited as
 * pairs. The callback receives the Map key when comparing the corresponding values.
 * Mutating inputs during comparison is unsupported.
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
	return guardDepth(() => equalValues(a, b, undefined, undefined, customizer));
}
