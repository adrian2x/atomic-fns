import { isPlainObject } from "../is/isPlainObject.ts";
import { snapshotEnumerableKeys } from "../internal/keys.ts";
import { isObjectPrototype } from "../internal/objectPrototype.ts";
import { assertSourceArraySize, growArray } from "../internal/sparse.ts";
import {
	enterDepth,
	exitDepth,
	guardDepth,
	RevisitBudget,
} from "../internal/walk.ts";
import { assertArrayInRange, DANGEROUS_KEYS, writeKey } from "./parsePath.ts";
import { isUnsubclassedArray } from "./path.ts";

const MERGE_BUDGET = 500_000;
const BUDGET_ERROR = `input repeats shared objects past ${String(MERGE_BUDGET)} units of work`;

function assertTarget(target: unknown, name: string): asserts target is object {
	if (target === null || typeof target !== "object") {
		throw new TypeError(`${name} target must be an object`);
	}
}

/** State for a deep walk over a single source argument. */
interface WalkState {
	/** Sources on the active copy path and the object each is being copied into. */
	readonly copies: WeakMap<object, object>;
	/** (source, target) pairs already walked within one source argument. */
	readonly pairs: WeakMap<object, WeakSet<object>>;
	/** Shared across all source arguments in a single call. */
	readonly budget: RevisitBudget;
	readonly preserveExisting: boolean;
}

/** Marks the pair as walked and returns true if it was already marked. */
function markWalked(t: object, s: object, state: WalkState): boolean {
	let targets = state.pairs.get(s);
	if (targets?.has(t)) return true;
	if (targets === undefined) {
		targets = new WeakSet();
		state.pairs.set(s, targets);
	}
	targets.add(t);
	return false;
}

interface CopyCompletion {
	readonly key: PropertyKey;
	readonly arrayPrototype: object | null;
}

interface WalkFrame {
	readonly target: object;
	readonly source: object;
	readonly parent: WalkFrame | undefined;
	readonly copy: CopyCompletion | undefined;
	readonly keys: (string | symbol)[];
	readonly previousCopy: object | undefined;
	readonly ownsBinding: boolean;
	next: number;
}

type WriteEntry = (
	frame: WalkFrame,
	key: PropertyKey,
	state: WalkState,
) => WalkFrame | undefined;

function writeValue(target: object, key: PropertyKey, value: unknown): void {
	if (typeof key !== "symbol") {
		writeKey(target, key, value);
	} else if (Object.hasOwn(target, key)) {
		(target as Record<symbol, unknown>)[key] = value;
	} else {
		Object.defineProperty(target, key, {
			value,
			enumerable: true,
			writable: true,
			configurable: true,
		});
	}
}

function leaveFrame(frame: WalkFrame, state: WalkState): void {
	if (frame.ownsBinding) {
		if (frame.previousCopy === undefined) state.copies.delete(frame.source);
		else state.copies.set(frame.source, frame.previousCopy);
	}
	exitDepth();
}

function enterFrame(
	t: object,
	s: object,
	state: WalkState,
	parent?: WalkFrame,
	copy?: CopyCompletion,
): WalkFrame | undefined {
	// A later target getter can return a copy already filled by defaultsDeep.
	if ((copy === undefined || state.preserveExisting) && markWalked(t, s, state))
		return;
	const keys = snapshotEnumerableKeys(s);
	state.budget.note(s, keys.length);
	enterDepth();
	const previousCopy = state.copies.get(s);
	const ownsBinding = previousCopy === undefined || state.preserveExisting;
	if (ownsBinding) state.copies.set(s, t);
	const frame: WalkFrame = {
		target: t,
		source: s,
		parent,
		copy,
		keys,
		previousCopy,
		ownsBinding,
		next: 0,
	};
	try {
		if (Array.isArray(s)) {
			const length: unknown = s.length;
			assertSourceArraySize(length, keys);
			if (Array.isArray(t)) {
				if (copy !== undefined) growArray(t, length, keys.length);
				// Existing targets can be proxies with a length assignment trap.
				else if (t.length < length) t.length = length;
			}
		}
		return frame;
	} catch (error) {
		leaveFrame(frame, state);
		throw error;
	}
}

