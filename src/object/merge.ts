import { isPlainObject } from "../is/isPlainObject.ts";
import { enumerableKeys } from "../internal/keys.ts";
import { isObjectPrototype } from "../internal/objectPrototype.ts";
import { assertNotHugeSparse, growArray } from "../internal/sparse.ts";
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
	/** Whether an existing-child descent rebinds the active source path. */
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

type WalkMode = "existing" | "copy";
type WriteEntry = (
	target: object,
	source: object,
	key: PropertyKey,
	state: WalkState,
) => void;

/**
 * Write each key of source `s` into target `t` using `writeEntry`, one level deeper. An `existing`
 * target (one already in `target`, not a fresh copy) is walked once per source object. Charges the
 * revisit budget and grows an array target to match an array source's length.
 */
function walkInto(
	t: object,
	s: object,
	state: WalkState,
	mode: WalkMode,
	writeEntry: WriteEntry,
): void {
	if (mode === "existing" && markWalked(t, s, state)) return;
	const keys = enumerableKeys(s);
	state.budget.note(s, keys.length);
	enterDepth();
	const previous = state.copies.get(s);
	const ownsBinding = previous === undefined || state.preserveExisting;
	if (ownsBinding) state.copies.set(s, t);
	try {
		if (Array.isArray(s)) {
			assertNotHugeSparse(s);
			if (Array.isArray(t)) {
				if (mode === "copy") growArray(t, s.length, keys.length);
				// Existing targets can be proxies with a length assignment trap.
				else if (t.length < s.length) t.length = s.length;
			}
		}
		for (const key of keys) writeEntry(t, s, key, state);
	} finally {
		if (ownsBinding) {
			if (previous === undefined) state.copies.delete(s);
			else state.copies.set(s, previous);
		}
		exitDepth();
	}
}

// Keep __proto__ skipped for arrays whose final prototype is non-null.
const emptyArrayPrototype = Object.create(null) as object;

/** Copy an array with a custom prototype before exposing it to inherited keys or accessors. */
function copyContainer(
	source: object,
	state: WalkState,
	writeEntry: WriteEntry,
): object {
	const proto = Object.getPrototypeOf(source) as object | null;
	const array = Array.isArray(source);
	const copy = array ? [] : (Object.create(proto) as object);
	if (array && proto === null) Object.setPrototypeOf(copy, null);
	else if (array && !isUnsubclassedArray(source))
		Object.setPrototypeOf(copy, emptyArrayPrototype);
	walkInto(copy, source, state, "copy", writeEntry);
	if (array && proto !== null && proto !== Array.prototype)
		Object.setPrototypeOf(copy, proto);
	return copy;
}

function isReadOnly(desc: PropertyDescriptor | undefined): boolean {
	return (
		desc !== undefined &&
		("value" in desc ? desc.writable === false : desc.set === undefined)
	);
}

function writeValue(target: object, key: PropertyKey, value: unknown): void {
	if (typeof key === "symbol" && Object.hasOwn(target, key))
		(target as Record<symbol, unknown>)[key] = value;
	else writeKey(target, key, value);
}

function mergeKey(
	t: object,
	s: object,
	key: PropertyKey,
	state: WalkState,
): void {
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
		walkInto(tv as object, source, state, "existing", mergeKey);
		return;
	}
	writeValue(t, key, active ?? copyContainer(source, state, mergeKey));
}

/**
 * Deeply merges the own enumerable string and symbol keys of each source into `target` and returns
 * `target`, like lodash's `merge`. Plain objects merge into plain objects, and arrays merge into
 * arrays; anything else, or a container of the other kind, is assigned directly. A plain object or
 * array from a source is copied first, with its prototype, so `target` never shares it. An
 * `undefined` source value skips keys already on the target or its prototype. The keys
 * `__proto__`, `constructor`, and `prototype` are defined as own data properties, even when
 * their source value is `undefined` and the target only inherits the key. Ordinary string keys
 * and own symbol keys use assignment, so setters run; existing own symbol data properties keep
 * their descriptors, and new symbol keys are defined as own enumerable data properties. A
 * read-only target key throws a `TypeError`.
 * Replacing an own `constructor` function with an object is refused. Cycles point back to the
 * corresponding target container. When multiple keys share a source object outside a cycle, each
 * key gets its own copy if a new container is needed.
 * @param target The object to modify.
 * @param sources Objects to merge in, left to right; sources that are not objects are skipped.
 * @returns `target`.
 * @throws {TypeError} when `target` is not an object, or when a target key is read-only or has only
 * a getter.
 * @throws {RangeError} if nesting exceeds 1000 levels, an array index or `length` would grow an
 * array past its end, a source is a huge sparse array, or copying shared objects would exceed
 * 500000 units of work.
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
				"existing",
				mergeKey,
			);
		}
		return target;
	});
}

/**
 * Whether `defaults` fills `key` on `target`: it must not be a getter without a setter, and it must
 * either read as `undefined` or be a string key present only on `Object.prototype`.
 */
