import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { entries, FrozenSet, hash, isEqual } from "../../src/index.ts";

describe("FrozenSet", () => {
	it("holds the distinct items it was built from and is a Set", () => {
		const fs = new FrozenSet([1, 2, 2, 3]);
		expect(fs.size).toBe(3);
		expect([...fs]).toEqual([1, 2, 3]);
		expect(fs instanceof Set).toBe(true);
	});

	it("toStringTag is FrozenSet", () => {
		const fs = new FrozenSet([1]);
		expect(Object.prototype.toString.call(fs)).toBe("[object FrozenSet]");
	});

	it("nullish iterable yields empty", () => {
		expect(new FrozenSet().size).toBe(0);
		expect(new FrozenSet(null).size).toBe(0);
	});

	it("rejects a non-iterable with TypeError", () => {
		expect(() => new FrozenSet(1 as never)).toThrow(TypeError);
		expect(() => new FrozenSet({ length: 1 } as never)).toThrow(TypeError);
	});

	it("mutators throw TypeError", () => {
		const fs = new FrozenSet([1, 2, 3]);
		expect(() => fs.add(4)).toThrow(new TypeError("FrozenSet is immutable"));
		expect(() => fs.delete(1)).toThrow(TypeError);
		expect(() => {
			fs.clear();
		}).toThrow(TypeError);
		expect([...fs]).toEqual([1, 2, 3]);
	});

	it("union returns a plain mutable Set", () => {
		const fs = new FrozenSet([1, 2, 3]);
		const u = fs.union(new Set([4]));
		expect(u).toBeInstanceOf(Set);
		expect(u).not.toBeInstanceOf(FrozenSet);
		expect(u.size).toBe(4);
		expect([...u].sort()).toEqual([1, 2, 3, 4]);
	});

	it("uses intrinsic Set contents in traversal, equality and hashing", () => {
		const a = new FrozenSet(["admin"]);
		const b = new FrozenSet(["admin"]);
		expect(entries(a)).toEqual([["admin", "admin"]]);
		expect(isEqual(a, b)).toBe(true);
		expect(hash(a)).toBe(hash(b));
	});

	it("accepts any iterable", () => {
		const items = new Set(["a", "b"]);
		expect([...new FrozenSet(items)]).toEqual(["a", "b"]);
	});

	it("membership is SameValueZero", () => {
		const fs = new FrozenSet([NaN, -0, NaN, 0]);
		expect(fs.has(NaN)).toBe(true);
		expect(fs.has(0)).toBe(true);
		expect(fs.size).toBe(2);
	});
});

it("preserves the published iterator behavior for foreign arrays", () => {
	const source = runInNewContext(
		'Object.defineProperty(Array(3), "2", { value: "hidden" })',
	) as string[];
	expect([...new FrozenSet(source)]).toEqual([undefined, "hidden"]);
});
