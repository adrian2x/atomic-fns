import { describe, expect, it, vi } from "vitest";
import { Heap } from "../../src/collections/index.ts";

const ascending = (a: number, b: number): number => a - b;
const priorityOf = (item: number): number => Math.floor(item / 10);
const sorted = (items: Iterable<number>, reverse = false): number[] =>
	[...items].toSorted(reverse ? (a, b) => b - a : ascending);
const drain = (h: Heap<number>): number[] => {
	const out: number[] = [];
	while (h.size) {
		const next = h.pop();
		if (next === undefined) throw new Error("heap empty");
		out.push(next);
	}
	return out;
};
const isMinHeap = (h: Heap<number>): boolean => {
	const items = [...h];
	return items.every(
		(item, index) => index === 0 || items[(index - 1) >> 1] <= item,
	);
};
/** A numeric comparator whose `n`th call after `arm()` throws. */
const throwsOnArmedCall = (n: number) => {
	let armed = false;
	let calls = 0;
	return {
		arm: (): void => {
			armed = true;
		},
		compare: (a: number, b: number): number => {
			if (armed && ++calls === n) throw new Error("mid-sift boom");
			return a - b;
		},
	};
};

function heapWithHighIndex(compare: (a: number, b: number) => number) {
	const items: number[] = [];
	const from = vi.spyOn(Array, "from").mockReturnValueOnce(items);
	let heap: Heap<number>;
	try {
		heap = new Heap<number>([], (a, b) => {
			if (a === undefined || b === undefined)
				throw new Error("comparison read an uninitialized slot");
			return compare(a, b);
		});
	} finally {
		from.mockRestore();
	}
	// Grow the sparse backing array after construction to avoid a full heapify scan.
	const index = 2 ** 31 + 1;
	const parent = 2 ** 30;
	const grandparent = parent / 2 - 1;
	items.length = index;
	items[parent] = 4;
	items[grandparent] = 3;
	items[Math.floor((grandparent - 1) / 2)] = 1;
	return { heap, items, index, parent, grandparent };
}

