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
	isFloatView,
	sameClass,
	unbox,
} from "../internal/kind.ts";
import { hasArrayIndex, walkArrayIndices } from "../internal/sparse.ts";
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

class Session {
	readonly customizer: EqualityCustomizer | undefined;
	readonly #assumptions: Assumptions;

	constructor(customizer?: EqualityCustomizer) {
		this.customizer = customizer;
		this.#assumptions =
			customizer === undefined ? new EqualClasses() : new EqualPairs();
	}

	assumed(a: object, b: object): boolean {
		return this.#assumptions.assumed(a, b);
	}
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

function viewsEqual(a: ArrayBufferView, b: ArrayBufferView): boolean {
	if (typedArrayName(a) !== typedArrayName(b)) return false;
	if (!isFloatView(a)) return bytesEqual(bytesOf(a), bytesOf(b));
	const other = b as Float64Array;
	const length = typedArrayElementCount(a);
	if (length !== typedArrayElementCount(other)) return false;
	for (let i = 0; i < length; i++)
		if (!sameValueZero(a[i], other[i])) return false;
	return true;
}

function recordsEqual(
	a: object,
	b: object,
	session: Session,
	ignored?: ReadonlySet<PropertyKey>,
): boolean {
	const keysOf = (value: object) => {
		const keys = enumerableKeys(value);
		return ignored === undefined
			? keys
			: keys.filter((key) => !ignored.has(key));
	};
	const keys = keysOf(a);
	if (keys.length !== keysOf(b).length) return false;
	const [x, y] = [
		a as Record<PropertyKey, unknown>,
		b as Record<PropertyKey, unknown>,
	];
	return keys.every(
		(key) => isEnumerable(b, key) && equalValues(x[key], y[key], key, session),
	);
}

function everyArrayIndex(
	array: unknown[],
	from: number,
	snapshot: boolean,
	test: (index: number, present: typeof hasArrayIndex) => boolean,
): boolean {
	let equal = true;
	walkArrayIndices(
		array,
		(event, present) => {
			if (event.kind !== "index" || test(event.index, present)) return;
			equal = false;
			return false;
		},
		{ start: from, snapshot, present: hasArrayIndex },
	);
	return equal;
}

/** Both sides use the same per-array presence rule as hashing. */
function sparseArraysEqual(
	a: unknown[],
	b: unknown[],
	from: number,
	session: Session,
): boolean {
	const pending = new Map<number, typeof hasArrayIndex>();
	everyArrayIndex(b, from, true, (index, present) => {
		pending.set(index, present);
		return true;
	});
	const live = session.customizer !== undefined;
	const compared = live ? new Set<number>() : undefined;
	const equal = everyArrayIndex(a, from, !live, (index) => {
		compared?.add(index);
		const left = a[index];
		const present = pending.get(index);
		pending.delete(index);
		const observed =
			present?.(b, index) ??
			(live && hasArrayIndex(b, index) && observesIndex(b, from, index));
		const right = observed ? b[index] : undefined;
		return equalValues(left, right, index, session);
	});
	if (!equal) return false;
	if (compared !== undefined) {
		return everyArrayIndex(
			b,
			from,
			false,
			(index) =>
				compared.has(index) || equalValues(undefined, b[index], index, session),
		);
	}
	for (const [index, present] of pending) {
		if (present(b, index) && !equalValues(undefined, b[index], index, session))
			return false;
	}
	return true;
}

/** Check a possible new right-hand index after a customizer has run. */
function observesIndex(
	array: unknown[],
	from: number,
	target: number,
): boolean {
	let observed = false;
	everyArrayIndex(array, from, true, (index) => {
		observed = index === target;
		return index < target;
	});
	return observed;
}

function arraysEqual(a: unknown[], b: unknown[], session: Session): boolean {
	const length = a.length;
	if (length !== b.length) return false;
	let i = 0;
	for (; i < length && hasArrayIndex(a, i) && hasArrayIndex(b, i); i++) {
		if (!equalValues(a[i], b[i], i, session)) return false;
	}
	return i === length || sparseArraysEqual(a, b, i, session);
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
			return viewsEqual(a as ArrayBufferView, b as ArrayBufferView);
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
	session: Session,
): boolean {
	if (session.customizer !== undefined) {
		const answer = session.customizer(a, b, key);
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
	if (session.assumed(a, b)) return true;
	enterDepth();
	try {
		return contentEqual(a, b, kind, session);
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
 * objects in one comparison, throws `RangeError`.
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
	return guardDepth(() => equalValues(a, b, undefined, new Session()));
}

/**
 * Like {@link isEqual}, with a `customizer` that may decide any pair first. The customizer receives
 * the two values passed in, then each nested pair along with the key it was found under. Returning
 * `true` or `false` decides that pair, while returning `undefined` falls back to `isEqual`'s rules.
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
	return guardDepth(() =>
		equalValues(a, b, undefined, new Session(customizer)),
	);
}
