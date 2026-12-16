import { describe, expect, it } from "vitest";
import { SplayTree } from "../../src/collections/index.ts";
import { undefinedLast } from "../undefinedLast.ts";

describe("SplayTree", () => {
	it("builds from entries as Map does, iterates in key order and bounds lookups", () => {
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
		expect(() => new SplayTree([], 0 as never)).toThrow(TypeError);
	});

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

	it("treats 0 and -0 as one key under the default order", () => {
		const tree = new SplayTree<number, string>();
		tree.set(0, "a");
		expect(tree.get(-0)).toBe("a");
		expect(tree.delete(-0)).toBe(true);
		expect(tree.size).toBe(0);
	});

	it("validates default-order probes and keys and asks for a comparator otherwise", () => {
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
		const objects = new SplayTree<object, number>();
		expect(() => objects.set({}, 1)).toThrow(/pass a comparator/);
		expect(() => new SplayTree().set(Number.NaN, 1)).toThrow(RangeError);
		expect(() => new SplayTree().set(null, 1)).toThrow(TypeError);
		const numbers = new SplayTree<number | null | undefined, number>([[1, 1]]);
		expect(() => numbers.set(null, 2)).toThrow(TypeError);
		expect(() => numbers.set(undefined, 2)).toThrow(TypeError);
		expect(() => numbers.set(Number.NaN, 2)).toThrow(RangeError);
		expect([...numbers]).toEqual([[1, 1]]);
		expect(objects.size).toBe(0);
		expect(Object.prototype.toString.call(objects)).toBe("[object SplayTree]");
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

	it("has a key whose value is undefined", () => {
		const tree = new SplayTree<number, undefined>();
		tree.set(1, undefined);
		tree.set(2, undefined);
		expect(tree.has(1)).toBe(true);
		expect(tree.has(2)).toBe(true);
		expect(tree.has(3)).toBe(false);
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

	it("a comparator that returns a non-finite number throws TypeError and stores nothing", () => {
		interface Rec {
			s?: number;
		}
		for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
			const entries: [Rec, number][] = [
				[{ s: 1 }, 1],
				[{ s: 2 }, 2],
				[{ s: 3 }, 3],
			];
			const byS = (a: Rec, b: Rec): number =>
				a.s === undefined || b.s === undefined ? bad : a.s - b.s;
			const tree = new SplayTree<Rec, number>(entries, byS);
			expect(() => tree.set({}, 0)).toThrow(TypeError);
			expect(tree.size).toBe(3);
			expect([...tree.entries()]).toEqual(entries);
			expect(() => new SplayTree<Rec, number>(null, byS).set({}, 0)).toThrow(
				TypeError,
			);
			tree.set({ s: 2 }, 99);
			expect([...tree.values()]).toEqual([1, 99, 3]);
			expect(tree.size).toBe(3);
			const keys = [...tree.keys()];
			expect(keys[0]).toBe(entries[0][0]);
			expect(keys[1]).toBe(entries[1][0]);
			expect(keys[2]).toBe(entries[2][0]);
		}
	});

	it("iterators survive inserts and deletes between yields", () => {
		const tree = new SplayTree<number, number>();
		for (const k of [10, 20, 30, 40]) tree.set(k, k);
		const seen: number[] = [];
		const iterator = tree.keys();
		for (let step = 0; step < 6; step++) {
			const next = iterator.next();
			if (next.done) break;
			const k = next.value;
			seen.push(k);
			if (k === 20) {
				tree.delete(20);
				tree.set(25, 25);
				tree.set(5, 5);
			}
		}
		expect(seen).toEqual([10, 20, 25, 30, 40]);
		expect(iterator.next().done).toBe(true);
	});

	it("an iterator started on an empty tree sees later keys and reads during iteration", () => {
		const tree = new SplayTree<number, number>();
		const keys = tree.keys();
		tree.set(1, 1);
		const first = keys.next();
		expect(first).toEqual({ done: false, value: 1 });
		expect(keys.next().done).toBe(true);

		const withUndefined = new SplayTree<number | undefined, number>(
			undefined,
			undefinedLast,
		);
		for (const k of [1, 2, undefined]) withUndefined.set(k, 0);
		const seen: (number | undefined)[] = [];
		const iterator = withUndefined.keys();
		for (let step = 0; step < 4; step++) {
			const next = iterator.next();
			if (next.done) break;
			const k = next.value;
			seen.push(k);
			withUndefined.splay(2);
		}
		expect(seen).toEqual([1, 2, undefined]);
		expect(iterator.next().done).toBe(true);
	});

	it("iteration visits each key once when the loop deletes it or clears the tree", () => {
		const tree = new SplayTree<number, number>();
		for (const key of [3, 1, 2, 5, 4]) tree.set(key, key);
		const seen: number[] = [];
		const iterator = tree.keys();
		for (let step = 0; step < 6; step++) {
			const next = iterator.next();
			if (next.done) break;
			const key = next.value;
			seen.push(key);
			tree.delete(key);
		}
		expect(seen).toEqual([1, 2, 3, 4, 5]);
		expect(iterator.next().done).toBe(true);
		expect(tree.size).toBe(0);

		const cleared = new SplayTree<number, number>([
			[1, 1],
			[2, 2],
			[3, 3],
		]);
		const visited: number[] = [];
		const clearedIterator = cleared.keys();
		for (let step = 0; step < 2; step++) {
			const next = clearedIterator.next();
			if (next.done) break;
			const key = next.value;
			visited.push(key);
			cleared.clear();
		}
		expect(visited).toEqual([1]);
		expect(clearedIterator.next().done).toBe(true);
	});
});
