import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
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
import {
	arrayFromIterable,
	arrayFromIterableMap,
	forEachArrayElement,
	isArrayIterator,
	requireIterable,
} from "../../src/collections/internal/iterable.ts";

const notIterables = [undefined, null, 1, {}, { [Symbol.iterator]: 1 }];
const hugeSparse = (): number[] => new Array<number>(2 ** 24 + 2048);
const tooLarge = new RangeError("sparse array too large");

/** An array whose own `[Symbol.iterator]` yields `values` instead of its elements. */
function withIterator<T>(arr: T[], values: T[]): T[] {
	Object.defineProperty(arr, Symbol.iterator, {
		value: function* () {
			yield* values;
		},
	});
	return arr;
}

describe("isArrayIterator", () => {
	it("recognizes the built-in array iterator but not custom methods", () => {
		class Sub extends Array<number> {}
		class OwnIterator extends Array<number> {
			override *[Symbol.iterator](): ArrayIterator<number> {
				yield 1;
			}
		}
		expect(isArrayIterator([1][Symbol.iterator])).toBe(true);
		expect(isArrayIterator(Sub.from([1])[Symbol.iterator])).toBe(true);
		expect(isArrayIterator(new OwnIterator()[Symbol.iterator])).toBe(false);
		expect(isArrayIterator(withIterator([1], [2])[Symbol.iterator])).toBe(
			false,
		);
		expect(isArrayIterator(Set.prototype.values)).toBe(false);
	});
});

describe("requireIterable", () => {
	it("iterates with the original receiver and rejects non-iterables", () => {
		expect([...requireIterable(new Set([1]))]).toEqual([1]);
		expect([...requireIterable("ab")]).toEqual(["a", "b"]);
		for (const value of notIterables) {
			expect(() => requireIterable(value)).toThrow(
				new TypeError("expected an iterable"),
			);
		}
	});
});

describe("arrayFromIterable", () => {
	it("copies arrays and iterables into a new array", () => {
		const arr = [1, 2];
		const copy = arrayFromIterable<number>(arr);
		expect(copy).toEqual([1, 2]);
		expect(copy).not.toBe(arr);
		expect(arrayFromIterable(new Set([3, 4]))).toEqual([3, 4]);
	});

	it("rejects non-iterables and huge sparse arrays", () => {
		for (const value of notIterables)
			expect(() => arrayFromIterable(value)).toThrow(TypeError);
		expect(() => arrayFromIterable(hugeSparse())).toThrow(tooLarge);
	});

	it("reads holes as undefined, as iteration does", () => {
		// biome-ignore lint/suspicious/noSparseArray: the hole is the point of the test
		const copy = arrayFromIterable<number | undefined>([1, , 3]);
		expect(copy).toEqual([1, undefined, 3]);
		expect(1 in copy).toBe(true);
	});

	it("returns a plain array whatever Symbol.species an Array subclass names", () => {
		let speciesCalls = 0;
		class Hostile extends Array<number> {
			static override get [Symbol.species](): ArrayConstructor {
				speciesCalls++;
				return Array;
			}
		}
		const copy = arrayFromIterable<number>(Hostile.from([2, 1]));
		expect(Object.getPrototypeOf(copy)).toBe(Array.prototype);
		expect(copy).toEqual([2, 1]);
		expect(speciesCalls).toBe(0);
	});

	it("follows an own or subclass Symbol.iterator instead of the elements", () => {
		expect(arrayFromIterable(withIterator([1, 2], [9]))).toEqual([9]);
		class Doubled extends Array<number> {
			override *[Symbol.iterator](): ArrayIterator<number> {
				for (let i = 0; i < this.length; i++) yield this[i] * 2;
			}
		}
		expect(arrayFromIterable(Doubled.from([1, 2]))).toEqual([2, 4]);
	});

	it("leaves a huge sparse array with its own iterator to that iterator", () => {
		expect(arrayFromIterable(withIterator(hugeSparse(), [5]))).toEqual([5]);
	});
});

