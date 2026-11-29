import { isPlainObject } from "../is/isPlainObject.ts";
import { enumerableKeys } from "../internal/keys.ts";
import { assertNotHugeSparse } from "../internal/sparse.ts";
import {
	enterDepth,
	exitDepth,
	guardDepth,
	RevisitBudget,
} from "../internal/walk.ts";
import { assertArrayInRange, writeKey } from "./parsePath.ts";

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
	writeEntry: (key: PropertyKey) => void,
): void {
	if (mode === "existing" && markWalked(t, s, state)) return;
	const keys = enumerableKeys(s);
	state.budget.note(s, keys.length);
	enterDepth();
	try {
		if (Array.isArray(s) && Array.isArray(t)) {
			assertNotHugeSparse(s);
			if (t.length < s.length) t.length = s.length;
		}
		for (const key of keys) writeEntry(key);
	} finally {
		exitDepth();
	}
}

/**
 * Copy `source` with `fill` into an empty array or an object with the prototype of `source`. While
 * `fill` runs, `source` maps to the copy, so a cycle in `source` points back to the copy.
 */
function copyWith(
	state: WalkState,
	source: object,
	fill: (copy: object) => void,
): object {
	const copy: object = Array.isArray(source)
		? []
		: (Object.create(Object.getPrototypeOf(source) as object | null) as object);
	state.copies.set(source, copy);
	try {
		fill(copy);
	} finally {
		state.copies.delete(source);
	}
	return copy;
}

function mergeKey(
	t: object,
	s: object,
	key: PropertyKey,
	state: WalkState,
): void {
	const sv = (s as Record<PropertyKey, unknown>)[key];
	assertArrayInRange(t, key, sv);
	const tv = Object.hasOwn(t, key)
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
	if (sv === undefined && key in t) return;
	const svArray = Array.isArray(sv);
	if (!svArray && !isPlainObject(sv)) {
		writeKey(t, key, sv);
		return;
	}
	const source = sv as object;
	const sameKind = svArray ? Array.isArray(tv) : isPlainObject(tv);
	if (sameKind) {
		mergeInto(tv as object, source, state, "existing");
		return;
	}
	const copy =
		state.copies.get(source) ??
		copyWith(state, source, (fresh) => mergeInto(fresh, source, state, "copy"));
	writeKey(t, key, copy);
}

function mergeInto(
	t: object,
	s: object,
	state: WalkState,
	mode: WalkMode,
): void {
	walkInto(t, s, state, mode, (key) => mergeKey(t, s, key, state));
}

/**
 * Deeply merges the own enumerable string and symbol keys of each source into `target` and returns
 * `target`, like lodash's `merge`. Plain objects merge into plain objects, and arrays merge into
 * arrays; anything else, or a container of the other kind, is assigned directly. A plain object or
 * array from a source is copied first, with its prototype, so `target` never shares it. An
 * `undefined` source value does not replace a key the target already has. Keys are assigned, so
 * setters run; `__proto__`, `constructor`, and `prototype` are defined as own data properties.
 * Replacing an own `constructor` function with an object is refused. When multiple keys share a
 * source object, each key gets its own copy.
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
			mergeInto(
				target,
				source,
				{ copies: new WeakMap(), pairs: new WeakMap(), budget },
				"existing",
			);
		}
		return target;
	});
}

function descriptorAlongChain(
	obj: object,
	key: PropertyKey,
): PropertyDescriptor | undefined {
	for (
		let cur: object | null = obj;
		cur;
		cur = Object.getPrototypeOf(cur) as object | null
	) {
		const desc = Object.getOwnPropertyDescriptor(cur, key);
		if (desc) return desc;
	}
	return undefined;
}

/**
 * Whether `defaults` fills `key` on `target`: it must not be a getter without a setter, and it must
 * either read as `undefined` or be a string key present only on `Object.prototype`.
 */
