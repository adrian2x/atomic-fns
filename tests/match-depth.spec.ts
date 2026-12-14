import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { isMatch } from "../src/index.ts";

it("matches through 1000 levels on a small stack", () => {
	const entry = new URL("../src/index.ts", import.meta.url).href;
	execFileSync(process.execPath, [
		"--stack_size=256",
		"--input-type=module",
		"--eval",
		`
		import assert from "node:assert/strict";
		const { isMatch } = await import(${JSON.stringify(entry)});

		function nest(count, leaf, layer) {
			for (let i = 0; i < count; i++) leaf = layer(leaf);
			return leaf;
		}
		const record = (next) => ({ next });
		const array = (next) => [next];
		const broadFirst = (next) => [{ tag: 0 }, { tag: 0, next }];
		const narrowFirst = (next) => [{ tag: 0, next }, { tag: 0 }];
		for (const [label, count, sourceLayer, targetLayer = sourceLayer] of [
			["records", 1000, record],
			["arrays", 1000, array],
			["nested array subsets", 500, broadFirst, narrowFirst],
		]) {
			const source = nest(count, 1, sourceLayer);
			assert.equal(isMatch(nest(count, 1, targetLayer), source), true, label);
			assert.equal(isMatch(nest(count, 2, targetLayer), source), false, label);
			assert.throws(
				() => isMatch(nest(count, record(1), targetLayer), nest(count, record(1), sourceLayer)),
				RangeError,
				label,
			);
		}
		`,
	]);
});

function cycle(value: number) {
	const next: { back?: object } = {};
	const node = { next, value };
	next.back = node;
	return node;
}

const wrongCycle = cycle(2);

it.each([
	{
		name: "reassigns an element when matching an unordered subset",
		target: [{ tag: 0, id: 1 }, "extra", { tag: 0 }, 1],
		source: [1, { tag: 0 }, { tag: 0, id: 1 }],
		matches: true,
	},
	{
		name: "requires separate elements for repeated shapes",
		target: [{ tag: 0 }, { tag: 1 }],
		source: [{ tag: 0 }, { tag: 0 }],
		matches: false,
	},
	{
		name: "finds a matching cycle after rejecting a different one",
		target: [wrongCycle, cycle(1)],
		source: [cycle(1)],
		matches: true,
	},
	{
		name: "rejects a shared cycle from an earlier failed candidate",
		target: [wrongCycle, { next: wrongCycle.next, value: 1 }],
		source: [cycle(1)],
		matches: false,
	},
])("$name", ({ target, source, matches }) => {
	expect(isMatch(target, source)).toBe(matches);
});
