import { isPlainObject } from "../is/isPlainObject.ts";
import { sameValueZero } from "../internal/compare.ts";
import { enumerableKeys } from "../internal/keys.ts";
import { walkArray } from "../internal/sparse.ts";
import { enterDepth, exitDepth, guardDepth } from "../internal/walk.ts";
import { isEqual } from "./isEqual.ts";
import { isObjectOrFunction } from "./path.ts";

/** Steps a single call may take before throwing, so no input can keep it running for long. */
const MAX_MATCH_STEPS = 2 ** 25;

const STEPS_ERROR = `matching took more than ${String(MAX_MATCH_STEPS)} steps`;

/**
 * Number of answers a single call caches; past this limit it stops caching, so only time grows, not
 * memory.
 */
const MAX_REMEMBERED_PAIRS = 2 ** 20;

/** Each target maps to an open depth, a tentative match or a final answer. */
type Partners = WeakMap<object, number | Tentative | boolean>;

/** A pair found to match while depending on an open pair, which may still fail to match. */
interface Tentative {
	readonly partners: Partners;
	readonly target: object;
	/** Depth of the shallowest open pair that the answer depends on. */
	low: number;
}

/**
 * State for a single `isMatch` call. Matching is monotone (assuming a pair matches never causes
 * another pair to fail), so a pair encountered again while open is assumed to match, and any pair
 * that fails under those assumptions fails permanently. A match is final once no pair above it was
 * assumed; until then it is {@link Tentative}, reused while the pairs it depends on stay open, and
 * kept or dropped with the shallowest of them. As a result, every pair is answered once, regardless
 * of shared references or cycles.
 */
interface MatchState {
	/** Pairs by source shape and then target. */
	readonly pairs: WeakMap<object, Partners>;
	/** Tentative answers, in the order they were found. */
	readonly tentative: Tentative[];
	/** Number of tentative and final answers, excluding open pairs. */
	remembered: number;
	/** Depth of the innermost open pair. */
	depth: number;
	/** Depth of the shallowest open pair that the innermost open pair's answer depends on so far. */
	low: number;
	steps: number;
}

// Only a descent can revisit the root. Register it before matching the first child.
function startState(shape: object, target: unknown, steps: number): MatchState {
	const pairs = new WeakMap<object, Partners>();
	let depth = 0;
	if (isObjectOrFunction(target)) {
		const partners: Partners = new WeakMap();
		depth = 1;
		partners.set(target, depth);
		pairs.set(shape, partners);
	}
	return {
		pairs,
		tentative: [],
		remembered: 0,
		depth,
		low: Number.POSITIVE_INFINITY,
		steps,
	};
}

function addSteps(steps: number, count = 1): number {
	const total = steps + count;
	if (total > MAX_MATCH_STEPS) throw new RangeError(STEPS_ERROR);
	return total;
}

function step(state: MatchState, count = 1): void {
	state.steps = addSteps(state.steps, count);
}

function isObject(value: unknown): value is object {
	return typeof value === "object" && value !== null;
}

// An undefined answer means the pattern needs a subset walk.
function matchLeaf(target: unknown, source: unknown): boolean | undefined {
	if (!isObjectOrFunction(source)) return sameValueZero(target, source);
	if (Array.isArray(source)) return Array.isArray(target) ? undefined : false;
	if (!isPlainObject(source)) return isEqual(target, source);
	return undefined;
}

/**
 * Settle the answer for a pair that opened at `depth`, when the tentative list had length `mark`.
 */
function settle(
	state: MatchState,
	partners: Partners,
	target: object,
	ok: boolean,
	depth: number,
	mark: number,
	low: number,
): void {
	const { tentative } = state;
	const pending = ok && low < depth;
	if (pending) {
		step(state, tentative.length - mark);
		for (let i = mark; i < tentative.length; i++) tentative[i].low = low;
		state.low = Math.min(state.low, low);
	} else if (tentative.length > mark) {
		for (let i = mark; i < tentative.length; i++) {
			const entry = tentative[i];
			if (ok) {
				entry.partners.set(entry.target, true);
			} else {
				entry.partners.delete(entry.target);
				state.remembered--;
			}
		}
		tentative.length = mark;
	}
	if (state.remembered >= MAX_REMEMBERED_PAIRS) {
		partners.delete(target);
		return;
	}
	let answer: boolean | Tentative = ok;
	if (pending) {
		answer = { partners, target, low };
		tentative.push(answer);
	}
	partners.set(target, answer);
	state.remembered++;
}

