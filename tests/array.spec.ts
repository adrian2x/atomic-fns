import { expect, expectTypeOf, it } from "vitest";
import {
	chunk,
	differenceBy,
	differenceWith,
	intersectionBy,
	uniqWith,
	xorBy,
} from "../src/array/index.ts";
import { sparse } from "./sparse.ts";

const identity = (value: unknown) => value;
const hole = Object.freeze(sparse(1, {}));
const first = { name: "keep" };
const sameName = { name: "keep" };
const also = { name: "also" };
const keeper = { name: "keeper" };
const matchesPrefix = (candidate: typeof first, other: typeof first) =>
	candidate.name.startsWith(other.name) && "match";
const mixed = Object.freeze([
	undefined,
	null,
	false,
	"",
	"😀",
	"0",
	Infinity,
	1n,
	Symbol("tag"),
	first,
	{ __proto__: null, name: "untitled" },
	["entry"],
	Uint8Array.of(1),
	new ArrayBuffer(1),
	new Map([["id", 1]]),
	new Set(["tag"]),
	new Date("2026-01-01"),
	new URL("https://example.com"),
	/keep/,
	identity,
	Promise.resolve("entry"),
]);
const repeated = Object.freeze([...mixed, ...mixed, NaN, NaN, -0, 0]);

it("chunk splits into separate batches and preserves holes and species", () => {
	const tuple = Object.freeze([1, "two", false] as const);
	const batches = chunk(tuple, 2);
	expectTypeOf(batches).toEqualTypeOf<(1 | "two" | false)[][]>();
	expectTypeOf<Uint16Array>().not.toExtend<Parameters<typeof chunk>[0]>();
	expect(batches).toStrictEqual([[1, "two"], [false]]);

	for (const [input, size, expected] of [
		[[], 1, []],
		[[1, 2], 1, [[1], [2]]],
		[
			sparse(3, { 1: undefined, 2: null }),
			2,
			[sparse(2, { 1: undefined }), [null]],
		],
		["a😀", 2, ["a\ud83d", "\ude00"]],
		[Uint16Array.of(500, 2, 3), 2, [Uint16Array.of(500, 2), Uint16Array.of(3)]],
	] as const) {
		expect(chunk(input as readonly unknown[], size)).toStrictEqual(expected);
	}

	class Batch extends Array<number> {}
	class Input extends Array<number> {}
	Object.defineProperty(Input, Symbol.species, { value: Batch });
	expect(chunk(new Input(1, 2, 3), 2)).toStrictEqual([
		Batch.of(1, 2),
		Batch.of(3),
	]);
	const input = Object.freeze([1, 1]);
	const [whole] = chunk(input, 2 ** 53);
	expect(whole).toStrictEqual(input);
	expect(whole).not.toBe(input);
	const [left, right] = chunk(input, 1);
	expect(left).not.toBe(right);

	for (const size of ["2", null, undefined, true, 2n, Symbol("size"), {}]) {
		expect(() => chunk([1], size as never)).toThrow(TypeError);
	}
	for (const size of [0, -0, -1, 1.5, NaN, Infinity, -Infinity]) {
		expect(() => chunk([1], size)).toThrow(RangeError);
	}
	expect(() => chunk(sparse(2 ** 32 - 1, { 0: "x" }), 1)).toThrow(RangeError);
});

it("uniqWith compares the candidate first and keeps the first matching value", () => {
	const result = uniqWith(
		[first, sameName, keeper, also].values(),
		matchesPrefix,
	);
	expectTypeOf(result).toEqualTypeOf<(typeof first)[]>();
	expect(result).toStrictEqual([first, also]);
	expect(result[0]).toBe(first);
	for (const [input, expected] of [
		[hole, [undefined]],
		[repeated, [...mixed, NaN, -0, 0]],
		["😀a😀", ["😀", "a"]],
		[new Set(), []],
	] as const) {
		expect(uniqWith(input, Object.is)).toStrictEqual(expected);
	}
});

it("differenceBy subtracts every exclusion and keeps the first value per key", () => {
	const input = Object.freeze([2.1, 4.1, 1.2, 4.9, 3.2, 1.8]);
	const result = differenceBy(
		input,
		Uint8Array.of(2),
		[3.5].values(),
		Math.floor,
	);
	expectTypeOf(result).toEqualTypeOf<number[]>();
	expect(result).toStrictEqual([4.1, 1.2]);
	for (const [source, other, expected] of [
		[hole, [], [undefined]],
		[repeated, [NaN, 0], mixed],
		[[], [], []],
	] as const) {
		expect(differenceBy(source, other, identity)).toStrictEqual(expected);
	}
	const byReference = differenceBy([first, first], [sameName], identity);
	expect(byReference).toHaveLength(1);
	expect(byReference[0]).toBe(first);
	const byName = differenceBy(
		new Set([first, sameName]),
		(value) => value.name,
	);
	expect(byName).toStrictEqual([first]);
	expect(byName[0]).toBe(first);
});

