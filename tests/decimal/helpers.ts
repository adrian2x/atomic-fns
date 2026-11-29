import { Decimal } from "../../src/decimal/index.ts";

export const d = (value: string | number | bigint) => new Decimal(value);

export function seededRandom(seed: number): () => number {
	let state = seed;
	return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
}