/** Match a plain-object or array shape against an object target. */
function matchPair(target: object, shape: object, state: MatchState): boolean {
	let partners = state.pairs.get(shape);
	if (partners === undefined) {
		partners = new WeakMap();
		state.pairs.set(shape, partners);
	} else {
		const known = partners.get(target);
		if (known !== undefined) {
			if (typeof known === "boolean") return known;
			const low = typeof known === "number" ? known : known.low;
			state.low = Math.min(state.low, low);
			return true;
		}
	}
	const depth = ++state.depth;
	const outerLow = state.low;
	const mark = state.tentative.length;
	partners.set(target, depth);
	state.low = Number.POSITIVE_INFINITY;
	enterDepth();
	let ok: boolean;
	try {
		ok = Array.isArray(shape)
			? matchArray(target as unknown[], shape, state)
			: matchObject(target, shape as Record<PropertyKey, unknown>, state);
	} finally {
		exitDepth();
		state.depth--;
	}
	const low = state.low;
	state.low = outerLow;
	settle(state, partners, target, ok, depth, mark, low);
	return ok;
}

/**
 * Checks whether each shape in `wanted` can be matched to its own candidate using augmenting paths
 * (Kuhn's algorithm), so the result does not depend on the order of either array.
 */
function canPlaceAll(
	candidates: object[],
	wanted: object[],
	state: MatchState,
): boolean {
	const owner: number[] = new Array<number>(candidates.length).fill(-1);
	const seenBy: number[] = new Array<number>(candidates.length).fill(-1);
	const fits = (shapeIndex: number, candidateIndex: number): boolean =>
		matchCandidate(candidates[candidateIndex], wanted[shapeIndex], state);
	const unplaced: number[] = [];
	// First fit, where every candidate before `firstFree` is taken; augmenting paths repair the rest.
	let firstFree = 0;
	for (let shapeIndex = 0; shapeIndex < wanted.length; shapeIndex++) {
		let placed = false;
		for (
			let candidateIndex = firstFree;
			candidateIndex < candidates.length && !placed;
			candidateIndex++
		) {
			if (owner[candidateIndex] >= 0) step(state);
			else if (fits(shapeIndex, candidateIndex)) {
				owner[candidateIndex] = shapeIndex;
				placed = true;
			}
		}
		while (firstFree < candidates.length && owner[firstFree] >= 0) firstFree++;
		if (!placed) unplaced.push(shapeIndex);
	}
	for (const root of unplaced) {
		const path: { shapeIndex: number; next: number }[] = [
			{ shapeIndex: root, next: 0 },
		];
		const taken: number[] = [];
		let placed = false;
		while (path.length > 0 && !placed) {
			const frame = path[path.length - 1];
			if (frame.next === candidates.length) {
				path.pop();
				taken.pop();
				continue;
			}
			const candidateIndex = frame.next++;
			if (seenBy[candidateIndex] === root) {
				step(state);
				continue;
			}
			if (!fits(frame.shapeIndex, candidateIndex)) continue;
			seenBy[candidateIndex] = root;
			taken.push(candidateIndex);
			if (owner[candidateIndex] < 0) {
				for (let i = 0; i < path.length; i++)
					owner[taken[i]] = path[i].shapeIndex;
				placed = true;
			} else {
				path.push({ shapeIndex: owner[candidateIndex], next: 0 });
			}
		}
		if (!placed) return false;
	}
	return true;
}

function matchCandidate(
	target: object,
	shape: object,
	state: MatchState,
): boolean {
	step(state);
	return matchLeaf(target, shape) ?? matchPair(target, shape, state);
}

