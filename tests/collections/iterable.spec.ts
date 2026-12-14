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
const byKey = (a: Entry, b: Entry) => a[0] - b[0];

it.each([
	["Heap", (source: Iterable<Entry>) => new Heap(source, byKey)],
	["Deque", (source: Iterable<Entry>) => new Deque(source)],
	["SortedMap", (source: Iterable<Entry>) => new SortedMap(source)],
	["SortedSet", (source: Iterable<Entry>) => new SortedSet(source, byKey)],
] as const)(
	"%s rejects default iteration and honors custom iteration on huge foreign arrays",
	(_, construct) => {
		const source = runInNewContext(`
		Object.defineProperty(Array(2 ** 25), 0, {
			get() { throw new Error("read a sparse array index"); },
		})
	`) as Entry[];
		expect(() => construct(source)).toThrow(RangeError);

		source[1] = [3, 5];
		Object.defineProperty(source, Symbol.iterator, {
			value: function* (this: Entry[]) {
				yield this[1];
			},
		});
		expect([...construct(source)]).toStrictEqual([[3, 5]]);
	},
);

function iterable<T>(value: T) {
	let ready = true;
	return {
		value,
		get [Symbol.iterator]() {
			const available = ready;
			ready = false;
			return function* (this: { value: T }) {
				if (available) yield this.value;
			};
		},
	};
}

it("rejects a missing first entry in a huge sparse array", () => {
	expect(() => new Trie(Array<string>(2 ** 25))).toThrow(TypeError);
	expect(() => new SplayTree(Array<Entry>(2 ** 25))).toThrow(TypeError);
});

it("constructs from values that depend on the iterable receiver", () => {
	expect([...new Deque(iterable(7))]).toStrictEqual([7]);
	expect([...new SplayTree(iterable([3, 5] as const))]).toStrictEqual([[3, 5]]);
	expect([...new Trie(iterable("word"))]).toStrictEqual(["word"]);
});
