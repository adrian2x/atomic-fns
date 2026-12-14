import { runInNewContext } from "node:vm";
import { expect, expectTypeOf, it } from "vitest";
import { isPlainObject } from "../src/object/index.ts";

class Point {}

function argumentsOf(..._args: unknown[]) {
	// biome-ignore lint/complexity/noArguments: the arguments object is the input
	return arguments;
}

const cases: [string, unknown, boolean][] = [
	["an object literal", { a: 1 }, true],
	["an iterable record", { [Symbol.iterator]: () => [1].values() }, true],
	["a null-prototype object", Object.create(null), true],
	["a foreign object literal", runInNewContext("({ a: 1 })"), true],
	[
		"a foreign null-prototype object",
		runInNewContext("Object.create(null)"),
		true,
	],
	["a local class instance", new Point(), false],
	[
		"a foreign class instance",
		runInNewContext("new (class Point {})()"),
		false,
	],
	["a custom prototype", Object.create({ constructor: Object }), false],
	["a null-rooted prototype", Object.create(Object.create(null)), false],
	["an own tag", { [Symbol.toStringTag]: "Thing" }, false],
	["an own Object tag", { [Symbol.toStringTag]: "Object" }, false],
	["an empty array", [], false],
	["a dense array", [1], false],
	["a sparse array", Array(2), false],
	["a typed array", new Uint8Array(1), false],
	["an ArrayBuffer", new ArrayBuffer(1), false],
	["a Map", new Map(), false],
	["a Set", new Set(), false],
	["a Date", new Date(0), false],
	["a RegExp", /a/, false],
	["a Promise", Promise.resolve(), false],
	["an iterator", [][Symbol.iterator](), false],
	["a function", () => {}, false],
	["arguments", argumentsOf(1), false],
	["Math", Math, false],
	["JSON", JSON, false],
	["Reflect", Reflect, false],
	["null", null, false],
	["undefined", undefined, false],
	["a boolean", false, false],
	["a number", 1, false],
	["NaN", NaN, false],
	["negative zero", -0, false],
	["Infinity", Infinity, false],
	["an empty string", "", false],
	["an astral string", "😀", false],
	["a bigint", 1n, false],
	["a symbol", Symbol(), false],
];

it("recognizes plain objects across realms", () => {
	for (const [name, value, plain] of cases)
		expect(isPlainObject(value), name).toBe(plain);
});

it("narrows unknown values to records", () => {
	expectTypeOf(isPlainObject).toEqualTypeOf<
		(value: unknown) => value is Record<PropertyKey, unknown>
	>();
});
