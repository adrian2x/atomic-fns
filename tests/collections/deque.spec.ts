import { describe, expect, expectTypeOf, it } from "vitest";
import { Deque } from "../../src/collections/index.ts";

describe("Deque", () => {
	const mixed = [false, null, undefined, -0, 1n];
	const pairs = [
		["a", 3],
		["b", 5],
	] as const;
	it.each<[string, Iterable<unknown> | null | undefined, unknown[]]>([
		["omitted items", undefined, []],
		["null items", null, []],
		["empty array", [], []],
		["array", mixed, [...mixed]],
		["string", "a😀", ["a", "😀"]],
		["typed array", Uint8Array.of(3, 5), [3, 5]],
		["set", new Set([3, 5]), [3, 5]],
		["map", new Map(pairs), [...pairs]],
		["iterable iterator", [3, 5].values(), [3, 5]],
	])("constructs from %s in iteration order", (_, items, expected) => {
		const deque = new Deque(items);
		expect([...deque]).toStrictEqual(expected);
		expect(deque.size).toBe(expected.length);
	});

	it("copies the sequence and keeps element identities", () => {
		const item = { task: "first" };
		const source = [item];
		const deque = new Deque(source);
		source[0] = { task: "replacement" };
		source.push({ task: "new" });
		expect(deque.size).toBe(1);
		expect(deque.at(0)).toBe(item);
		expect(deque.includes(item)).toBe(true);
		expect(deque.includes(source[0])).toBe(false);
	});

	it("reads holes, inherited slots and hidden slots via native array iteration", () => {
		class Rows extends Array<number> {}
		Object.defineProperty(Rows.prototype, 1, { value: 2 });
		const source = new Rows(5);
		source[0] = 1;
		Object.defineProperty(source, 2, { value: 3 });
		source[4] = 5;
		expect([...new Deque(source)]).toStrictEqual([1, 2, 3, undefined, 5]);
	});

	it.each([
		[2 ** 24 + 2048, undefined],
		[2 ** 32 - 1, undefined],
		[2 ** 32 - 1, Float64Array],
	] as const)("rejects a huge sparse array of length %d", (length, arrType) => {
		const source = new Array<number>(length);
		expect(() => new Deque(source, { arrType })).toThrow(RangeError);
	});

	it("uses the resolved custom iterator of a huge sparse array", () => {
		const source = new Array<number>(2 ** 24 + 2048);
		source[0] = 7;
		Object.defineProperty(source, Symbol.iterator, {
			configurable: true,
			get() {
				Object.defineProperty(source, Symbol.iterator, {
					value: function* () {
						yield 9;
					},
				});
				return function* (this: number[]) {
					yield this[0];
					yield this.length;
				};
			},
		});
		expect([...new Deque(source)]).toStrictEqual([7, source.length]);
	});

	it("stores each value before requesting the next item", () => {
		let value = 1;
		function* items() {
			const row = { valueOf: () => value };
			yield row;
			value = 2;
			yield row;
		}
		const deque = new Deque<unknown>(items(), {
			arrType: Float64Array,
			maxlen: 2,
		});
		expect([...deque]).toEqual([1, 2]);
	});

	it("evicts the oldest values after growing to a non-power-of-two limit", () => {
		const deque = new Deque<number>([], { maxlen: 10 });
		deque.push(...Array(12).keys());
		expect([...deque]).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
		expect(deque.includes(5)).toBe(true);
	});

	it("preserves every entry after a rejected write to a full queue", () => {
		const deque = new Deque([1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n], {
			arrType: BigInt64Array,
			maxlen: 8,
		});
		deque.shift();
		deque.push(9n);
		for (const method of ["push", "unshift"] as const) {
			expect(() => deque[method](0 as never)).toThrow(TypeError);
			expect([...deque]).toEqual([2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n]);
		}
	});

	it("rejects non-iterable array-like input", () => {
		const arrayLike = { length: 2 ** 32 - 1 };
		expect(() => new Deque(arrayLike as never)).toThrow(TypeError);
	});

	it.each([-1, 1.5, NaN, -Infinity, 2 ** 53])(
		"rejects maxlen %s with RangeError",
		(maxlen) => {
			expect(() => new Deque([], { maxlen })).toThrow(RangeError);
		},
	);

	it.each([["3"], [3n], [true], [{}], [[3]]] as const)(
		"rejects nonnumeric maxlen %s",
		(maxlen) => {
			expect(() => new Deque([], { maxlen: maxlen as never })).toThrow(
				TypeError,
			);
		},
	);

	it.each([
		[undefined, undefined],
		[null, undefined],
		[Infinity, undefined],
		[2 ** 31, 2 ** 31],
		[Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
	])("keeps all values with maxlen %s", (maxlen, reportedLimit) => {
		const values = Array.from({ length: 20 }, (_, i) => i);
		const deque = new Deque<number>([], { maxlen });
		expect(deque.maxlen).toBe(reportedLimit);
		expect(deque.push(...values)).toBe(values.length);
		expect([...deque]).toStrictEqual(values);
	});

	it("drops all input at a zero limit", () => {
		const deque = new Deque([1, 2], { maxlen: 0 });
		expect(deque.maxlen).toBe(0);
		expect(deque.push(3)).toBe(0);
		expect(deque.unshift(4, 5)).toBe(0);
		expect(deque.size).toBe(0);
		expect([...deque]).toStrictEqual([]);
	});

	it.each([
		["push", [6, 7], [5, 6, 7]],
		["unshift", [6, 7], [6, 7, 3]],
		["push", [6, 7, 8, 9], [7, 8, 9]],
		["unshift", [6, 7, 8, 9], [6, 7, 8]],
	] as const)("%s evicts from the opposite end", (method, values, expected) => {
		const deque = new Deque([1, 2, 3, 4, 5].values(), { maxlen: 3 });
		expect([...deque]).toStrictEqual([3, 4, 5]);
		expect(deque[method](...values)).toBe(3);
		expect([...deque]).toStrictEqual(expected);
	});

	it.each([
		["push", [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]],
		["unshift", [11, 12, 3, 4, 5, 6, 7, 8, 9, 10]],
	] as const)("%s grows a wrapped queue", (method, expected) => {
		const deque = new Deque([1, 2, 3, 4, 5, 6, 7, 8]);
		expect(deque.shift()).toBe(1);
		expect(deque.shift()).toBe(2);
		deque.push(9, 10);
		expect(deque[method](11, 12)).toBe(10);
		expect([...deque]).toStrictEqual(expected);
		expect(deque.pop()).toBe(expected[9]);
		deque.clear();
		expect(deque.size).toBe(0);
		expect(deque.pop()).toBeUndefined();
		expect(deque.shift()).toBeUndefined();
		expect(deque.unshift(13)).toBe(1);
		expect([...deque]).toStrictEqual([13]);
	});

	it.each([
		["shift", "push", [4, 5, 6, 7, 1, 2, 3]],
		["pop", "unshift", [5, 6, 7, 1, 2, 3, 4]],
	] as const)("%s and %s rotate the queue", (take, put, expected) => {
		const deque = new Deque<number | undefined>([1, 2, 3, 4, 5, 6, 7]);
		for (let i = 0; i < 10; i++) deque[put](deque[take]());
		expect([...deque]).toStrictEqual(expected);
	});

	it.each([
		[0, 0],
		[-0, 0],
		[1, 1],
		[-3, 0],
		[-1, 2],
		[1.9, 1],
		[-1.9, 2],
		[NaN, 0],
		["1", 1],
		[null, 0],
	] as const)("reads and replaces index %s", (index, position) => {
		const deque = new Deque([0, 10, 20, 30]);
		deque.shift();
		const expected = [10, 20, 30];
		expect(deque.at(index as number)).toBe(expected[position]);
		expect(deque.set(index as number, 99)).toBe(deque);
		expected[position] = 99;
		expect([...deque]).toStrictEqual(expected);
		expectTypeOf(deque.at).returns.toEqualTypeOf<number | undefined>();
	});

	it.each([2, -3, Infinity, -Infinity])(
		"does not write missing index %s",
		(index) => {
			const deque = new Deque([0, 10, 20, 30]);
			deque.shift();
			deque.pop();
			expect(deque.at(index)).toBeUndefined();
			expect(() => deque.set(index, 99)).toThrow(RangeError);
			expect([...deque]).toStrictEqual([10, 20]);
		},
	);

	it.each([
		[NaN, true],
		[0, true],
		[-0, true],
		[undefined, true],
		[null, false],
		[7, false],
	] as const)("checks membership of %s", (value, present) => {
		const values: (number | null | undefined)[] = [NaN, -0, undefined, 5];
		const deque = new Deque(values);
		expect(deque.includes(value)).toBe(present);
	});

	it("returns a stored undefined and removes its position", () => {
		const deque = new Deque([undefined, 1, undefined]);
		expect(deque.at(0)).toBeUndefined();
		expect(deque.shift()).toBeUndefined();
		expect(deque.pop()).toBeUndefined();
		expect(deque.size).toBe(1);
		expect(deque.includes(undefined)).toBe(false);
		expect([...deque]).toStrictEqual([1]);
	});

	it("iterates and visits edited positions with logical indices", () => {
		class Tasks extends Deque<string> {
			readonly label = "tasks";
		}
		const deque = new Tasks(["done", "a", "b"]);
		const iterator = deque.values();
		expect(iterator.next()).toStrictEqual({ value: "done", done: false });
		deque.shift();
		expect(deque.set(-1, "B")).toBe(deque);
		deque.push("c");
		expect([...iterator]).toStrictEqual(["B", "c"]);
		expect([...deque]).toStrictEqual(["a", "B", "c"]);
		expect([...deque.keys()]).toStrictEqual([0, 1, 2]);
		expect([...deque.entries()]).toStrictEqual([
			[0, "a"],
			[1, "B"],
			[2, "c"],
		]);
		const seen: unknown[] = [];
		deque.forEach(function (this: unknown, value, index, receiver) {
			expect(receiver).toBe(deque);
			seen.push([index, value, this]);
		}, "queue");
		expect(seen).toStrictEqual([
			[0, "a", "queue"],
			[1, "B", "queue"],
			[2, "c", "queue"],
		]);
		expect(() => deque.forEach(null as never)).toThrow(TypeError);
		expect(Object.prototype.toString.call(deque)).toBe("[object Deque]");
		expectTypeOf(deque.set).returns.toEqualTypeOf<Tasks>();
		expectTypeOf(deque.entries).returns.toExtend<
			IterableIterator<[number, string]>
		>();
	});

	it.each([
		[Uint8Array, [255, 0, 5]],
		[Float64Array, [-1, 256, 5]],
	] as const)("reads values converted by %p", (arrType, expected) => {
		const deque = new Deque([-1, 256, 3], { arrType, maxlen: 3 });
		deque.push(5);
		expect(deque.pop()).toBe(5);
		deque.unshift(-1);
		deque.set(-1, 5);
		expect([...deque]).toStrictEqual(expected);
	});

	it.each([
		["push", undefined],
		["unshift", undefined],
		["push", 3],
		["unshift", 3],
	] as const)("%s rejects a number at maxlen %s", (method, maxlen) => {
		const deque = new Deque([1n, 2n, 3n], {
			arrType: BigInt64Array,
			maxlen,
		});
		expect(() => deque[method](4 as never)).toThrow(TypeError);
		expect([...deque]).toStrictEqual([1n, 2n, 3n]);
		expect(deque.size).toBe(3);
		expect(deque.pop()).toBe(3n);
		expect(deque.shift()).toBe(1n);
		expect(deque.push(4n)).toBe(2);
		expect([...deque]).toStrictEqual([2n, 4n]);
		expectTypeOf(deque.pop).returns.toEqualTypeOf<bigint | undefined>();
	});
});
