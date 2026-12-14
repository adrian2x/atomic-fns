/**
 * A repeatable generator of integers in `[0, 2 ** 24)`, using a linear congruential sequence from
 * `seed`.
 */
export function seededRandom(seed: number): () => number {
	return () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed >>> 8;
	};
}
