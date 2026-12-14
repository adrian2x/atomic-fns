import assert from "node:assert/strict";
import { deburr } from "../src/string/index.ts";

function measure<T>(fn: () => T, expected: T): number[] {
	assert.deepEqual(fn(), expected);
	return Array.from({ length: 3 }, () => {
		const start = performance.now();
		const result = fn();
		const elapsed = performance.now() - start;
		assert.deepEqual(result, expected);
		return elapsed;
	});
}

for (const { name, marks, count, repeats, normalized } of [
	{
		name: "doubled marks",
		marks: "\u0344",
		count: 30,
		repeats: 100_000,
		normalized: "\u0308\u0301".repeat(30),
	},
	{
		name: "long marks",
		marks: "\u0301",
		count: 1000,
		repeats: 3000,
		normalized: "\u0301".repeat(30),
	},
] as const) {
	const input = `ก${marks.repeat(count)}`.repeat(repeats);
	const output = `ก${normalized}`.repeat(repeats);
	console.log(
		JSON.stringify({
			name,
			milliseconds: measure(() => deburr(input), output),
		}),
	);
}
