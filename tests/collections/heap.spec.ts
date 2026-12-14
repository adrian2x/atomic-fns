import { describe, expect, expectTypeOf, it } from "vitest";
import { Heap } from "../../src/collections/index.ts";

const drain = <T>(heap: Heap<T>) =>
	Array.from({ length: heap.size }, () => heap.pop() as T);
const failure = new SyntaxError("comparison failed");
const failComparison = (a: number, b: number) => {
	if (a === 0 && b === 1) throw failure;
	return a - b;
};

describe("Heap", () => {
	const rounded = 2 ** 53;
	const next = BigInt(rounded) + 1n;
	it.each<[string, Iterable<unknown> | null | undefined, unknown[]]>([
		["omitted input", undefined, []],
		["null input", null, []],
		["empty array", [], []],
		["numbers", [Infinity, 4, -0, -Infinity], [-Infinity, -0, 4, Infinity]],
		["mixed numeric Set", new Set([next, rounded, 1n]), [1n, rounded, next]],
		["strings", ["\uE000", "😀", ""], ["", "😀", "\uE000"]],
		["string iterable", "😀a", ["a", "😀"]],
		["typed array", new Uint8Array([5, 2, 3]), [2, 3, 5]],
		["one-shot iterator", [4, 2, 1].values(), [1, 2, 4]],
	])("extracts %s in priority order", (_, items, expected) => {
		const heap = new Heap(items, null);
		expect(drain(heap)).toStrictEqual(expected);
		expect(heap.size).toBe(0);
	});

	it.each([
		["NaN", NaN, RangeError],
		["undefined", undefined, TypeError],
		["null", null, TypeError],
		["boolean", false, TypeError],
		["symbol", Symbol("urgent"), TypeError],
		["record", { priority: 1 }, TypeError],
		["array", [1], TypeError],
		["date", new Date(0), TypeError],
		["function", () => 1, TypeError],
	] as const)("rejects %s without a comparator", (_, item, error) => {
		expect(() => new Heap([item])).toThrow(error);
		const heap = new Heap<unknown>();
		expect(() => heap.push(item)).toThrow(error);
		expect(heap.size).toBe(0);
	});

	const sparse = new Array<number>(2 ** 25);
	it.each([
		["array-like input", () => new Heap({ length: 1 } as never), TypeError],
		["non-function comparator", () => new Heap([], 1 as never), TypeError],
		["mixed strings and numbers", () => new Heap([1, "2"]), TypeError],
		["huge sparse array", () => new Heap(sparse), RangeError],
	] as const)("throws on %s at construction", (_, create, error) => {
		expect(create).toThrow(error);
	});

	it("orders a sparse array when the comparator handles missing items", () => {
		const items = new Array<number | undefined>(3);
		items[0] = 2;
		items[2] = 1;
		expect(() => new Heap(items)).toThrow(TypeError);
		const heap = new Heap(items, (a, b) => (a ?? Infinity) - (b ?? Infinity));
		expect(drain(heap)).toStrictEqual([1, 2, undefined]);
	});

	it("leaves its input unchanged when construction fails", () => {
		const input = [3, 2, 1, 0];
		expect(() => new Heap(input, failComparison)).toThrow(failure);
		expect(input).toStrictEqual([3, 2, 1, 0]);
	});

	it("copies its input and mutates only the queue", () => {
		const input = [3, 1, 2];
		const heap = new Heap(input);
		expect(input).toStrictEqual([3, 1, 2]);
		input[1] = 99;
		expect(heap.push(0)).toBe(4);
		expect(heap.push(5, 4)).toBe(6);
		expect(heap.peek()).toBe(0);
		expect(heap.size).toBe(6);
		expect(heap.pop()).toBe(0);
		expect(heap.peek()).toBe(1);
		expect(heap.clear()).toBeUndefined();
		expect(heap.size).toBe(0);
		expect(heap.peek()).toBeUndefined();
		expect(heap.pop()).toBeUndefined();
		expect(input).toStrictEqual([3, 99, 2]);
	});

	it.each<[string, number[], number, number[]]>([
		["minimum", [1, 2, 3], 1, [2, 3]],
		["tail", [1, 2, 3], 3, [1, 2]],
		["interior, higher replacement", [1, 2, 3, 4, 5], 2, [1, 3, 4, 5]],
		["lower replacement", [0, 10, 1, 11, 12, 5, 3], 11, [0, 1, 3, 5, 10, 12]],
		["signed zero", [0, 1], -0, [1]],
	])("deletes the %s", (_, items, item, expected) => {
		const heap = new Heap(items);
		expect(heap.has(item)).toBe(true);
		expect(heap.delete(item)).toBe(true);
		expect(heap.has(item)).toBe(false);
		expect(heap.delete(item)).toBe(false);
		expect(drain(heap)).toStrictEqual(expected);
	});

	it("deletes one NaN at a time under a custom comparator", () => {
		const rank = (value: number) => (Number.isNaN(value) ? -Infinity : value);
		const heap = new Heap([2, NaN, NaN], (a, b) => rank(a) - rank(b));
		expect(heap.has(NaN)).toBe(true);
		expect(heap.delete(NaN)).toBe(true);
		expect(drain(heap)).toStrictEqual([NaN, 2]);
	});

	it("sorts jobs by descending priority and matches them by identity", () => {
		const low = { priority: 1 };
		const high = { priority: 9 };
		const heap = new Heap([low, high], (a, b) => b.priority - a.priority);
		expect(heap.has({ ...high })).toBe(false);
		expect(heap.delete({ ...high })).toBe(false);
		expect(heap.pop()).toBe(high);
		expect(heap.pop()).toBe(low);
	});

	it("exposes one iteration order and forwards the forEach receiver and arguments", () => {
		const heap = new Heap([1, 3, 2, 3]);
		const values = [...heap.values()];
		expect(values[0]).toBe(1);
		expect(values.toSorted()).toEqual([1, 2, 3, 3]);
		expect([...heap]).toStrictEqual(values);
		expect([...heap.keys()]).toStrictEqual(values);
		expect([...heap.entries()]).toStrictEqual(values.map((v) => [v, v]));
		expectTypeOf(heap).toExtend<ReadonlySetLike<number>>();
		const receiver = { visited: [] as number[] };
		heap.forEach(function (this: typeof receiver, value, key, owner) {
			expect(this).toBe(receiver);
			expect(key).toBe(value);
			expect(owner).toBe(heap);
			this.visited.push(value);
		}, receiver);
		expect(receiver.visited).toStrictEqual(values);
		expect(() => heap.forEach(null as never)).toThrow(TypeError);
		expect(heap[Symbol.toStringTag]).toBe("Heap");
		expectTypeOf(heap.peek).returns.toEqualTypeOf<number | undefined>();
		expectTypeOf(heap.pop).returns.toEqualTypeOf<number | undefined>();
		expectTypeOf(heap.push).parameters.toEqualTypeOf<number[]>();
		expectTypeOf(heap.entries).returns.toEqualTypeOf<
			IteratorObject<[number, number]>
		>();
		expectTypeOf(heap.forEach)
			.parameter(0)
			.toEqualTypeOf<
				(value: number, key: number, heap: Heap<number>) => void
			>();
	});

	it("rolls back a default batch when it encounters an incompatible value", () => {
		const heap = new Heap<number | string>([1, 5]);
		const before = [...heap];
		expect(() => heap.push(0, "urgent")).toThrow(TypeError);
		expect([...heap]).toStrictEqual(before);
		expect(() => heap.push(0, NaN)).toThrow(RangeError);
		expect([...heap]).toStrictEqual(before);
	});

	it("treats a NaN comparison like zero across construction and updates", () => {
		const items = [0, 10, 20, 31, 32, 50, 40];
		const rank = (item: number) => Math.floor(item / 10);
		const extract = (tie: number) => {
			const heap = new Heap(items, (a, b) => rank(a) - rank(b) || tie);
			heap.push(33);
			heap.delete(10);
			return drain(heap);
		};
		expect(extract(NaN)).toStrictEqual(extract(0));
	});

	it("keeps all items if a comparison fails while deleting a larger item", () => {
		let armed = false;
		const heap = new Heap([0, 10, 1, 11, 12, 5, 3], (a, b) => {
			if (armed && a === 0 && b === 3) throw failure;
			return a - b;
		});
		const before = [...heap];
		armed = true;
		expect(() => heap.delete(11)).toThrow(failure);
		expect([...heap]).toStrictEqual(before);
		armed = false;
		expect(drain(heap)).toStrictEqual([0, 1, 3, 5, 10, 11, 12]);
	});

	const deeperComparison = (a: number, b: number) =>
		(a === 4 || a === 5) && b === 8;
	it.each([
		{
			name: "single push",
			update: (heap: Heap<number>) => heap.push(0),
			trigger: (a: number, b: number) => a === 1 && b === 0,
			reenter: (heap: Heap<number>) => heap.push(9),
			remaining: [0, 1, 2, 3, 4, 5, 6, 7, 8],
		},
		{
			name: "variadic push",
			update: (heap: Heap<number>) => heap.push(0, -1, 99),
			trigger: (_a: number, b: number) => b === 99,
			reenter: (heap: Heap<number>) => heap.clear(),
			remaining: [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 99],
		},
		{
			name: "pop",
			update: (heap: Heap<number>) => heap.pop(),
			trigger: deeperComparison,
			reenter: (heap: Heap<number>) => heap.delete(8),
			remaining: [2, 3, 4, 5, 6, 7, 8],
		},
		{
			name: "delete",
			update: (heap: Heap<number>) => heap.delete(2),
			trigger: deeperComparison,
			reenter: (heap: Heap<number>) => heap.pop(),
			remaining: [1, 3, 4, 5, 6, 7, 8],
		},
	])(
		"rolls back $name on comparator failure or reentry",
		({ update, trigger, reenter, remaining }) => {
			const rank = (item: number) => (item === 5 ? 4 : item);
			for (const reentrant of [false, true]) {
				let armed = false;
				const items = [1, 2, 3, 4, 5, 6, 7, 8];
				const heap = new Heap(items, function (this: unknown, a, b) {
					expect(this).toBeUndefined();
					if (armed && trigger(a, b)) {
						armed = false;
						if (reentrant) reenter(heap);
						else throw failure;
					}
					return rank(a) - rank(b) || NaN;
				});
				const before = [...heap];
				armed = true;
				const attempt = () => update(heap);
				if (reentrant) expect(attempt).toThrow(TypeError);
				else expect(attempt).toThrow(failure);
				expect(heap.size).toBe(before.length);
				expect([...heap]).toStrictEqual(before);
				update(heap);
				const popped = drain(heap);
				expect(popped.map(rank)).toStrictEqual(remaining.map(rank));
				expect(popped.toSorted((a, b) => a - b)).toStrictEqual(remaining);
			}
		},
	);

	it("allows reads, no-op writes and writes to another heap from a comparator", () => {
		const other = new Heap([0], (a, b) => a - b);
		const heap = new Heap([1], (a, b) => {
			expect(heap.peek()).toBe(1);
			expect([...heap]).toStrictEqual([1]);
			expect(heap.push()).toBe(1);
			expect(heap.delete(99)).toBe(false);
			other.push(b);
			return a - b;
		});
		expect(heap.push(2)).toBe(2);
		expect(drain(heap)).toStrictEqual([1, 2]);
		expect(drain(other)).toStrictEqual([0, 2]);
	});
});
