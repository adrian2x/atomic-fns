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

function isStackOverflow(e: unknown): boolean {
	if (!(e instanceof Error)) return false;
	if (e instanceof RangeError)
		return e.message.includes("Maximum call stack size exceeded");
	return e.name === "InternalError" && e.message.includes("too much recursion");
}

/**
 * Run the outermost call of a walk. If an engine stack overflow occurs inside it (which a deep walk
 * can still hit on a small stack), it is converted into the same `RangeError` that
 * {@link enterDepth} throws, and the depth count is reset. A call made while another walk is
 * already running (such as a customizer that calls `isEqual`) runs `fn` directly.
 */
export function guardDepth<T>(fn: () => T): T {
	if (depth !== 0) return fn();
	try {
		return fn();
	} catch (e) {
		if (isStackOverflow(e)) throw new RangeError(DEPTH_ERROR, { cause: e });
		throw e;
	} finally {
		depth = 0;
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
		this.#spent += Math.max(1, Math.ceil(keyCount / KEYS_PER_WORK_UNIT));
		if (this.#spent > this.#limit) throw new RangeError(this.#message);
	}
}
