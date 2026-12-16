import { describe, expect, it } from "vitest";
import { SplayTree } from "../../src/collections/index.ts";
import { undefinedLast } from "../undefinedLast.ts";

describe("SplayTree", () => {
	it("rejects reentrant writes from the comparator without losing entries", () => {
		let reenter = false;
		const tree: SplayTree<number, number> = new SplayTree<number, number>(
			[
				[1, 1],
				[2, 2],
			],
			(a, b) => {
				if (reenter) tree.clear();
				return a - b;
			},
		);
		reenter = true;
		expect(() => tree.splay(1)).toThrow(TypeError);
		reenter = false;
		expect([...tree]).toEqual([
			[1, 1],
			[2, 2],
		]);
	});

	it("passes signed zeros to a custom comparator and keeps both keys", () => {
		const tree = new SplayTree(
			[
				[-0, "negative"],
				[0, "positive"],
			],
			(a, b) =>
				a === 0 && b === 0
					? Number(Object.is(b, -0)) - Number(Object.is(a, -0))
					: a - b,
		);
		expect(tree.get(-0)).toBe("negative");
		expect(tree.get(0)).toBe("positive");
		expect(tree.lower(0)).toEqual([-0, "negative"]);
		expect(tree.higher(-0)).toEqual([0, "positive"]);
		expect(tree.delete(-0)).toBe(true);
		expect(tree.has(-0)).toBe(false);
		expect([...tree]).toEqual([[0, "positive"]]);
	});

	it("validates default-order probes on an empty tree", () => {
		const tree = new SplayTree<unknown>();
		for (const probe of [
			tree.get,
			tree.has,
			tree.delete,
			tree.lower,
			tree.higher,
			tree.splay,
		]) {
			expect(() => probe.call(tree, NaN)).toThrow(RangeError);
			expect(() => probe.call(tree, null)).toThrow(TypeError);
		}
	});

	it("rejects a non-function comparator", () => {
		expect(() => new SplayTree([], 0 as never)).toThrow(TypeError);
	});

	it("an empty tree has size 0, iterates nothing and misses every key", () => {
		const tree = new SplayTree<number, number>();
		expect(tree.size).toBe(0);
		expect([...tree.values()]).toEqual([]);
		expect(tree.firstKey()).toBeUndefined();
		expect(tree.lastKey()).toBeUndefined();
		expect(tree.has(1)).toBe(false);
		expect(tree.get(1)).toBeUndefined();
	});

	it("splays present and absent keys without changing ordered entries", () => {
		const tree = new SplayTree<number, string>();
		expect(tree.set(2, "old")).toBe(tree);
		tree.set(4, "d").set(2, "b").set(1, "a");
		tree.splay(2);
		tree.splay(3);
		expect(tree.size).toBe(3);
		expect(tree.get(2)).toBe("b");
		expect(tree.firstKey()).toBe(1);
		expect(tree.lastKey()).toBe(4);
		expect(tree.lower(1)).toBeUndefined();
		expect(tree.higher(4)).toBeUndefined();
		expect(tree.lower(3)).toEqual([2, "b"]);
		expect(tree.higher(3)).toEqual([4, "d"]);
		expect([...tree.entries()]).toEqual([
			[1, "a"],
			[2, "b"],
			[4, "d"],
		]);
		tree.clear();
		expect(tree.size).toBe(0);
		expect(tree.has(2)).toBe(false);
	});

	it("delete finds a key by the comparator, not by identity", () => {
		interface Id {
			id: number;
		}
		const tree = new SplayTree<Id, string>(undefined, (a, b) => a.id - b.id);
		tree.set({ id: 1 }, "a");
		tree.set({ id: 2 }, "b");
		expect(tree.delete({ id: 1 })).toBe(true);
		expect(tree.size).toBe(1);
		expect(tree.has({ id: 1 })).toBe(false);
		expect(tree.get({ id: 2 })).toBe("b");
		expect(tree.delete({ id: 99 })).toBe(false);
	});

	it("propagates comparator failures without losing keys", () => {
		const tree = new SplayTree(
			[
				[2, "b"],
				[1, "a"],
				[3, "c"],
			],
			(a, b) => {
				if (a === 4 || b === 4) throw new Error("comparison failed");
				return a - b;
			},
		);
		expect(() => tree.splay(4)).toThrow("comparison failed");
		expect(() => tree.delete(4)).toThrow("comparison failed");
		expect([...tree.keys()]).toEqual([1, 2, 3]);
		expect(tree.size).toBe(3);
	});

	it("iterator survives inserts and deletes between yields", () => {
		const tree = new SplayTree<number, number>();
		for (const k of [10, 20, 30, 40]) tree.set(k, k);
		const seen: number[] = [];
		for (const k of tree.keys()) {
			seen.push(k);
			if (k === 20) {
				tree.delete(20);
				tree.set(25, 25);
				tree.set(5, 5);
			}
		}
		expect(seen).toEqual([10, 20, 25, 30, 40]);
	});

	it("iterator started on an empty tree sees later keys", () => {
		const tree = new SplayTree<number, number>();
		const keys = tree.keys();
		tree.set(1, 1);
		expect([...keys]).toEqual([1]);
	});

	it("iteration includes undefined keys even when reading during the loop", () => {
		const tree = new SplayTree<number | undefined, number>(
			undefined,
			undefinedLast,
		);
		for (const k of [1, 2, undefined]) tree.set(k, 0);
		const seen: (number | undefined)[] = [];
		for (const k of tree.keys()) {
			seen.push(k);
			tree.get(2);
		}
		expect(seen).toEqual([1, 2, undefined]);
	});

	it("iteration visits each key once when the loop deletes it", () => {
		const tree = new SplayTree<number, number>();
		for (const key of [3, 1, 2, 5, 4]) {
			tree.set(key, key);
		}
		const seen: number[] = [];
		for (const key of tree.keys()) {
			seen.push(key);
			if (seen.length > 5) break;
			tree.delete(key);
		}
		expect(seen).toEqual([1, 2, 3, 4, 5]);
		expect(tree.size).toBe(0);
	});

	it("clear ends an open iterator", () => {
		const tree = new SplayTree<number, number>([
			[1, 1],
			[2, 2],
			[3, 3],
		]);
		const seen: number[] = [];
		for (const key of tree.keys()) {
			seen.push(key);
			tree.clear();
		}
		expect(seen).toEqual([1]);
	});

	it("delete treats 0 and -0 as one key", () => {
		const tree = new SplayTree<number, string>();
		tree.set(0, "a");
		expect(tree.get(-0)).toBe("a");
		expect(tree.delete(-0)).toBe(true);
		expect(tree.size).toBe(0);
	});

	it("has a key whose value is undefined", () => {
		const tree = new SplayTree<number, undefined>();
		tree.set(1, undefined);
		tree.set(2, undefined);
		expect(tree.has(1)).toBe(true);
		expect(tree.has(2)).toBe(true);
		expect(tree.has(3)).toBe(false);
	});

	it("builds from entries, as Map does, and iterates them in key order", () => {
		const tree = new SplayTree([
			[3, "c"],
			[1, "a"],
			[2, "b"],
		]);
		expect([...tree]).toEqual([
			[1, "a"],
			[2, "b"],
			[3, "c"],
		]);
		expect(tree.lower(2)).toEqual([1, "a"]);
		expect(tree.higher(2)).toEqual([3, "c"]);
		const seen: unknown[] = [];
		const context = {};
		tree.forEach(function (this: unknown, value, key, t) {
			seen.push([key, value, t === tree, this === context]);
		}, context);
		expect(seen).toEqual([
			[1, "a", true, true],
			[2, "b", true, true],
			[3, "c", true, true],
		]);
		expect(new SplayTree(null).size).toBe(0);
		expect(() => new SplayTree([1] as never)).toThrow(TypeError);
	});

	it("asks for a comparator for keys outside the primitive order", () => {
		const tree = new SplayTree<object, number>();
		expect(() => tree.set({}, 1)).toThrow(/pass a comparator/);
		expect(tree.size).toBe(0);
		expect(() => new SplayTree().set(Number.NaN, 1)).toThrow(RangeError);
		expect(() => new SplayTree().set(null, 1)).toThrow(TypeError);
		const numbers = new SplayTree<number | null | undefined, number>([[1, 1]]);
		expect(() => numbers.set(null, 2)).toThrow(TypeError);
		expect(() => numbers.set(undefined, 2)).toThrow(TypeError);
		expect(() => numbers.set(Number.NaN, 2)).toThrow(RangeError);
		expect([...numbers]).toEqual([[1, 1]]);
		expect(Object.prototype.toString.call(tree)).toBe("[object SplayTree]");
	});

	it("a comparator that returns a non-finite number throws TypeError and stores nothing", () => {
		interface Rec {
			s?: number;
		}
		const tree = new SplayTree<Rec, number>(
			[
				[{ s: 1 }, 1],
				[{ s: 2 }, 2],
				[{ s: 3 }, 3],
			],
			(a, b) => (a.s as number) - (b.s as number),
		);
		expect(() => tree.set({}, 0)).toThrowError(
			new TypeError("comparator must return a finite number"),
		);
		expect(tree.size).toBe(3);
		expect(() =>
			new SplayTree<Rec, number>(
				null,
				(a, b) => (a.s as number) - (b.s as number),
			).set({}, 0),
		).toThrow(TypeError);
		tree.set({ s: 2 }, 99);
		expect([...tree.values()]).toEqual([1, 99, 3]);
	});
});
