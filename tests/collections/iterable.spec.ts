import { expect, it } from "vitest";
import {
	Deque,
	FrozenSet,
	Heap,
	SortedMap,
	SortedSet,
	SplayTree,
	Trie,
	values,
} from "../../src/collections/index.ts";

it("accepts single-use iterators and keeps collection order", () => {
	expect([...new Deque([2, 1].values())]).toEqual([2, 1]);
	expect([...new Trie(["word", "world"].values())]).toEqual(["word", "world"]);
	expect([
		...new SplayTree(
			new Map([
				[2, "b"],
				[1, "a"],
			]).entries(),
		),
	]).toEqual([
		[1, "a"],
		[2, "b"],
	]);
	expect(values(new Set([2, 1]).values())).toEqual([2, 1]);
});

it("uses the supplied iterator even when the input is an array", () => {
	class Custom extends Array<number> {
		override *[Symbol.iterator](): ArrayIterator<number> {
			yield 3;
			yield 1;
		}
	}
	const items = Custom.from([9]);
	expect([...new Deque(items)]).toEqual([3, 1]);
	expect([...new FrozenSet(items)]).toEqual([3, 1]);
	expect([...new SortedSet(items)]).toEqual([1, 3]);
	const heap = new Heap(items);
	expect([heap.pop(), heap.pop()]).toEqual([1, 3]);
	class Pairs extends Array<[number, string]> {
		override *[Symbol.iterator](): ArrayIterator<[number, string]> {
			yield [3, "c"];
			yield [1, "a"];
		}
	}
	expect([...new SortedMap(new Pairs())]).toEqual([
		[1, "a"],
		[3, "c"],
	]);
});

it("reads sparse arrays as undefined values and rejects holes where items are required", () => {
	const sparse = new Array<number | undefined>(3);
	sparse[2] = 1;
	expect([...new Deque(sparse)]).toStrictEqual([undefined, undefined, 1]);
	expect([...new FrozenSet(sparse)]).toStrictEqual([undefined, 1]);
	expect(() => new Trie(new Array<string>(1))).toThrow(TypeError);
	expect(() => new SplayTree(new Array<[number, number]>(1))).toThrow(
		TypeError,
	);
	expect(() => new SortedMap(new Array<[number, number]>(1))).toThrow(
		TypeError,
	);
});
