const slot = Symbol.for("atomic-fns.uniqueId");
const realm = globalThis as typeof globalThis & {
	[slot]?: { counter: number | bigint };
};

/**
 * The next id from a single realm-wide counter, as a decimal string: '1', '2', and so on. Every
 * copy of atomic-fns loaded in this realm shares the counter. Each worker and process counts
 * independently, so ids repeat across them; use {@link uuid} for that. Takes no parameters: like
 * `crypto.randomUUID`, it ignores any arguments passed at runtime, including a lodash-style prefix
 * argument. Add a prefix with a template string instead.
 * @returns The next id as a decimal string.
 * @example
 * ```ts
 * uniqueId() // "1"
 * `user_${uniqueId()}`; // "user_2"
 * ```
 */
export function uniqueId(): string {
	const state = (realm[slot] ??= { counter: 0n });
	state.counter = BigInt(state.counter) + 1n;
	return String(state.counter);
}
