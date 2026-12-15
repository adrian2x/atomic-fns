import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import {
	Deque,
	Heap,
	SortedMap,
	SortedSet,
	SplayTree,
	Trie,
} from "../../src/collections/index.ts";

it.each(
	[
		new Heap(),
		new Deque(),
		new SortedMap(),
		new SortedSet(),
		new SplayTree(),
	].map((collection) => ({
		name: collection.constructor.name,
		collection,
	})),
)(
	"$name rejects a non-callable forEach callback when empty",
	({ collection }) => {
		expect(() => collection.forEach(null as never)).toThrow(TypeError);
	},
);

type Entry = [number, number];

it("rejects default iteration and honors custom iteration on a huge foreign array", () => {
	const source = runInNewContext("Array(2 ** 25)") as Entry[];
	expect(() => new SortedMap(source)).toThrow(RangeError);

	source[1] = [3, 5];
	Object.defineProperty(source, Symbol.iterator, {
		value: function* (this: Entry[]) {
			yield this[1];
		},
	});
	expect([...new SortedMap(source)]).toStrictEqual([[3, 5]]);
});

it("rejects a missing first entry in a huge sparse array", () => {
	expect(() => new Trie(Array<string>(2 ** 25))).toThrow(TypeError);
	expect(() => new SplayTree(Array<Entry>(2 ** 25))).toThrow(TypeError);
});