function walkInto(
	target: object,
	source: object,
	state: WalkState,
	writeEntry: WriteEntry,
): void {
	let frame = enterFrame(target, source, state);
	try {
		while (frame !== undefined) {
			if (frame.next < frame.keys.length) {
				frame = writeEntry(frame, frame.keys[frame.next++], state) ?? frame;
				continue;
			}
			const completed = frame;
			frame = completed.parent;
			leaveFrame(completed, state);
			// Publish a copy after leaving its depth and restoring its prototype.
			if (frame !== undefined && completed.copy !== undefined) {
				const { key, arrayPrototype } = completed.copy;
				if (arrayPrototype !== null && arrayPrototype !== Array.prototype)
					Object.setPrototypeOf(completed.target, arrayPrototype);
				writeValue(frame.target, key, completed.target);
			}
		}
	} finally {
		while (frame !== undefined) {
			leaveFrame(frame, state);
			frame = frame.parent;
		}
	}
}

// Keep __proto__ skipped for arrays whose final prototype is non-null.
const emptyArrayPrototype = Object.create(null) as object;

function enterCopy(
	parent: WalkFrame,
	key: PropertyKey,
	source: object,
	state: WalkState,
): WalkFrame | undefined {
	const proto = Object.getPrototypeOf(source) as object | null;
	const array = Array.isArray(source);
	const copy = array ? [] : (Object.create(proto) as object);
	if (array && proto === null) Object.setPrototypeOf(copy, null);
	else if (array && !isUnsubclassedArray(source))
		Object.setPrototypeOf(copy, emptyArrayPrototype);
	return enterFrame(copy, source, state, parent, {
		key,
		arrayPrototype: array ? proto : null,
	});
}

function isReadOnly(desc: PropertyDescriptor | undefined): boolean {
	return (
		desc !== undefined &&
		("value" in desc ? desc.writable === false : desc.set === undefined)
	);
}

function mergeKey(
	frame: WalkFrame,
	key: PropertyKey,
	state: WalkState,
): WalkFrame | undefined {
	const { target: t, source: s } = frame;
	const sv = (s as Record<PropertyKey, unknown>)[key];
	assertArrayInRange(t, key, sv);
	const special = DANGEROUS_KEYS.has(key);
	const tv: unknown = special
		? Object.getOwnPropertyDescriptor(t, key)?.value
		: Object.hasOwn(t, key)
			? (t as Record<PropertyKey, unknown>)[key]
			: undefined;
	if (
		key === "constructor" &&
		typeof tv === "function" &&
		sv !== null &&
		typeof sv === "object"
	) {
		return;
	}
	if (sv === undefined && (special ? Object.hasOwn(t, key) : key in t)) return;
	const svArray = Array.isArray(sv);
	if (!svArray && !isPlainObject(sv)) {
		writeValue(t, key, sv);
		return;
	}
	const source = sv as object;
	const active = state.copies.get(source);
	if (active !== undefined && active === tv) return;
	const sameKind = svArray ? Array.isArray(tv) : isPlainObject(tv);
	if (
		sameKind &&
		(active === undefined ||
			isReadOnly(Object.getOwnPropertyDescriptor(t, key)))
	) {
		return enterFrame(tv as object, source, state, frame);
	}
	if (active === undefined) return enterCopy(frame, key, source, state);
	writeValue(t, key, active);
	return undefined;
}

/**
 * Deeply merges the own enumerable string and symbol keys of each source into `target` and returns
 * `target`, like lodash's `merge`. Plain objects merge into plain objects, and arrays merge into
 * arrays; anything else, or a container of the other kind, is assigned directly. A plain object or
 * array from a source is copied first, with its prototype, so `target` never shares it. An
 * `undefined` source value skips keys already on the target or its prototype. The keys
 * `__proto__`, `constructor`, and `prototype` are defined as own data properties, even when
 * their source value is `undefined` and the target only inherits the key. Ordinary string keys
 * and existing own symbol keys use assignment, so their setters run. A new symbol key is defined
 * as an own data property.
 * Replacing an own `constructor` function with an object is refused. Cycles point back to the
 * corresponding target container. When multiple keys share a source object outside a cycle, each
 * key gets its own copy if a new container is needed.
 * Each source visit snapshots its own enumerable keys before reading values. String keys precede
 * symbol keys, preserving the order within each group. Values are read when their key is visited.
 * @param target The object to modify.
 * @param sources Objects to merge in, left to right; sources that are not objects are skipped.
 * @returns `target`.
 * @throws {TypeError} when `target` is not an object, a target key is read-only or has only a getter,
 * or a source array length is not a number.
 * @throws {RangeError} if nesting exceeds 1000 levels, an array index or `length` would grow an
 * array past its end, a numeric source array length is not an unsigned 32-bit integer, a source
 * array is huge and sparse, or copying shared objects would exceed 500000 units of work.
 * @example
 * ```ts
 * merge({ a: [{ b: 2 }], d: 1 }, { a: [{ c: 3 }] }); // { a: [{ b: 2, c: 3 }], d: 1 }
 * ```
 */