describe("arrayFromIterableMap", () => {
	it("maps each item with its index", () => {
		expect(
			arrayFromIterableMap(
				new Set(["a", "b"]),
				(item, index) => `${item}${index}`,
			),
		).toEqual(["a0", "b1"]);
	});

	it("rejects non-iterables and huge sparse arrays before mapping", () => {
		let calls = 0;
		const mapFn = (): number => ++calls;
		for (const value of notIterables) {
			expect(() => arrayFromIterableMap(value, mapFn)).toThrow(TypeError);
		}
		expect(() => arrayFromIterableMap(hugeSparse(), mapFn)).toThrow(tooLarge);
		expect(calls).toBe(0);
	});

	it("follows an own Symbol.iterator, even on a huge sparse array", () => {
		expect(
			arrayFromIterableMap(withIterator([1, 2], [9]), (item) => item),
		).toEqual([9]);
		expect(
			arrayFromIterableMap(withIterator(hugeSparse(), [5]), (item) => item),
		).toEqual([5]);
	});
});

describe.each([
	["arrayFromIterable", arrayFromIterable],
	[
		"arrayFromIterableMap",
		(value: unknown) => arrayFromIterableMap(value, (item) => item),
	],
])("%s with a stateful iterator", (_name, materialize) => {
	it("uses the resolved method with its receiver without reading array-like length", () => {
		let lookups = 0;
		const source = {
			value: 7,
			get length(): never {
				throw new Error("unexpected array-like length read");
			},
			get [Symbol.iterator]() {
				if (++lookups > 1) return undefined;
				return function* (this: { value: number }) {
					yield this.value;
				};
			},
		};
		expect(materialize(source)).toEqual([7]);
		expect(lookups).toBe(1);
	});

	it("guards a huge sparse array using the resolved built-in iterator", () => {
		let lookups = 0;
		const source = hugeSparse();
		Object.defineProperty(source, Symbol.iterator, {
			get() {
				return ++lookups === 1
					? Array.prototype.values
					: function* () {
							yield 1;
						};
			},
		});
		expect(() => materialize(source)).toThrow(tooLarge);
		expect(lookups).toBe(1);
	});
});

it("constructs Deque, Trie and SplayTree with one iterator lookup", () => {
	function once<T>(value: T): Iterable<T> {
		let reads = 0;
		const source = {
			value,
			get [Symbol.iterator]() {
				return ++reads === 1
					? function* (this: { value: T }) {
							yield this.value;
						}
					: undefined;
			},
		};
		return source as Iterable<T>;
	}
	expect([...new Deque(once(7))]).toEqual([7]);
	expect(new Trie(once("word")).has("word")).toBe(true);
	expect(new SplayTree(once([1, "one"] as const)).get(1)).toBe("one");
	expect(values(once(7))).toEqual([7]);
});

it("preserves constructor behavior for huge foreign arrays", () => {
	// A non-enumerable index beyond the sparse walk's hole budget requires native iteration.
	const sparse = runInNewContext(
		"Object.defineProperty(Array(2 ** 25), 1024, { get() { throw new Error('read index'); } })",
	) as [number, number][];
	for (const construct of [
		() => new Heap(sparse),
		() => new SortedMap(sparse),
		() => new SortedSet(sparse),
		() => new Deque(sparse),
	])
		expect(construct).toThrow(tooLarge);
	expect(() => new FrozenSet(sparse)).toThrow("read index");
});

it("honors a custom iterator on a huge foreign array", () => {
	const source = runInNewContext(`
		Object.defineProperty(Array(2 ** 25), Symbol.iterator, {
			value: function* values() { yield [3, 5]; },
		})
	`) as [number, number][];
	expect([...new Heap(source, () => 0)]).toEqual([[3, 5]]);
	expect([...new SortedMap(source)]).toEqual([[3, 5]]);
	expect([...new SortedSet(source, () => 0)]).toEqual([[3, 5]]);
	expect([...new Deque(source)]).toEqual([[3, 5]]);
});