function matchArray(
	target: unknown[],
	source: unknown[],
	state?: MatchState,
): boolean {
	let steps = state?.steps ?? 1;
	const wantedValues = new Map<unknown, number>();
	const wantedShapes: object[] = [];
	let unmet = 0;
	walkArray(source, (event) => {
		if (event.kind !== "value") return;
		steps = addSteps(steps);
		if (isObject(event.value)) {
			wantedShapes.push(event.value);
		} else {
			wantedValues.set(event.value, (wantedValues.get(event.value) ?? 0) + 1);
			unmet++;
		}
	});
	const candidates: object[] = [];
	walkArray(target, (event) => {
		if (event.kind !== "value") return;
		steps = addSteps(steps);
		const count = wantedValues.get(event.value);
		if (count !== undefined && count > 0) {
			wantedValues.set(event.value, count - 1);
			unmet--;
		} else if (wantedShapes.length > 0 && isObjectOrFunction(event.value)) {
			candidates.push(event.value);
		}
	});
	if (state) state.steps = steps;
	if (unmet > 0 || wantedShapes.length > candidates.length) return false;
	if (wantedShapes.length === 0) return true;
	const session = state ?? startState(source, target, steps);
	if (wantedShapes.length === 1 && candidates.length === 1)
		return matchCandidate(candidates[0], wantedShapes[0], session);
	return canPlaceAll(candidates, wantedShapes, session);
}

function matchObject(
	target: unknown,
	source: Record<PropertyKey, unknown>,
	parentState?: MatchState,
): boolean {
	const keys = enumerableKeys(source);
	if (target === null || target === undefined) return keys.length === 0;
	const base = Object(target) as Record<PropertyKey, unknown>;
	let state = parentState;
	let steps = 1;
	for (const key of keys) {
		const wanted = source[key];
		if (state) step(state);
		else steps = addSteps(steps);
		if (wanted === undefined) {
			if (!(key in base) || base[key] !== undefined) return false;
			continue;
		}
		const value = base[key];
		const answer = matchLeaf(value, wanted);
		if (answer === false) return false;
		if (answer === true) continue;
		if (!isObjectOrFunction(value)) return false;
		state ??= startState(source, target, steps);
		if (!matchPair(value, wanted as object, state)) return false;
	}
	return true;
}

/**
 * Returns true when `obj` deeply has every key of `source` with an {@link isEqual} value, as
 * lodash's `isMatch` checks. A plain object in `source` matches an object or function that has at least all own
 * enumerable keys of that source object (including symbols), and a key whose source value is
 * `undefined` must be present with the value `undefined`. An array in `source` matches an array
 * with a match for each of its elements, using each element of `obj` at most once, so arrays match
 * as subsets in any order. Holes are not elements: like absent keys, a hole requires nothing in
 * `source` and matches nothing in `obj`. Anything else in `source` (including a `Date` or `Map`)
 * must be {@link isEqual} to the corresponding value. At the top level, `obj` may be any value:
 * primitives are treated as their boxed form, and `null` or `undefined` matches only a `source`
 * with no keys.
 *
 * Cycles are assumed to match, and each pair of objects is answered once.
 * Each source property visited counts as one step toward the work limit.
 * @param obj The value to test.
 * @param source The partial shape to look for.
 * @returns Whether `obj` matches.
 * @throws {RangeError} if nesting exceeds 1000 levels or work exceeds 33554432 steps.
 * @example
 * ```ts
 * isMatch({ a: 1, b: { c: 2, d: 3 } }, { b: { c: 2 } }); // true
 * isMatch({ tags: ["a", "b", "c"] }, { tags: ["c", "a"] }); // true
 * isMatch({ a: 1 }, { a: undefined }); // false
 * isMatch({}, { a: {} }); // false
 * ```
 */
export function isMatch(obj: unknown, source: unknown): boolean {
	return guardDepth(() => {
		const answer = matchLeaf(obj, source);
		if (answer !== undefined) return answer;
		enterDepth();
		try {
			return Array.isArray(source)
				? matchArray(obj as unknown[], source)
				: matchObject(obj, source as Record<PropertyKey, unknown>);
		} finally {
			exitDepth();
		}
	});
}

/**
 * Returns a predicate that checks whether a value matches `source` by the rules of {@link isMatch};
 * this is lodash's `matches` shorthand for passing to `filter`, `find`, and the like.
 * @param source The partial shape to look for.
 * @returns `(obj) => isMatch(obj, source)`.
 * @example
 * ```ts
 * const users = [
 * 	{ name: "a", active: true },
 * 	{ name: "b", active: false },
 * ];
 * users.filter(matches({ active: true })); // [{ name: "a", active: true }]
 * ```
 */
export function matches(source: unknown): (obj: unknown) => boolean {
	return (obj) => isMatch(obj, source);
}
