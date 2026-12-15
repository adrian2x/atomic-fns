import { runInNewContext } from "node:vm";
import { expect, expectTypeOf, it } from "vitest";
import { isArrayLike, isError, isNil, isPlainObject } from "../src/is/index.ts";
import { sparse } from "./sparse.ts";

class Point {
	readonly x = 1;
}

class RequestError extends Error {}

class Empty extends null {}

class Page {
	get length() {
		return 2;
	}
}

function argumentsOf(..._values: unknown[]) {
	// biome-ignore lint/complexity/noArguments: the arguments object is the value under test
	return arguments;
}

const foreign = runInNewContext(`({
	record: { x: 1 },
	dictionary: Object.create(null),
	point: new (class Point {})(),
	error: new RangeError("out of range"),
})`);

const guards = [isArrayLike, isError, isNil, isPlainObject];
type Row = [name: string, value: unknown, ...matches: typeof guards];

const cases: Row[] = [
	["undefined", undefined, isNil],
	["null", null, isNil],
	["false", false],
	["true", true],
	["zero", 0],
	["negative zero", -0],
	["NaN", NaN],
	["Infinity", Infinity],
	["number", 1],
	["bigint", 1n],
	["symbol", Symbol("x")],
	["empty string", "", isArrayLike],
	["string", "abc", isArrayLike],
	["astral string", "💡", isArrayLike],
	["boxed string", Object("abc"), isArrayLike],
	["literal", { a: 1 }, isPlainObject],
	["dictionary", Object.create(null), isPlainObject],
	["foreign literal", foreign.record, isPlainObject],
	["foreign dictionary", foreign.dictionary, isPlainObject],
	["foreign instance", foreign.point],
	["instance", new Point()],
	["instance with a null-rooted prototype", Object.create(Empty.prototype)],
	["instance with nonenumerable length", new Page(), isArrayLike],
	["inherited defaults", Object.create({ enabled: true })],
	["null-rooted prototype", Object.create(Object.create(null) as object)],
	["custom tag", { [Symbol.toStringTag]: "Thing" }],
	["object tag", { [Symbol.toStringTag]: "Object" }],
	["tagged dictionary", { __proto__: null, [Symbol.toStringTag]: "Object" }],
	["Math", Math],
	["JSON", JSON],
	["Reflect", Reflect],
	["arguments", argumentsOf(1, 2), isArrayLike],
	["indexed record", { length: 1, 0: "a" }, isPlainObject, isArrayLike],
	["index without length", { 0: "a" }, isPlainObject],
	["unindexed record", { length: 2 }, isPlainObject, isArrayLike],
	["empty record length", { length: 0 }, isPlainObject, isArrayLike],
	["inherited length", Object.create({ length: 1 }), isArrayLike],
	[
		"maximum length",
		{ length: Number.MAX_SAFE_INTEGER },
		isPlainObject,
		isArrayLike,
	],
	...[-1, 1.5, NaN, Infinity, 2 ** 53, "1", 1n].map(
		(length): Row => [
			`${typeof length} length ${length}`,
			{ length },
			isPlainObject,
		],
	),
	["empty array", [], isArrayLike],
	["dense array", [1, 2], isArrayLike],
	["sparse array", sparse(2, { 1: 1 }), isArrayLike],
	["typed array", new Uint8Array(2), isArrayLike],
	["ArrayBuffer", new ArrayBuffer(1)],
	["SharedArrayBuffer", new SharedArrayBuffer(1)],
	["DataView", new DataView(new ArrayBuffer(1))],
	["Map", new Map()],
	["Set", new Set()],
	["Date", new Date(0)],
	["RegExp", /x/],
	["function", () => {}],
	["iterable record", { [Symbol.iterator]: () => [1].values() }, isPlainObject],
	["iterator", [1].values()],
	["Promise", Promise.resolve(1)],
	["Error", new Error("failed"), isError],
	["TypeError", new TypeError("x"), isError],
	["AggregateError", new AggregateError([new Error("x")]), isError],
	["DOMException", new DOMException("Aborted", "AbortError"), isError],
	["application error", new RequestError("failed"), isError],
	["foreign error", foreign.error, isError],
	["error record", { name: "Error", message: "x" }, isPlainObject],
];

it("classifies values with the public type guards", () => {
	for (const [name, value, ...matches] of cases) {
		for (const guard of guards) {
			const result = guard(value);
			expect(result, `${guard.name}: ${name}`).toBe(matches.includes(guard));
			if (guard === isError) expect(result, name).toBe(Error.isError(value));
		}
	}
});

it("preserves the guard signatures", () => {
	expectTypeOf(isArrayLike).toEqualTypeOf<
		(value: unknown) => value is ArrayLike<unknown>
	>();
	expectTypeOf(isError).toEqualTypeOf<(value: unknown) => value is Error>();
	expectTypeOf(isNil).toEqualTypeOf<
		(value: unknown) => value is null | undefined
	>();
	expectTypeOf(isPlainObject).toEqualTypeOf<
		(value: unknown) => value is Record<PropertyKey, unknown>
	>();
});
