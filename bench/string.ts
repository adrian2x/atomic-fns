import assert from "node:assert/strict";
import { deburr, words } from "../src/string/index.ts";

type WordsInput = {
	name: string;
	build: (n: number) => string;
	expected: (n: number) => string[];
};

const wordsInputs: WordsInput[] = [
	{
		name: "spaces",
		build: (n) => " a".repeat(n),
		expected: (n) => Array(n).fill("a"),
	},
	{
		name: "case",
		build: (n) => "aA".repeat(n),
		expected: (n) => ["a", ...Array(n - 1).fill("Aa"), "A"],
	},
	{
		name: "apostrophes",
		build: (n) => "a'".repeat(n),
		expected: (n) => [`${"a'".repeat(n - 1)}a`],
	},
	{
		name: "digits",
		build: (n) => "1t".repeat(n),
		expected: (n) => Array(n).fill(["1", "t"]).flat(),
	},
	{
		name: "families",
		build: (n) => "👨‍👩‍👧".repeat(n / 5),
		expected: (n) => Array(n / 5).fill("👨‍👩‍👧"),
	},
	{
		name: "accents",
		build: (n) => "é".repeat(2 * n),
		expected: (n) => ["é".repeat(2 * n)],
	},
	{
		name: "punctuation",
		build: (n) => `${"a".repeat(2 * n)}!`,
		expected: (n) => ["a".repeat(2 * n)],
	},
	{
		name: "capitals",
		build: (n) => "A'S".repeat(n),
		expected: (n) => ["A'S".repeat(n)],
	},
	{
		name: "keycaps",
		build: (n) => "1️⃣".repeat(n),
		expected: (n) => Array(n).fill("1️⃣"),
	},
];

const SMALL = 12_500;
const LARGE = 50_000;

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

for (const { name, build, expected } of wordsInputs) {
	const small = build(SMALL);
	const large = build(LARGE);
	const smallMs = measure(() => words(small), expected(SMALL));
	const largeMs = measure(() => words(large), expected(LARGE));
	console.log(
		JSON.stringify({
			name,
			smallMs,
			largeMs,
			ratio: Math.min(...largeMs) / Math.min(...smallMs),
		}),
	);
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
