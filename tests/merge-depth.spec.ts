import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { defaultsDeep, merge } from "../src/index.ts";

const publicEntry = new URL("../src/index.ts", import.meta.url).href;
const smallStackProbe = `
import assert from "node:assert/strict";

const api = await import(${JSON.stringify(publicEntry)});
const combine = api[process.argv[1]];

function nest(depth, leaf) {
	let value = leaf;
	for (let level = depth - 1; level >= 0; level--)
		value = level % 2 === 0 ? { child: value } : [value];
	return value;
}

function descend(value, depth) {
	for (let level = 0; level < depth; level++) {
		assert.equal(Array.isArray(value), level % 2 === 1);
		value = level % 2 === 0 ? value.child : value[0];
	}
	return value;
}

for (const existing of [false, true]) {
	const leaf = { value: 7 };
	const source = nest(999, leaf);
	leaf.root = source;
	const target = existing ? nest(999, {}) : {};
	const originalLeaf = existing ? descend(target, 999) : undefined;
	assert.equal(combine(target, source), target);
	const result = descend(target, 999);
	assert.equal(result.value, 7);
	assert.equal(result.root, target);
	assert.notEqual(result, leaf);
	if (existing) assert.equal(result, originalLeaf);

	assert.throws(
		() => combine(existing ? nest(1001, undefined) : {}, nest(1001, 7)),
		{ name: "RangeError", message: "nesting deeper than 1000 levels" },
	);
}
`;

function nestRecords(depth: number, leaf: object): object {
	let value = leaf;
	for (let level = 0; level < depth; level++) value = { child: value };
	return value;
}

describe.each([
	{ name: "merge", combine: merge, reenter: defaultsDeep },
	{ name: "defaultsDeep", combine: defaultsDeep, reenter: merge },
])("$name depth-first traversal", ({ name, combine, reenter }) => {
	it("reaches 1000 levels and preserves the back edge on a small Node stack", () => {
		execFileSync(process.execPath, [
			"--stack_size=256",
			"--input-type=module",
			"--eval",
			smallStackProbe,
			name,
		]);
	});

	it("reads and writes each child before advancing to the next key", () => {
		const events: string[] = [];
		const existing = {};
		const target = {
			get existing() {
				events.push("target existing");
				return existing;
			},
			set copied(value: { value: number }) {
				events.push("publish copy");
				expect(value).toEqual({ value: 7 });
			},
		};
		combine(target, {
			get existing() {
				events.push("source existing");
				return {
					get value() {
						events.push("existing leaf");
						return 3;
					},
				};
			},
			copied: {
				get value() {
					events.push("copied leaf");
					return 7;
				},
			},
			get later() {
				events.push("later");
				return true;
			},
		});
		expect(existing).toEqual({ value: 3 });
		expect(events).toEqual([
			...(name === "merge"
				? ["source existing", "target existing"]
				: ["target existing", "source existing"]),
			"existing leaf",
			"copied leaf",
			"publish copy",
			"later",
		]);
	});

	it("can reenter at the remaining depth after nested calls fail", () => {
		const outer = nestRecords(899, {
			get value() {
				expect(() => reenter({}, nestRecords(100, { value: 7 }))).toThrow(
					new RangeError("nesting deeper than 1000 levels"),
				);

				const invalid = new TypeError("invalid options");
				const target = nestRecords(98, {
					set options(value: { retries: number }) {
						if (value.retries < 0) throw invalid;
					},
				});
				expect(() =>
					reenter(target, nestRecords(98, { options: { retries: -1 } })),
				).toThrow(invalid);

				const recovered = reenter({}, nestRecords(99, { value: 7 }));
				expect(recovered).toHaveProperty(`${"child.".repeat(99)}value`, 7);
				return 11;
			},
		});
		expect(combine({}, outer)).toHaveProperty(
			`${"child.".repeat(899)}value`,
			11,
		);
	});
});