it("differenceWith compares the candidate first against every exclusion and kept value", () => {
	const input = Object.freeze([
		{ name: "drop-me" },
		first,
		sameName,
		keeper,
		{ name: "skip-me" },
		also,
	]);
	const result = differenceWith(
		input,
		new Set([{ name: "drop" }]),
		[{ name: "skip" }].values(),
		matchesPrefix,
	);
	expectTypeOf(result).toEqualTypeOf<(typeof first)[]>();
	expect(result).toStrictEqual([first, also]);
	expect(result[0]).toBe(first);
	for (const [source, expected] of [
		[hole, [undefined]],
		[repeated, [...mixed, NaN, -0, 0]],
		[[], []],
	] as const) {
		expect(differenceWith(source, Object.is)).toStrictEqual(expected);
	}
});

it("intersectionBy requires every input to match and preserves first-input order", () => {
	const a = { id: 3 };
	const b = { id: 2 };
	const input = Object.freeze([a, { id: 1 }, b, { id: 3 }, { id: 4 }]);
	const result = intersectionBy(
		input,
		new Set([{ id: 2 }, { id: 1 }, { id: 3 }]),
		[{ id: 2 }, { id: 4 }, { id: 3 }].values(),
		(value) => value.id,
	);
	expectTypeOf(result).toEqualTypeOf<{ id: number }[]>();
	expect(result).toStrictEqual([a, b]);
	expect(result[0]).toBe(a);
	expect(result[1]).toBe(b);
	expect(intersectionBy(identity)).toStrictEqual([]);
	expect(intersectionBy(Uint16Array.of(3, 3, 1), identity)).toStrictEqual([
		3, 1,
	]);
	for (const [source, other, expected] of [
		[hole, [undefined], [undefined]],
		[repeated, [0, NaN, ...mixed], [...mixed, NaN, -0]],
		[[1], [], []],
	] as const) {
		expect(intersectionBy(source, other, identity)).toStrictEqual(expected);
	}
	expect(intersectionBy([first], [sameName], identity)).toStrictEqual([]);
	const byReference = intersectionBy([first, sameName], [first], identity);
	expect(byReference).toHaveLength(1);
	expect(byReference[0]).toBe(first);
});

it("xorBy projects in input order and keeps keys occurring in exactly one input", () => {
	const visited: number[] = [];
	const input = Object.freeze([2.1, 1.2, 1.7, 3.1]);
	const result = xorBy(
		input,
		new Set([3.8, 4.2, 2.3]),
		[2.9, 5.2].values(),
		(value) => {
			visited.push(value);
			return Math.floor(value);
		},
	);
	expectTypeOf(result).toEqualTypeOf<number[]>();
	expect(result).toStrictEqual([1.2, 4.2, 5.2]);
	expect(visited).toStrictEqual([2.1, 1.2, 1.7, 3.1, 3.8, 4.2, 2.3, 2.9, 5.2]);
	expect(xorBy(identity)).toStrictEqual([]);
	const byName = xorBy([first, sameName], (value) => value.name);
	expect(byName).toStrictEqual([first]);
	expect(byName[0]).toBe(first);
	for (const [source, other, expected] of [
		[hole, [], [undefined]],
		[repeated, [NaN, 0], mixed],
	] as const) {
		expect(xorBy(source, other, identity)).toStrictEqual(expected);
	}
	const byReference = xorBy([first], [sameName], identity);
	expect(byReference).toHaveLength(2);
	expect(byReference[0]).toBe(first);
	expect(byReference[1]).toBe(sameName);
});

it.each([
	["uniqWith", uniqWith, [[]], [{}]],
	["differenceBy", differenceBy, [[], []], [[], {}]],
	["differenceWith", differenceWith, [[], []], [[], {}]],
	["intersectionBy", intersectionBy, [[]], [[1], {}]],
	["xorBy", xorBy, [[]], [[1], null]],
] as const)(
	"%s throws TypeError for an invalid callback or input",
	(_name, fn, valid, invalid) => {
		const call = fn as (...args: unknown[]) => unknown;
		expect(() => call(...valid, "name")).toThrow(TypeError);
		expect(() => call(...invalid, identity)).toThrow(TypeError);
	},
);
