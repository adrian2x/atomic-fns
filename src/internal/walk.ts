/**
 * Depth and cycle guards shared by the deep walks (`isEqual`, `cloneDeep`, `merge`, `defaultsDeep`,
 * `omit`, `flattenObject`, `stableStringify`, `isMatch`, `matches`).
 */

/** Maximum nesting depth a walk follows before throwing. */
export const MAX_DEPTH = 1000;

/** Message for the `RangeError` thrown when a walk exceeds {@link MAX_DEPTH}. */
export const DEPTH_ERROR = `nesting deeper than ${String(MAX_DEPTH)} levels`;

/** Shared across all running walks, so a walk that re-enters another continues counting. */
let depth = 0;

/**
 * Go one level deeper. Throws `RangeError` past {@link MAX_DEPTH}. Pair with {@link exitDepth} in a
 * `finally` block at the recursion site.
 */
export function enterDepth(): void {
	if (depth >= MAX_DEPTH) throw new RangeError(DEPTH_ERROR);
	depth++;
}

/** Come back up one level. Must follow a matching {@link enterDepth}. */
export function exitDepth(): void {
	depth--;
}

/**
 * Run a walk with the current depth and restore it on exit, including when a reentrant walk throws.
 */
export function guardDepth<T>(fn: () => T): T {
	const savedDepth = depth;
	try {
		return fn();
	} finally {
		depth = savedDepth;
	}
}

/**
 * The objects on the current path from the root of a walk, so the walk can distinguish a cycle from
 * an object that is merely shared.
 */
export class Ancestors {
	readonly #open = new Set<object>();

	/** Whether `obj` is on the current path. */
	has(obj: object): boolean {
		return this.#open.has(obj);
	}

	/** Step into `obj`, one level deeper; throws `RangeError` past {@link MAX_DEPTH}. */
	enter(obj: object): void {
		enterDepth();
		this.#open.add(obj);
	}

	leave(obj: object): void {
		exitDepth();
		this.#open.delete(obj);
	}
}

/** Number of keys covered by one work unit, so a wide container is weighted by what it copies. */
const KEYS_PER_WORK_UNIT = 16;
const { ceil, max } = Math;

export function revisitCost(keyCount: number): number {
	return max(1, ceil(keyCount / KEYS_PER_WORK_UNIT));
}

/**
 * A budget for walks that re-expand shared containers (`merge` copies a shared row once for each
 * place it appears). The first expansion of a container is free; each subsequent one costs one unit
 * per {@link KEYS_PER_WORK_UNIT} keys, rounded up, with a minimum of one unit even for an empty
 * container. The walk throws `RangeError(message)` once it has spent more than `limit` units.
 */
export class RevisitBudget {
	readonly #limit: number;
	readonly #message: string;
	readonly #seen = new WeakSet<object>();
	#spent = 0;

	constructor(limit: number, message: string) {
		this.#limit = limit;
		this.#message = message;
	}

	/** Record that `obj` (with `keyCount` own keys) is being expanded. */
	note(obj: object, keyCount: number): void {
		if (!this.#seen.has(obj)) {
			this.#seen.add(obj);
			return;
		}
		this.#spent += revisitCost(keyCount);
		if (this.#spent > this.#limit) throw new RangeError(this.#message);
	}
}
