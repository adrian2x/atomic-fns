import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { isEqualWith } from "../src/index.ts";

function runOnSmallStack(checks: string): void {
	const entry = new URL("../src/index.ts", import.meta.url).href;
	execFileSync(process.execPath, [
		"--stack_size=256",
		"--input-type=module",
		"--eval",
		`
		import assert from "node:assert/strict";
		const { isEqual, isEqualWith, isMatch } = await import(${JSON.stringify(entry)});
		const map = (next) => new Map([["next", next]]);
		function nest(layer, count, leaf) {
			for (let i = 0; i < count; i++) leaf = layer(leaf);
			return leaf;
		}
		const depthError = (error) =>
			error instanceof RangeError &&
			error.message === "nesting deeper than 1000 levels" &&
			!Object.hasOwn(error, "cause");
		${checks}
		`,
	]);
}

it("matches independent Map chains within the depth limit of a containing record", () => {
	runOnSmallStack(`
		const wrapped = (depth, leaf) => ({ m: nest(map, depth, leaf) });
		for (const depth of [500, 999]) {
			assert.equal(isMatch(wrapped(depth, 1), wrapped(depth, 1)), true, String(depth));
			assert.equal(isMatch(wrapped(depth, 1), wrapped(depth, 2)), false, String(depth));
		}
		assert.throws(() => isMatch(wrapped(1000, 1), wrapped(1000, 1)), depthError);
	`);
});

it("compares through 1000 levels and shares the limit with reentrant calls", () => {
	runOnSmallStack(`
		const layers = {
			array: (next) => [next],
			record: (next) => ({ next }),
			map,
			error: (cause) => new Error("outer", { cause }),
		};
		function cycle(value) {
			const leaf = {};
			const root = nest(map, 999, leaf);
			leaf.back = root;
			leaf.value = value;
			return root;
		}
		for (const [name, compare] of [
			["isEqual", isEqual],
			["isEqualWith", (a, b) => isEqualWith(a, b, () => undefined)],
		]) {
			for (const [shape, layer] of Object.entries(layers)) {
				const label = name + " " + shape;
				assert.equal(compare(nest(layer, 1000, 1), nest(layer, 1000, 1)), true, label);
				assert.equal(compare(nest(layer, 1000, 1), nest(layer, 1000, 2)), false, label);
				assert.throws(
					() => compare(nest(layer, 1001, 1), nest(layer, 1001, 1)), depthError, label,
				);
			}
			assert.equal(compare(cycle(1), cycle(1)), true, name);
			assert.equal(compare(cycle(1), cycle(2)), false, name);
		}
		assert.equal(isEqual({
			get value() {
				assert.throws(
					() => isEqual(nest(map, 1000, 1), nest(map, 1000, 1)), depthError,
				);
				assert.equal(isEqual(nest(map, 999, 1), nest(map, 999, 1)), true);
				return 1;
			},
		}, { value: 1 }), true);
	`);
});

it("resumes live Map iteration after a nested customizer changes entries", () => {
	const left = new Map<string, unknown>([
		["first", { leaf: 1 }],
		["removed", 2],
		["later", 3],
	]);
	const right = new Map(left);
	right.set("first", { leaf: 1 });
	right.set("later", 0);
	const keys: unknown[] = [];
	expect(
		isEqualWith(left, right, (_a, _b, key) => {
			keys.push(key);
			if (key === "leaf") {
				left.delete("removed");
				right.delete("removed");
				right.set("later", 3);
				left.set("added", 4);
				right.set("added", 4);
			}
			return undefined;
		}),
	).toBe(true);
	expect(keys).toEqual([undefined, "first", "leaf", "later", "added"]);
});