export function merge<T extends object>(target: T, ...sources: unknown[]): T {
	assertTarget(target, "merge");
	const budget = new RevisitBudget(MERGE_BUDGET, BUDGET_ERROR);
	return guardDepth(() => {
		for (const source of sources) {
			if (source === null || typeof source !== "object") continue;
			walkInto(
				target,
				source,
				{
					copies: new WeakMap(),
					pairs: new WeakMap(),
					budget,
					preserveExisting: false,
				},
				mergeKey,
			);
		}
		return target;
	});
}

function findProperty(
	owner: object | null,
	key: PropertyKey,
): { owner: object; descriptor: PropertyDescriptor } | undefined {
	while (owner !== null) {
		const descriptor = Object.getOwnPropertyDescriptor(owner, key);
		if (descriptor !== undefined) return { owner, descriptor };
		owner = Object.getPrototypeOf(owner) as object | null;
	}
	return undefined;
}

function isGetterOnly(descriptor: PropertyDescriptor | undefined): boolean {
	return (
		descriptor !== undefined &&
		"get" in descriptor &&
		descriptor.set === undefined
	);
}

function needsDefault(
	target: object,
	key: PropertyKey,
	value: unknown,
): boolean {
	// A target getter can change which descriptor owns the key.
	const property = findProperty(target, key);
	if (property === undefined) return value === undefined;
	return (
		!isGetterOnly(property.descriptor) &&
		(value === undefined ||
			(typeof key === "string" &&
				property.owner !== target &&
				isObjectPrototype(property.owner)))
	);
}

function skipsProto(target: object, key: PropertyKey): boolean {
	return key === "__proto__" && Object.getPrototypeOf(target) !== null;
}

/**
 * Fills each key on `target` that reads as `undefined` with the value from the first source that
 * has it, and returns `target`, like lodash's `defaults`. A string key inherited only from
 * `Object.prototype` (such as `toString`) also counts as missing, whereas one inherited from a
 * class does not. Getter-only target keys are skipped without reading either value. Only the own
 * enumerable string and symbol keys of each source are considered. Each visit snapshots these
 * keys before reading values, with strings before symbols and order preserved within each group.
 * Values are read only as needed. Own symbol keys use assignment, so setters run. New symbol
 * keys are defined as own data properties.
 * @param target The object to fill.
 * @param sources Objects to read defaults from, left to right; sources that are not objects are
 * skipped.
 * @returns `target`.
 * @throws {TypeError} when `target` is not an object or a fill requires writing a nonwritable
 * property.
 * @throws {RangeError} for an array index past the end of an array `target`.
 * @example
 * ```ts
 * defaults({ a: 1 }, { a: 3, b: 2 }); // { a: 1, b: 2 }
 * ```
 */
export function defaults<T extends object>(
	target: T,
	...sources: unknown[]
): T {
	assertTarget(target, "defaults");
	for (const source of sources) {
		if (source === null || typeof source !== "object") continue;
		const record = source as Record<PropertyKey, unknown>;
		for (const key of snapshotEnumerableKeys(record)) {
			if (skipsProto(target, key)) continue;
			if (isGetterOnly(findProperty(target, key)?.descriptor)) continue;
			const current = (target as Record<PropertyKey, unknown>)[key];
			if (!needsDefault(target, key, current)) continue;
			const value = record[key];
			assertArrayInRange(target, key, value);
			writeValue(target, key, value);
		}
	}
	return target;
}