it("preserves the sparse shortcut for the local native array iterator", () => {
	const source = new Array<number>(2 ** 25);
	Object.defineProperty(source, 0, { value: 1 });
	Object.setPrototypeOf(
		source,
		Object.create(Array.prototype, { 1: { value: 2 } }),
	);
	Object.defineProperty(source, 1024, {
		get() {
			throw new Error("read hidden index after sparse switch");
		},
	});
	source[2048] = 3;
	expect([...new FrozenSet(source)]).toEqual([1, 2, undefined, 3]);
});

it("propagates a getter error from a native foreign array iterator", () => {
	const source = runInNewContext(`
		const array = Array(2 ** 25);
		Object.defineProperty(array, 0, { value: 1 });
		Object.setPrototypeOf(array, Object.create(Array.prototype, {
			1: { value: 2 },
		}));
		Object.defineProperty(array, 1024, {
			get() { throw new Error("read hidden index after sparse switch"); },
		});
		array[2048] = 3;
		array;
	`) as number[];
	expect(() => new FrozenSet(source)).toThrow(
		"read hidden index after sparse switch",
	);
});

it("reads hidden sparse indices with a foreign array's native iterator", () => {
	const source = runInNewContext(`
		const array = Array(600);
		Object.defineProperty(array, 450, { value: 1 });
		array[500] = 2;
		array;
	`) as number[];
	expect([...new FrozenSet(source)]).toEqual([undefined, 1, 2]);
});

it("guards or consumes the same resolved iterator in Deque and FrozenSet", () => {
	function source(methods: readonly (() => Iterator<number>)[]) {
		let reads = 0;
		const sparse = hugeSparse();
		Object.defineProperty(sparse, "0", {
			get() {
				throw new Error("read index");
			},
		});
		return Object.defineProperty(sparse, Symbol.iterator, {
			get() {
				return methods[reads++];
			},
		});
	}
	const native = Array.prototype.values;
	function* custom() {
		yield 7;
	}
	expect(() => new Deque(source([native, custom, native]))).toThrow(tooLarge);
	expect([...new Deque(source([custom, custom, native]))]).toEqual([7]);
	expect([...new FrozenSet(source([custom, native]))]).toEqual([7]);
});

it("does not mistake another native values method for the array iterator", () => {
	const source = Object.defineProperty(hugeSparse(), Symbol.iterator, {
		value: Set.prototype.values,
	});
	expect(() => new Heap(source)).toThrow(TypeError);
});

describe("forEachArrayElement", () => {
	it("visits each value and each hole run once, at the start of the run", () => {
		const seen: [unknown, number][] = [];
		// biome-ignore lint/suspicious/noSparseArray: the holes are the point of the test
		forEachArrayElement([1, , , 4], (value, index) => {
			seen.push([value, index]);
			return undefined;
		});
		expect(seen).toEqual([
			[1, 0],
			[undefined, 1],
			[4, 3],
		]);
	});

	it("stops when visit returns false", () => {
		const seen: number[] = [];
		forEachArrayElement([1, 2, 3], (value) => {
			seen.push(value);
			return value < 2;
		});
		expect(seen).toEqual([1, 2]);
	});
});

it("leaves non-materializing constructors on their ordinary iterator path", () => {
	expect(() => new Trie(new Array<string>(2 ** 25))).toThrow(TypeError);
	expect(() => new SplayTree(new Array<[number, number]>(2 ** 25))).toThrow(
		TypeError,
	);

	const marker = new Error("read first item");
	const source = Object.defineProperty(hugeSparse(), 0, {
		get() {
			throw marker;
		},
	});
	expect(() => new Trie(source as unknown as string[])).toThrow(marker);
	expect(() => new SplayTree(source as unknown as [number, number][])).toThrow(
		marker,
	);
});
