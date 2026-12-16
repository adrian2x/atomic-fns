import { describe, expect, it } from "vitest";
import { isMatch, matches } from "../src/object/index.ts";

describe("isMatch", () => {
	it("matches nested plain objects with at least the source keys", () => {
		expect(isMatch({ a: { b: 1 } }, { a: { b: 1 } })).toBe(true);
		expect(isMatch({ a: { b: 1, c: 2 } }, { a: { b: 1 } })).toBe(true);
		expect(isMatch({ a: { b: 2 } }, { a: { b: 1 } })).toBe(false);
		expect(isMatch({ a: 1 }, { a: { b: 1 } })).toBe(false);
	});

	it("matches arrays as subsets, each element serving once", () => {
		expect(isMatch({ tags: ["a", "b", "c"] }, { tags: ["c", "a"] })).toBe(true);
		expect(isMatch({ a: [1, { b: 2, c: 3 }] }, { a: [{ b: 2 }] })).toBe(true);
		expect(isMatch([1, 2], [1, 1])).toBe(false);
		expect(isMatch([1, 1], [1, 1])).toBe(true);
		expect(isMatch({ a: { 0: 1 } }, { a: [1] })).toBe(false);
		expect(isMatch({ a: [] }, { a: {} })).toBe(true);
	});

	it("matches arrays in any order when element shapes overlap", () => {
		const wide = { x: 1, y: 2 };
		const narrow = { x: 1 };
		expect(isMatch({ a: [wide, narrow] }, { a: [narrow, wide] })).toBe(true);
		expect(isMatch({ a: [narrow, wide] }, { a: [wide, narrow] })).toBe(true);
		expect(isMatch({ a: [wide, narrow] }, { a: [wide, wide] })).toBe(false);
		expect(isMatch(["a", "b"], ["b", "a"])).toBe(true);
	});

	it("allows two independent matches for empty object patterns", () => {
		expect(isMatch([{}, {}], [{}, {}])).toBe(true);
		expect(isMatch([{}], [{}, {}])).toBe(false);
	});

	it("treats a hole as no element on either side", () => {
		// biome-ignore lint/suspicious/noSparseArray: the hole is what is under test
		expect(isMatch({ a: [, 1] }, { a: [undefined, 1] })).toBe(false);
		expect(isMatch({ a: [undefined, 1] }, { a: [undefined, 1] })).toBe(true);
		// biome-ignore lint/suspicious/noSparseArray: the hole is what is under test
		expect(isMatch({ a: [1] }, { a: [, 1] })).toBe(true);
		expect(isMatch({ a: new Array(1) }, { a: [1] })).toBe(false);
		expect(isMatch({ a: [1] }, { a: new Array(1) })).toBe(true);
	});

	it("needs an undefined source value to be a present key", () => {
		expect(isMatch({}, { a: undefined })).toBe(false);
		expect(isMatch({ a: 1 }, { a: undefined })).toBe(false);
		expect(isMatch({ a: undefined }, { a: undefined })).toBe(true);
	});

	it("needs a nested object where the source has one, even an empty one", () => {
		expect(isMatch({}, { a: {} })).toBe(false);
		expect(isMatch({ a: null }, { a: {} })).toBe(false);
		expect(isMatch({ a: [null] }, { a: [{}] })).toBe(false);
		expect(isMatch({ a: { b: 1 } }, { a: {} })).toBe(true);
	});

	it("matches enumerable symbol keys of the source", () => {
		const role = Symbol("role");
		expect(isMatch({ [role]: "admin" }, { [role]: "admin" })).toBe(true);
		expect(isMatch({}, { [role]: "admin" })).toBe(false);
		expect(isMatch({ [role]: "user" }, { [role]: "admin" })).toBe(false);
	});

	it("compares other source values with isEqual", () => {
		expect(isMatch({ when: new Date(0) }, { when: new Date(0) })).toBe(true);
		expect(isMatch({ when: new Date(0) }, { when: new Date(1) })).toBe(false);
		expect(isMatch({ m: new Map([[1, 2]]) }, { m: new Map([[1, 2]]) })).toBe(
			true,
		);
		expect(isMatch({ n: NaN }, { n: NaN })).toBe(true);
		expect(isMatch(5, 5)).toBe(true);
	});

	it("reads inherited keys of the target", () => {
		expect(isMatch(Object.create({ a: 1 }), { a: 1 })).toBe(true);
	});

	it("boxes a primitive at the top only", () => {
		expect(isMatch("abc", { length: 3 })).toBe(true);
		expect(isMatch({ s: "abc" }, { s: { length: 3 } })).toBe(false);
		expect(isMatch(null, {})).toBe(true);
		expect(isMatch(null, { a: 1 })).toBe(false);
	});

	it("assumes a cycle matches and still checks the rest of it", () => {
		const shape: Record<string, unknown> = {};
		shape.self = shape;
		shape.a = 1;
		const value: Record<string, unknown> = {};
		value.self = value;
		value.a = 1;
		expect(isMatch(value, shape)).toBe(true);
		const predicate = matches(shape);
		expect(predicate(value)).toBe(true);
		value.a = 2;
		expect(predicate(value)).toBe(false);
		expect(isMatch(value, shape)).toBe(false);
	});

	it("matches shared branches with and without a cycle", () => {
		const shape: Record<string, unknown> = { x: 1 };
		const value: Record<string, unknown> = { x: 1, y: 2 };
		const pattern = { a: shape, b: shape };
		const row = { a: value, b: value };
		expect(isMatch(row, pattern)).toBe(true);
		shape.back = pattern;
		value.back = row;
		expect(isMatch(row, pattern)).toBe(true);
	});

	it("does not keep a match that rested on a cycle which then failed", () => {
		const shape: Record<string, unknown> = { next: undefined, x: 1 };
		shape.next = { back: shape };
		const shared: Record<string, unknown> = {};
		const first = { next: shared, x: 2 };
		shared.back = first;
		const second = { next: shared, x: 1 };
		expect(isMatch({ list: [first, second] }, { list: [shape] })).toBe(false);
	});

	it("does not keep a match that rested on a cycle further up which then failed", () => {
		type Node = Record<string, unknown>;
		const tail: Node = {};
		const middle: Node = { t: tail };
		const upper: Node = { y: middle };
		tail.back = upper;
		const root: Node = { x: upper, z: { t: tail }, k: 1 };
		upper.up = root;
		const tailValue: Node = {};
		const upperValue: Node = { y: { t: tailValue } };
		tailValue.back = upperValue;
		const sharedZ = { t: tailValue };
		const first: Node = { x: upperValue, z: sharedZ, k: 2 };
		upperValue.up = first;
		const otherUpper: Node = {};
		otherUpper.y = { t: { back: otherUpper } };
		const second: Node = { x: otherUpper, z: sharedZ, k: 1 };
		otherUpper.up = second;
		expect(isMatch({ list: [first, second] }, { list: [root] })).toBe(false);
	});
});

describe("matches", () => {
	const users = [
		{ name: "a", address: { city: "x" } },
		{ name: "b", address: { city: "y" } },
	];

	it("keeps the values that match when passed to filter", () => {
		expect(users.filter(matches({ address: { city: "y" } }))).toEqual([
			users[1],
		]);
	});
});

it("matches nested object patterns against arrays and functions", () => {
	const callable = Object.assign(() => 0, { enabled: true });
	expect(isMatch({ x: [1] }, { x: { 0: 1 } })).toBe(true);
	expect(isMatch({ x: callable }, { x: { enabled: true } })).toBe(true);
	expect(isMatch({ x: [callable] }, { x: [{ enabled: true }] })).toBe(true);
	expect(isMatch({ x: callable }, { x: [] })).toBe(false);
	expect(isMatch({ x: [1] }, { x: { 1: undefined } })).toBe(false);
});