function fillKey(
	frame: WalkFrame,
	key: PropertyKey,
	state: WalkState,
): WalkFrame | undefined {
	const { target: t, source: s } = frame;
	if (skipsProto(t, key)) return;
	let own = Object.getOwnPropertyDescriptor(t, key);
	const specialAccessor =
		own !== undefined && !("value" in own) && DANGEROUS_KEYS.has(key);
	const sourceFirst = isGetterOnly(own);
	let sourceValue: unknown;
	if (sourceFirst) {
		if (specialAccessor || own?.get === undefined) return;
		sourceValue = (s as Record<PropertyKey, unknown>)[key];
		own = Object.getOwnPropertyDescriptor(t, key);
		if (own === undefined) return;
		if (
			isGetterOnly(own) &&
			!Array.isArray(sourceValue) &&
			!isPlainObject(sourceValue)
		)
			return;
	}
	if (
		own === undefined &&
		isGetterOnly(
			findProperty(Object.getPrototypeOf(t) as object | null, key)?.descriptor,
		)
	)
		return;
	const tv = (t as Record<PropertyKey, unknown>)[key];
	if (needsDefault(t, key, tv)) {
		const sv = sourceFirst
			? sourceValue
			: (s as Record<PropertyKey, unknown>)[key];
		assertArrayInRange(t, key, sv);
		if (Array.isArray(sv) || isPlainObject(sv)) {
			const active = state.copies.get(sv);
			if (active === undefined) return enterCopy(frame, key, sv, state);
			writeValue(t, key, active);
		} else {
			writeValue(t, key, sv);
		}
		return undefined;
	}
	if (own === undefined || specialAccessor) return;
	const tvArray = Array.isArray(tv);
	if (!tvArray && !isPlainObject(tv)) return;
	const sv = sourceFirst
		? sourceValue
		: (s as Record<PropertyKey, unknown>)[key];
	const sameKind = tvArray ? Array.isArray(sv) : isPlainObject(sv);
	if (!sameKind) return;
	return enterFrame(tv as object, sv as object, state, frame);
}

/**
 * {@link defaults}, recursively: when `target` and a source both have a plain object (or both have
 * an array) at a key owned by `target`, the existing container keeps its identity and the source
 * fills its missing keys. Missing containers are copied with their prototypes. A missing back
 * edge points to the nearest active target container for the same source. Shared source
 * containers outside a cycle are copied separately where new containers are needed.
 * An explicit `undefined` fills an eligible target slot, so a missing key can become an own
 * property. Filling `__proto__` requires a null-prototype target.
 * `constructor` and `prototype` are filled as own data properties, and inherited values are never
 * descended into. For an own getter-only key eligible for descent, the source value is read first.
 * The target getter runs only when that source value is a plain object or array. Each source
 * visit snapshots its own enumerable keys before reading values, with strings before symbols
 * and order preserved within each group. Values are read only as needed.
 * @param target The object to fill.
 * @param sources Objects to read defaults from, left to right; sources that are not objects are
 * skipped.
 * @returns `target`.
 * @throws {TypeError} when `target` is not an object, a fill requires writing a nonwritable
 * property, or a source array length is not a number.
 * @throws {RangeError} if nesting exceeds 1000 levels, an index is past the end of an array,
 * a numeric source array length is not an unsigned 32-bit integer, a source array is huge and
 * sparse, or copying shared objects would exceed 500000 units of work.
 * @example
 * ```ts
 * defaultsDeep({ a: { b: 2 } }, { a: { b: 1, c: 3 } }); // { a: { b: 2, c: 3 } }
 * ```
 */
export function defaultsDeep<T extends object>(
	target: T,
	...sources: unknown[]
): T {
	assertTarget(target, "defaultsDeep");
	const budget = new RevisitBudget(MERGE_BUDGET, BUDGET_ERROR);
	return guardDepth(() => {
		for (const source of sources) {
			if (source === null || typeof source !== "object") continue;
			const state: WalkState = {
				copies: new WeakMap(),
				pairs: new WeakMap(),
				budget,
				preserveExisting: true,
			};
			walkInto(target, source, state, fillKey);
		}
		return target;
	});
}
