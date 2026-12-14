// Appended to the source by Vitest and to the benchmark's temporary copy.
export const pow10CacheExports = `
export {
	POW10_TABLE as linearCache,
	POW10_BLOCK_TABLE as blockCache,
	POW10_SQUARE_TABLE as squareCache,
};
`;

export type Pow10Module =
	typeof import("../../src/decimal/internal/pow10.ts") & {
		linearCache: readonly bigint[];
		blockCache: readonly bigint[];
		squareCache: readonly bigint[];
	};

export function cachedDigits({
	linearCache,
	blockCache,
	squareCache,
}: Pow10Module): number {
	let total = 0;
	for (const table of [linearCache, blockCache, squareCache]) {
		for (const power of table) total += power.toString().length;
	}
	return total;
}