function needsDefault(
	target: object,
	key: PropertyKey,
	value: unknown,
): boolean {
	const fill =
		value === undefined ||
		(typeof key !== "symbol" &&
			!Object.hasOwn(target, key) &&
			value === (Object.prototype as Record<PropertyKey, unknown>)[key]);
	if (!fill) return false;
	if (key === "__proto__") return Object.getPrototypeOf(target) === null;
	const desc = descriptorAlongChain(target, key);
	return !(desc && "get" in desc && desc.set === undefined);
}

function writeDefault(target: object, key: PropertyKey, value: unknown): void {
	const desc =
		typeof key === "symbol"
			? Object.getOwnPropertyDescriptor(target, key)
			: undefined;
	if (desc && "value" in desc) {
		(target as Record<PropertyKey, unknown>)[key] = value;
	} else {
		writeKey(target, key, value);
	}
}

/**
 * Fills each key on `target` that reads as `undefined` with the value from the first source that
 * has it, and returns `target`, like lodash's `defaults`. A string key inherited only from
 * `Object.prototype` (such as `toString`) also counts as missing, whereas one inherited from a
 * class does not. Keys on `target` that have only a getter are left alone. Only the own enumerable
 * string and symbol keys of each source are considered. Existing own symbol data properties keep
 * their descriptors when filled.
 * @param target The object to fill.
 * @param sources Objects to read defaults from, left to right; sources that are not objects are
 * skipped.
 * @returns `target`.
 * @throws {TypeError} when `target` is not an object.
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
			const current = (target as Record<PropertyKey, unknown>)[key];
			if (!needsDefault(target, key, current)) continue;
			const value = record[key];
			assertArrayInRange(target, key, value);
			writeDefault(target, key, value);
		}
	}
	return target;
}

/**
 * When `value` is a plain object or array, returns a copy filled by `defaultsDeep`'s rules;
 * otherwise, returns `value`.
 */
function copyOf(value: unknown, state: WalkState): unknown {
	if (!Array.isArray(value) && !isPlainObject(value)) return value;
	return (
		state.copies.get(value) ??
		copyWith(state, value, (copy) => fillInto(copy, value, state, "copy"))
	);
}

function fillKey(
	t: object,
	s: object,
	key: PropertyKey,
	state: WalkState,
): void {
	const tv = (t as Record<PropertyKey, unknown>)[key];
	if (needsDefault(t, key, tv)) {
		const sv = (s as Record<PropertyKey, unknown>)[key];
		if (sv === undefined) return;
		assertArrayInRange(t, key, sv);
		writeDefault(t, key, copyOf(sv, state));
		return;
	}
	if (!Object.hasOwn(t, key)) return;
	const tvArray = Array.isArray(tv);
	if (!tvArray && !isPlainObject(tv)) return;
	const sv = (s as Record<PropertyKey, unknown>)[key];
	const sameKind = tvArray ? Array.isArray(sv) : isPlainObject(sv);
	if (sameKind) fillInto(tv as object, sv as object, state, "existing");
}

function fillInto(
	t: object,
	s: object,
	state: WalkState,
	mode: WalkMode,
): void {
	walkInto(t, s, state, mode, (key) => fillKey(t, s, key, state));
}

/**
 * {@link defaults}, recursively: when `target` and a source both have a plain object (or both have
 * an array) at a key, the source fills the missing keys inside it. A filled plain object or array
 * is copied with its prototype so `target` never shares it with a source; a cycle back to a source
 * itself points to `target`. Filling `__proto__` is refused unless the target has a null prototype.
 * `constructor` and `prototype` are filled as own data properties, and inherited values are never
 * descended into. Only own enumerable string and symbol keys of each source are considered.
 * @param target The object to fill.
 * @param sources Objects to read defaults from, left to right; sources that are not objects are
 * skipped.
 * @returns `target`.
 * @throws {TypeError} when `target` is not an object.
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
				copies: new WeakMap([[source, target]]),
				pairs: new WeakMap(),
				budget,
			};
			fillInto(target, source, state, "existing");
		}
		return target;
	});
}