describe("Heap", () => {
	it("calls the comparator without a receiver during delete", () => {
		const heap = new Heap([1, 2, 3], function (this: unknown, a, b) {
			expect(this).toBeUndefined();
			return a - b;
		});
		expect(heap.delete(2)).toBe(true);
		expect(drain(heap)).toEqual([1, 3]);
	});

	it.each([
		{
			operation: "construction",
			items: [11, 12, 30],
			remaining: [11, 12, 30],
		},
		{
			operation: "batch push",
			items: [11, 30],
			update: (heap: Heap<number>) => expect(heap.push(12, 0)).toBe(4),
			remaining: [0, 11, 12, 30],
		},
		{
			operation: "pop",
			items: [0, 11, 12],
			update: (heap: Heap<number>) => expect(heap.pop()).toBe(0),
			remaining: [11, 12],
		},
		{
			operation: "delete",
			items: [0, 10, 20, 31, 40, 50, 32],
			update: (heap: Heap<number>) => expect(heap.delete(10)).toBe(true),
			remaining: [0, 20, 31, 32, 40, 50],
		},
	])(
		"treats NaN like zero for ties during $operation",
		({ items, update, remaining }) => {
			const afterUpdate = (tie: number) => {
				const heap = new Heap(
					items,
					(a, b) => priorityOf(a) - priorityOf(b) || tie,
				);
				update?.(heap);
				return heap;
			};
			const nanHeap = afterUpdate(NaN);
			const zeroHeap = afterUpdate(0);
			const popped = drain(nanHeap);
			expect(popped).toEqual(drain(zeroHeap));
			expect(sorted(popped)).toEqual(remaining);
			expect(popped.map(priorityOf)).toEqual(remaining.map(priorityOf));
		},
	);

	it("preserves iteration and recovers when delete throws after a tie", () => {
		let armed = false;
		const heap = new Heap([0, 10, 20, 30, 31, 50, 40], (a, b) => {
			if (armed && a === 30 && b === 40) heap.clear();
			return priorityOf(a) - priorityOf(b) || NaN;
		});
		const before = [...heap];
		armed = true;
		expect(() => heap.delete(10)).toThrow(TypeError);
		expect([...heap]).toStrictEqual(before);
		armed = false;
		expect(heap.delete(10)).toBe(true);
		expect(sorted(heap)).toEqual([0, 20, 30, 31, 40, 50]);
	});

	it("rejects clear during a batch push and rolls back earlier insertions", () => {
		const heap = new Heap([1, 5], (a, b) => {
			if (b === 99) {
				heap.clear();
				throw new Error("comparison continued after clear");
			}
			return a - b;
		});
		const before = [...heap];
		expect(() => heap.push(0, 99)).toThrow(TypeError);
		expect([...heap]).toStrictEqual(before);
		expect(heap.push(0)).toBe(3);
		expect(drain(heap)).toEqual([0, 1, 5]);
	});

	it("rejects a nested push before it can lose an insertion", () => {
		let reenter = true;
		const heap = new Heap([1], (a, b) => {
			if (reenter) {
				reenter = false;
				heap.push(3);
			}
			return a - b;
		});
		const before = [...heap];
		expect(() => heap.push(2)).toThrow(TypeError);
		expect([...heap]).toStrictEqual(before);
		expect(heap.push(2)).toBe(2);
		expect(drain(heap)).toEqual([1, 2]);
	});

	it.each([
		{
			operation: "pop",
			update: (heap: Heap<number>) => heap.pop(),
			reenter: (heap: Heap<number>) => heap.delete(4),
			remaining: [2, 3, 4],
		},
		{
			operation: "delete",
			update: (heap: Heap<number>) => heap.delete(2),
			reenter: (heap: Heap<number>) => heap.pop(),
			remaining: [1, 3, 4],
		},
	])(
		"rejects reentrant writes during $operation, rolls back and recovers",
		({ update, reenter, remaining }) => {
			let armed = false;
			const heap = new Heap([1, 2, 3, 4], (a, b) => {
				if (armed) {
					armed = false;
					reenter(heap);
				}
				return a - b;
			});
			const before = [...heap];
			armed = true;
			expect(() => update(heap)).toThrow(TypeError);
			expect([...heap]).toStrictEqual(before);
			update(heap);
			expect(drain(heap)).toEqual(remaining);
		},
	);

	it("allows reads, absent deletes and writes to another heap from a comparator", () => {
		const other = new Heap([0], ascending);
		const heap = new Heap([1], (a, b) => {
			expect(heap.peek()).toBe(1);
			expect([...heap]).toEqual([1]);
			expect(heap.push()).toBe(1);
			expect(heap.delete(99)).toBe(false);
			expect(other.push(b)).toBe(2);
			return a - b;
		});
		expect(heap.push(2)).toBe(2);
		expect([...heap]).toEqual([1, 2]);
		expect(drain(other)).toEqual([0, 2]);
	});

	it("heapifies children above the signed 32-bit boundary", () => {
		// Isolate indexing from materialization so no billions of items need to be allocated.
		const length = 2 ** 32 - 1;
		const parent = Math.floor(length / 2) - 1;
		const items = new Array<number>(length);
		items[parent] = 3;
		items[length - 2] = 1;
		items[length - 1] = 2;
		const stop = new Error("next sift");
		const compare = vi
			.fn(ascending)
			.mockImplementation(() => {
				throw stop;
			})
			.mockImplementationOnce(ascending)
			.mockImplementationOnce(ascending);
		const from = vi.spyOn(Array, "from").mockReturnValueOnce(items);
		let error: unknown;
		try {
			new Heap([0], compare);
		} catch (caught) {
			error = caught;
		} finally {
			from.mockRestore();
		}
		expect(error).toBe(stop);
		expect(compare).toHaveBeenNthCalledWith(1, 1, 2);
		expect(compare).toHaveBeenNthCalledWith(2, 1, 3);
		expect(items[parent]).toBe(1);
		expect(items[length - 2]).toBe(3);
		expect(items[length - 1]).toBe(2);
	});

	it("an empty heap has size 0 and peeks and pops undefined", () => {
		const h = new Heap();
		expect(h.size).toBe(0);
		expect(h.peek()).toBeUndefined();
		expect(h.pop()).toBeUndefined();
		expect(h.has(1)).toBe(false);
	});

	it("sifts a push upward from above the signed 32-bit boundary", () => {
		const { heap, items, index, parent, grandparent } =
			heapWithHighIndex(ascending);
		expect(heap.push(2)).toBe(index + 1);
		expect(items[grandparent]).toBe(2);
		expect(items[parent]).toBe(3);
		expect(items[index]).toBe(4);
	});

	it("rolls back a batched push above the signed 32-bit boundary", () => {
		const stop = new Error("second item");
		const { heap, items, index, parent, grandparent } = heapWithHighIndex(
			(a, b) => {
				if (b === 3) throw stop;
				return a - b;
			},
		);
		expect(() => heap.push(2, 3)).toThrow(stop);
		expect(heap.size).toBe(index);
		expect(items[grandparent]).toBe(3);
		expect(items[parent]).toBe(4);
	});

	it("compares the parent when deleting above the signed 32-bit boundary", () => {
		const compare = vi.fn(ascending);
		const { heap, items, index } = heapWithHighIndex(compare);
		items[index] = 5;
		items[index + 1] = 6;
		// Isolate deletion from a linear search across the sparse backing array.
		const findIndex = vi.spyOn(items, "findIndex").mockReturnValueOnce(index);
		try {
			expect(heap.delete(5)).toBe(true);
		} finally {
			findIndex.mockRestore();
		}
		expect(compare).toHaveBeenCalledExactlyOnceWith(4, 6);
		expect(items[index]).toBe(6);
		expect(heap.size).toBe(index + 1);
	});

	it("rejects length-driven array-likes before allocating", () => {
		const evil = JSON.parse('{"length":4294967295}') as never;
		expect(() => new Heap(evil)).toThrow(TypeError);
	});

	it.each([false, true])("heapifies and pops in order (max=%s)", (max) => {
		const arr = [7, 9, 3, 5, 8, 1, 2, 6, 4];
		const h = new Heap(arr, max ? (a, b) => b - a : undefined);
		for (const x of sorted(arr, max)) {
			expect(h.has(x)).toBe(true);
			expect(h.pop()).toBe(x);
		}
		expect(h.size).toBe(0);
	});

	it("no aliasing of source array", () => {
		const arr = [3, 1, 2];
		const h = new Heap(arr);
		arr[0] = 99;
		arr.push(100);
		expect(h.size).toBe(3);
		expect(h.has(99)).toBe(false);
		expect(sorted(h)).toEqual([1, 2, 3]);
	});

	it("push adds items and peek returns the smallest without removing it", () => {
		const h = new Heap();
		const arr = [7, 9, 3, 5, 8, 1, 2, 6, 4];
		for (const [index, value] of arr.entries()) {
			expect(h.push(value)).toBe(index + 1);
			expect(h.has(value)).toBe(true);
		}
		expect(h.size).toBe(arr.length);
		expect(h.peek()).toBe(1);
		expect(h.size).toBe(arr.length);
	});

	it("pop removes the top", () => {
		const h = new Heap();
		for (const value of [7, 9, 3, 5, 8, 1, 2, 6, 4]) h.push(value);
		expect(h.pop()).toBe(1);
		expect(h.size).toBe(8);
		expect(h.pop()).toBe(2);
	});

	it("delete removes a middle element", () => {
		const h = new Heap([7, 9, 3, 5, 8, 1, 2, 6, 4]);
		expect(h.delete(5)).toBe(true);
		expect(h.has(5)).toBe(false);
		expect(h.size).toBe(8);
		expect(h.delete(5)).toBe(false);
		expect(sorted(h)).toEqual([1, 2, 3, 4, 6, 7, 8, 9]);
	});

	it("delete removes the top", () => {
		const h = new Heap([1, 2, 3]);
		expect(h.delete(1)).toBe(true);
		expect(h.peek()).toBe(2);
	});

	it("delete removes the last element", () => {
		const h = new Heap([1, 2, 3]);
		const last = [...h.values()].at(-1);
		if (last === undefined) throw new Error("heap empty");
		expect(h.delete(last)).toBe(true);
		expect([...h]).toEqual([1, 2]);
		expect(h.has(3)).toBe(false);
	});

	it("delete sifts the moved last element up when it is smaller than its new parent", () => {
		const h = new Heap([0, 10, 1, 11, 12, 5, 3]);
		expect(h.delete(11)).toBe(true);
		expect(isMinHeap(h)).toBe(true);
		expect(drain(h)).toEqual([0, 1, 3, 5, 10, 12]);
	});

	it("has and delete agree on NaN (SameValueZero)", () => {
		const nanFirst = (a: number, b: number): number => {
			if (Number.isNaN(a) && Number.isNaN(b)) return 0;
			if (Number.isNaN(a)) return -1;
			if (Number.isNaN(b)) return 1;
			return a - b;
		};
		expect(() => new Heap([1, NaN, 2])).toThrow(RangeError);
		const h = new Heap([1, NaN, 2], nanFirst);
		expect(h.has(NaN)).toBe(true);
		expect(h.delete(NaN)).toBe(true);
		expect(h.has(NaN)).toBe(false);
		expect(h.size).toBe(2);
	});

	it("has and delete treat 0 and -0 as equal", () => {
		const h = new Heap([0, 1]);
		expect(h.has(-0)).toBe(true);
		expect(h.delete(-0)).toBe(true);
		expect(h.has(0)).toBe(false);
	});

	it("fuzz vs sorted reference over 300 trials", () => {
		for (let trial = 0; trial < 300; trial++) {
			const n = 1 + (trial % 40);
			const values: number[] = [];
			for (let i = 0; i < n; i++)
				values.push(((trial * 17 + i * 31) % 97) - 40);
			const h = new Heap(values);
			const ref = sorted(values);
			if (trial % 3 === 0) {
				const victim = values[trial % values.length];
				expect(h.delete(victim)).toBe(true);
				expect(isMinHeap(h)).toBe(true);
				ref.splice(ref.indexOf(victim), 1);
			}
			expect(drain(h)).toEqual(ref);
		}
	});

	it("throwing comparator on a push of several items adds none of them", () => {
		const cmp = (a: number, b: number) => {
			if (a === 99 || b === 99) throw new Error("cmp boom");
			return a - b;
		};
		const h = new Heap([1, 5], cmp);
		const snap = [...h];
		expect(() => h.push(3, 0, 99)).toThrow("cmp boom");
		expect([...h]).toEqual(snap);
		expect(h.has(3)).toBe(false);
		expect(h.has(0)).toBe(false);
		expect(h.push(3, 0)).toBe(4);
		expect(drain(h)).toEqual([0, 1, 3, 5]);
	});

	it.each(["push", "pop"] as const)(
		"comparator throwing mid-sift on %s leaves heap unchanged",
		(method) => {
			const { arm, compare } = throwsOnArmedCall(3);
			const h = new Heap(
				Array.from({ length: 15 }, (_, i) => i + 1),
				compare,
			);
			const snap = [...h];
			arm();
			expect(() => (method === "push" ? h.push(0) : h.pop())).toThrow(
				"mid-sift boom",
			);
			expect([...h]).toStrictEqual(snap);
			if (method === "push") expect(h.push(0)).toBe(16);
			else expect(h.pop()).toBe(1);
		},
	);

	it("push of several items returns the new size", () => {
		const h = new Heap<number>();
		expect(h.push(3, 1, 2)).toBe(3);
		expect(h.push()).toBe(3);
		expect(sorted(h)).toEqual([1, 2, 3]);
		expect(h.peek()).toBe(1);
	});

	it("null items and a null comparator mean omitted", () => {
		expect(new Heap(null).size).toBe(0);
		expect([...new Heap([2, 1], null)]).toEqual([1, 2]);
	});

	it("refuses huge sparse arrays", () => {
		const sparse = new Array<number>(2 ** 24 + 2048);
		expect(() => new Heap(sparse)).toThrow(
			new RangeError("sparse array too large"),
		);
	});

	it("clear empties the heap", () => {
		const h = new Heap([1, 2, 3]);
		h.clear();
		expect(h.size).toBe(0);
		expect(h.pop()).toBeUndefined();
	});

	it("orders primitives by default and asks for a comparator otherwise", () => {
		expect(new Heap(["b", "a", "c"]).peek()).toBe("a");
		expect(new Heap([3n, 1, 2n]).peek()).toBe(1);
		expect(() => new Heap([{ n: 2 }, { n: 1 }])).toThrow(/pass a comparator/);
		expect(() => new Heap([undefined, 1])).toThrow(TypeError);
		expect(() => new Heap([NaN])).toThrow(RangeError);
		expect(() => new Heap([null])).toThrow(TypeError);
		expect(() => new Heap<unknown>().push(undefined)).toThrow(TypeError);
		const h = new Heap<unknown>([1]);
		expect(() => h.push(2, NaN)).toThrow(RangeError);
		expect([...h]).toEqual([1]);
		const rows = new Heap([{ n: 2 }, { n: 1 }], (a, b) => a.n - b.n);
		expect(rows.pop()).toEqual({ n: 1 });
	});

	it("keys, entries and forEach follow Set", () => {
		const h = new Heap([2, 1]);
		expect([...h.keys()]).toEqual([...h.values()]);
		expect([...h.entries()]).toEqual([
			[1, 1],
			[2, 2],
		]);
		const seen: unknown[] = [];
		h.forEach(function (this: unknown, value, key, heap) {
			seen.push([value, key, heap === h, this]);
		}, "ctx");
		expect(seen).toEqual([
			[1, 1, true, "ctx"],
			[2, 2, true, "ctx"],
		]);
	});

	it("toStringTag is Heap", () => {
		expect(Object.prototype.toString.call(new Heap())).toBe("[object Heap]");
		expect(Reflect.ownKeys(new Heap())).toEqual([]);
	});

	it("rejects a comparator that is not a function", () => {
		expect(() => new Heap([], 1 as never)).toThrow(
			new TypeError("comparator must be a function"),
		);
	});
});
