import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { omit } from "../src/index.ts";

const publicEntry = new URL("../src/index.ts", import.meta.url).href;
const smallStackProbe = `
import assert from "node:assert/strict";
import { omit } from ${JSON.stringify(publicEntry)};

const shape = process.argv[1];
const leaf = shape === "array" ? [1, 2] : { drop: 1, keep: 2 };
const path = [shape === "array" ? 0 : "drop"];
let source = leaf;
for (let level = 1; level < 1000; level++) {
	const array = shape === "array" || (shape === "mixed" && level % 2 === 1);
	source = array ? [source] : { child: source };
	path.push(array ? 0 : "child");
}
path.reverse();

const arrayRoot = shape === "array";
assert.throws(
	() => omit(arrayRoot ? [source] : { child: source }, [[arrayRoot ? 0 : "child", ...path]]),
	(error) => error instanceof RangeError && error.message === "nesting deeper than 1000 levels",
);

let copy = omit(source, [path]);
let original = source;
for (const key of path.slice(0, -1)) {
	assert.notEqual(copy, original);
	assert.equal(Array.isArray(copy), typeof key === "number");
	copy = copy[key];
	original = original[key];
}
assert.deepEqual(copy, arrayRoot ? [, 2] : { keep: 2 });
assert.deepEqual(leaf, arrayRoot ? [1, 2] : { drop: 1, keep: 2 });
`;

it.each(["array", "record", "mixed"])(
	"omits through 1000 %s levels on a small Node stack",
	(shape) => {
		execFileSync(process.execPath, [
			"--stack-size=256",
			"--input-type=module",
			"--eval",
			smallStackProbe,
			shape,
		]);
	},
);

it("releases depth after a caught failure inside a getter", () => {
	let nested: object = { drop: 1 };
	for (let i = 1; i < 999; i++) nested = { a: nested };
	const source = {
		get resumed() {
			expect(() => omit({ a: { b: new Date() } }, "a.b.x")).toThrow(TypeError);
			return omit(nested, `${"a.".repeat(998)}drop`) !== nested;
		},
	};
	expect(omit(source, "unused")).toEqual({ resumed: true });
});

it("resumes a sparse array copy after reading each descendant", () => {
	const items = new Array<unknown>(600);
	items[0] = {
		drop: true,
		get keep() {
			items[1] = "first";
			return 1;
		},
	};
	items[300] = {
		drop: true,
		get keep() {
			items[301] = "late";
			Reflect.deleteProperty(items, 302);
			items[303] = "updated";
			return items[1];
		},
	};
	items[302] = "deleted";
	items[303] = "original";
	const source = {
		items,
		get last() {
			return items[303];
		},
	};

	const expected = new Array<unknown>(600);
	expected[0] = { keep: 1 };
	expected[1] = "first";
	expected[300] = { keep: "first" };
	expected[303] = "updated";
	expect(omit(source, ["items[300].drop", "items[0].drop"])).toStrictEqual({
		items: expected,
		last: "updated",
	});
});
