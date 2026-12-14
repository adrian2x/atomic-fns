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
	readonly ownsCopy: boolean;
	next: number;
}

type WriteEntry = (
	frame: WalkFrame,
	key: PropertyKey,
	state: WalkState,
) => WalkFrame | undefined;

function leaveFrame(frame: WalkFrame, state: WalkState): void {
	if (frame.ownsCopy) state.copies.delete(frame.source);
	exitDepth();
}

function enterFrame(
	t: object,
	s: object,
	state: WalkState,
	parent?: WalkFrame,
	copy?: CopyCompletion,
): WalkFrame | undefined {
	if (copy === undefined && markWalked(t, s, state)) return;
	const keys = enumerableKeys(s);
	state.budget.note(s, keys.length);
	enterDepth();
	const ownsCopy = state.copies.get(s) === undefined;
	if (ownsCopy) state.copies.set(s, t);
	const frame: WalkFrame = {
		target: t,
		source: s,
		parent,
		copy,
		keys,
		ownsCopy,
		next: 0,
	};
	try {
		if (Array.isArray(s)) {
			assertNotHugeSparse(s);
			if (Array.isArray(t)) {
				if (copy !== undefined) growArray(t, s.length, keys.length);
				// Existing targets can be proxies with a length assignment trap.
				else if (t.length < s.length) t.length = s.length;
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
	writeValue: typeof writeKey,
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
		writeKey(t, key, sv);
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
	writeKey(t, key, active);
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
 * use assignment, so setters run.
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
				{ copies: new WeakMap(), pairs: new WeakMap(), budget },
				mergeKey,
				writeKey,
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
): boolean {
	for (
		let owner: object | null = target;
		owner !== null;
		owner = Object.getPrototypeOf(owner) as object | null
	) {
		const desc = Object.getOwnPropertyDescriptor(owner, key);
		if (desc === undefined) continue;
		if ("get" in desc && desc.set === undefined) return false;
		return (
			value === undefined ||
			(typeof key === "string" && owner !== target && isObjectPrototype(owner))
		);
	}
	return value === undefined;
}

function skipsProto(target: object, key: PropertyKey): boolean {
	return key === "__proto__" && Object.getPrototypeOf(target) !== null;
}

function writeDefault(target: object, key: PropertyKey, value: unknown): void {
	if (DANGEROUS_KEYS.has(key)) {
		const own = Object.getOwnPropertyDescriptor(target, key);
		if (
			own?.configurable &&
			own.writable === false &&
			own.value === undefined
		) {
			Object.defineProperty(target, key, {
				value,
				enumerable: true,
				writable: true,
				configurable: true,
			});
			return;
		}
	}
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
			if (skipsProto(target, key)) continue;
			const current = (target as Record<PropertyKey, unknown>)[key];
			if (!needsDefault(target, key, current)) continue;
			const value = record[key];
			assertArrayInRange(target, key, value);
			writeDefault(target, key, value);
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
	const own = Object.getOwnPropertyDescriptor(t, key);
	const specialAccessor =
		own !== undefined && !("value" in own) && DANGEROUS_KEYS.has(key);
	if (specialAccessor && own.set === undefined) return;
	const tv = (t as Record<PropertyKey, unknown>)[key];
	if (needsDefault(t, key, tv)) {
		const sv = (s as Record<PropertyKey, unknown>)[key];
		if (sv === undefined) return;
		assertArrayInRange(t, key, sv);
		if (Array.isArray(sv) || isPlainObject(sv)) {
			const active = state.copies.get(sv);
			if (active === undefined) return enterCopy(frame, key, sv, state);
			writeDefault(t, key, active);
		} else {
			writeDefault(t, key, sv);
		}
		return undefined;
	}
	if (own === undefined || specialAccessor) return;
	const tvArray = Array.isArray(tv);
	if (!tvArray && !isPlainObject(tv)) return;
	const sv = (s as Record<PropertyKey, unknown>)[key];
	const sameKind = tvArray ? Array.isArray(sv) : isPlainObject(sv);
	if (!sameKind) return;
	const source = sv as object;
	const active = state.copies.get(source);
	if (active === undefined || isReadOnly(own))
		return enterFrame(tv as object, source, state, frame);
	if (active !== tv) writeDefault(t, key, active);
	return undefined;
}

/**
 * {@link defaults}, recursively: when `target` and a source both have a plain object (or both have
 * an array) at a key, the source fills the missing keys inside it. A filled plain object or array
 * is copied with its prototype so `target` never shares it with a source. Cycles point back to
 * the corresponding target container. Filling `__proto__` requires a null-prototype target.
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
				copies: new WeakMap(),
				pairs: new WeakMap(),
				budget,
			};
			walkInto(target, source, state, fillKey, writeDefault);
		}
		return target;
	});
}