function needsDefault(
	target: object,
	key: PropertyKey,
	value: unknown,
	own: PropertyDescriptor | undefined,
): boolean {
	if (own !== undefined) {
		if ("get" in own && own.set === undefined) return false;
		return value === undefined;
	}
	for (
		let owner = Object.getPrototypeOf(target) as object | null;
		owner !== null;
		owner = Object.getPrototypeOf(owner) as object | null
	) {
		const desc = Object.getOwnPropertyDescriptor(owner, key);
		if (desc === undefined) continue;
		if ("get" in desc && desc.set === undefined) return false;
		return (
			value === undefined ||
			(typeof key === "string" && isObjectPrototype(owner))
		);
	}
	return value === undefined;
}

function skipsProto(target: object, key: PropertyKey): boolean {
	return key === "__proto__" && Object.getPrototypeOf(target) !== null;
}

/**
 * Fills each key on `target` that reads as `undefined` with the value from the first source that
 * has it, and returns `target`, like lodash's `defaults`. A string key inherited only from
 * `Object.prototype` (such as `toString`) also counts as missing, whereas one inherited from a
 * class does not. Keys on `target` that have only a getter are left alone. Only the own enumerable
 * string and symbol keys of each source are considered. Own symbol keys use assignment, so their
 * setters run; existing own symbol data properties keep their descriptors when filled, and new
 * symbol keys are defined as own enumerable data properties.
 * @param target The object to fill.
 * @param sources Objects to read defaults from, left to right; sources that are not objects are
 * skipped.
 * @returns `target`.
 * @throws {TypeError} when `target` is not an object, or when filling a read-only property.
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
		for (const key of enumerableKeys(record)) {
			if (skipsProto(target, key)) continue;
			const current = (target as Record<PropertyKey, unknown>)[key];
			const own = Object.getOwnPropertyDescriptor(target, key);
			if (!needsDefault(target, key, current, own)) continue;
			const value = record[key];
			assertArrayInRange(target, key, value);
			writeValue(target, key, value);
		}
	}
	return target;
}

function fillKey(
	t: object,
	s: object,
	key: PropertyKey,
	state: WalkState,
): void {
	if (skipsProto(t, key)) return;
	const own = Object.getOwnPropertyDescriptor(t, key);
	const specialAccessor =
		own !== undefined && !("value" in own) && DANGEROUS_KEYS.has(key);
	if (specialAccessor && own.set === undefined) return;
	const tv = (t as Record<PropertyKey, unknown>)[key];
	if (needsDefault(t, key, tv, own)) {
		const sv = (s as Record<PropertyKey, unknown>)[key];
		if (sv === undefined && key in t) return;
		assertArrayInRange(t, key, sv);
		const value =
			Array.isArray(sv) || isPlainObject(sv)
				? (state.copies.get(sv) ?? copyContainer(sv, state, fillKey))
				: sv;
		writeValue(t, key, value);
		return;
	}
	if (own === undefined || specialAccessor) return;
	const tvArray = Array.isArray(tv);
	if (!tvArray && !isPlainObject(tv)) return;
	const sv = (s as Record<PropertyKey, unknown>)[key];
	const sameKind = tvArray ? Array.isArray(sv) : isPlainObject(sv);
	if (!sameKind || state.copies.get(sv as object) === tv) return;
	walkInto(tv as object, sv as object, state, "existing", fillKey);
}

/**
 * {@link defaults}, recursively: when `target` and a source both have a plain object (or both have
 * an array) at a key, the source fills the missing keys inside it. A filled plain object or array
 * is copied with its prototype so `target` never shares it with a source. An explicit `undefined`
 * source value fills only a key missing from `target`; keys already present, including read-only
 * properties and inherited `Object.prototype` keys, are left untouched. A cycle points back to
 * the nearest target container being filled for that source at that depth. Filling `__proto__`
 * requires a null-prototype target. `constructor` and `prototype` are filled as own data
 * properties, and inherited values are never descended into. Own symbol keys use assignment, so
 * their setters run; existing own symbol data properties keep their descriptors when filled, and
 * new symbol keys are defined as own enumerable data properties. Only own enumerable string and
 * symbol keys of each source are considered.
 * @param target The object to fill.
 * @param sources Objects to read defaults from, left to right; sources that are not objects are
 * skipped.
 * @returns `target`.
 * @throws {TypeError} when `target` is not an object, or when filling a read-only property.
 * @throws {RangeError} if nesting exceeds 1000 levels, an index is past the end of an array, a
 * source is a huge sparse array, or copying shared objects would exceed 500000 units of work.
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
			walkInto(target, source, state, "existing", fillKey);
		}
		return target;
	});
}
