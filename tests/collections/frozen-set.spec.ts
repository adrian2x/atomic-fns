import { runInNewContext } from "node:vm";
import { describe, expect, expectTypeOf, it } from "vitest";
import { entries, FrozenSet, hash, isEqual } from "../../src/index.ts";
import { sparse } from "../sparse.ts";

describe("FrozenSet", () => {
	it("constructs from nullish inputs and iterables in first-seen order", () => {
		const cases: [string, Iterable<unknown> | null | undefined, unknown[]][] = [
			["undefined", undefined, []],
			["null", null, []],
			["empty array", [], []],
			["array", [2, 1, 2], [2, 1]],
			["empty string", "", []],
			["string", "a😀a", ["a", "😀"]],
			["typed array", Uint8Array.of(2, 1, 2), [2, 1]],
			["Set", new Set([2, 1]), [2, 1]],
			["Map", new Map([["a", 1]]), [["a", 1]]],
			["iterable iterator", [2, 1, 2].values(), [2, 1]],
		];
		expect(new FrozenSet().size).toBe(0);
		for (const [name, input, expected] of cases) {
			expect([...new FrozenSet(input)], name).toEqual(expected);
		}
	});

	it("reads holes, inherited and non-enumerable indices as the native Set does", () => {
		const source = new Array<number>(4);
		Object.setPrototypeOf(
			source,
			Object.create(Array.prototype, { 1: { value: 2, enumerable: true } }),
		);
		Object.defineProperty(source, 2, { value: 3 });
		source[3] = 4;
		expect([...new FrozenSet(source)]).toEqual([undefined, 2, 3, 4]);
	});

	it("uses an array's own iterator when it is not the built-in one", () => {
		const source = [4];
		Object.defineProperty(source, Symbol.iterator, {
			value: function* (this: number[]) {
				yield this[0];
				yield 9;
			},
		});
		expect([...new FrozenSet(source)]).toEqual([4, 9]);
	});

	it("reads a foreign array with a hole and a non-enumerable index", () => {
		const source = runInNewContext(
			'Object.defineProperty(Array(3), "2", { value: "hidden" })',
		) as string[];
		expect([...new FrozenSet(source)]).toEqual([undefined, "hidden"]);
	});

	it("skips a long gap to the own enumerable indices", () => {
		const source = sparse(300, { 0: 1, 299: 2 });
		expect([...new FrozenSet(source)]).toEqual([1, undefined, 2]);
	});

	it("rejects non-iterables and malformed iterator protocols with TypeError", () => {
		const cases: [string, unknown][] = [
			["number", 1],
			["boolean", false],
			["bigint", 1n],
			["symbol", Symbol()],
			["record", {}],
			["array-like", { 0: 1, length: 2 ** 32 - 1 }],
			["function", () => 1],
			["promise", Promise.resolve(1)],
			["bare iterator", { next: () => ({ done: true }) }],
			["non-callable iterator method", { [Symbol.iterator]: true }],
			["non-object iterator", { [Symbol.iterator]: () => null }],
			["iterator without next", { [Symbol.iterator]: () => ({}) }],
		];
		for (const [name, input] of cases) {
			expect(() => new FrozenSet(input as Iterable<unknown>), name).toThrow(
				TypeError,
			);
		}
	});

	it("throws TypeError for mutations and preserves the entries", () => {
		const set = new FrozenSet([2, 1]);
		for (const mutate of [
			() => set.add(3),
			() => set.delete(2),
			() => set.clear(),
		]) {
			expect(mutate).toThrow(TypeError);
			expect([...set]).toEqual([2, 1]);
		}
	});

	it("still mutates through the Set.prototype methods", () => {
		const set = new FrozenSet([2, 1]);
		Set.prototype.add.call(set, 3);
		Set.prototype.delete.call(set, 2);
		expect([...set]).toEqual([1, 3]);
		Set.prototype.clear.call(set);
		expect(set.size).toBe(0);
	});

	it("keeps object identity and uses SameValueZero for numbers", () => {
		const first = {};
		const second = {};
		const set = new FrozenSet([NaN, -0, first, 0, second, NaN, first]);
		const [nan, zero, a, b] = set;
		expect(set.size).toBe(4);
		expect(set.has(NaN)).toBe(true);
		expect(set.has(-0)).toBe(true);
		expect(set.has({})).toBe(false);
		expect(nan).toBeNaN();
		expect(zero).toBe(0);
		expect(a).toBe(first);
		expect(b).toBe(second);
	});

	it("traverses a Set snapshot in insertion order", () => {
		const source = new Set([2, 1]);
		const set = new FrozenSet(source);
		source.add(3);
		expect(set).toBeInstanceOf(Set);
		expect(Object.prototype.toString.call(set)).toBe("[object FrozenSet]");
		expect([...set]).toEqual([2, 1]);

		const union = set.union(new Set([3]));
		expect(union.constructor).toBe(Set);
		expect([...union.add(4)]).toEqual([2, 1, 3, 4]);
		expect([...set]).toEqual([2, 1]);
	});

	it("uses intrinsic Set contents in traversal, equality and hashing", () => {
		const a = new FrozenSet(["admin"]);
		const b = new FrozenSet(["admin"]);
		expect(entries(a)).toEqual([["admin", "admin"]]);
		expect(isEqual(a, b)).toBe(true);
		expect(hash(a)).toBe(hash(b));
	});

	it("infers the element type and is assignable to Set", () => {
		expectTypeOf(() => new FrozenSet([1, 2])).returns.toEqualTypeOf<
			FrozenSet<number>
		>();
		expectTypeOf<FrozenSet<number>>().toExtend<Set<number>>();
		type Input = ConstructorParameters<typeof FrozenSet<number>>[0];
		expectTypeOf<Input>().toEqualTypeOf<Iterable<number> | null | undefined>();
	});
});
