import { describe, expect, expectTypeOf, it } from "vitest";
import { Heap } from "../../src/collections/index.ts";

const ascending = (a: number, b: number): number => a - b;
const descending = (a: number, b: number): number => b - a;
const sorted = (items: Iterable<number>, reverse = false): number[] =>
	[...items].toSorted(reverse ? descending : ascending);
const drain = <T>(h: Heap<T>): T[] => {
	const out: T[] = [];
	const size = h.size;
	for (let i = 0; i < size; i++) {
		const next = h.pop();
		if (next === undefined) throw new Error("heap empty");
		out.push(next);
	}
	expect(h.size).toBe(0);
	return out;
};

describe("Heap", () => {
	it("an empty heap peeks and pops undefined and reports no membership", () => {
		const h = new Heap<number>();
		expect(h.size).toBe(0);
		expect(h.peek()).toBeUndefined();
		expect(h.pop()).toBeUndefined();
		expect(h.has(1)).toBe(false);
		expect([...h]).toEqual([]);
		const filled = new Heap([1, 2, 3]);
		filled.clear();
		expect(filled.size).toBe(0);
		expect(filled.pop()).toBeUndefined();
	});

	it("constructor treats omitted or null items as empty and copies its source", () => {
		expect(new Heap(null).size).toBe(0);
		expect(new Heap(undefined).size).toBe(0);
		expect(drain(new Heap([2, 1], null))).toEqual([1, 2]);

		const arr = [3, 1, 2];
		const h = new Heap(arr);
		arr[0] = 99;
		arr.push(100);
		expect(h.size).toBe(3);
		expect(h.has(99)).toBe(false);
		expect(sorted(h)).toEqual([1, 2, 3]);
		expect(drain(new Heap(new Set([4, 2, 3])))).toEqual([2, 3, 4]);
	});

	it("rejects invalid constructor inputs with the documented error", () => {
		const failures: [() => unknown, ErrorConstructor, string?][] = [
			[() => new Heap({ length: 2 } as never), TypeError],
			[
				() => new Heap([], 1 as never),
				TypeError,
				"comparator must be a function",
			],
			[() => new Heap([{ n: 2 }, { n: 1 }]), TypeError],
			[() => new Heap([undefined, 1]), TypeError],
			[() => new Heap([null]), TypeError],
			[() => new Heap([NaN]), RangeError],
		];
		for (const [make, error, message] of failures) {
			expect(make).toThrow(error);
			if (message !== undefined) expect(make).toThrow(message);
		}
	});

	it("heapifies and pops in min or max order", () => {
		const arr = [7, 9, 3, 5, 8, 1, 2, 6, 4];
		const orders: [((a: number, b: number) => number) | undefined, number[]][] =
			[
				[undefined, sorted(arr)],
				[descending, sorted(arr, true)],
			];
		for (const [compareFn, expected] of orders) {
			const h = new Heap(arr, compareFn);
			for (const x of expected) {
				expect(h.has(x)).toBe(true);
				expect(h.pop()).toBe(x);
			}
			expect(h.size).toBe(0);
		}
	});

	it("orders primitives by default and objects with a custom comparator", () => {
		expect(drain(new Heap(["b", "a", "c"]))).toEqual(["a", "b", "c"]);
		expect(drain(new Heap([3n, 1, 2n]))).toEqual([1, 2n, 3n]);
		const rows = new Heap([{ n: 2 }, { n: 1 }], (a, b) => a.n - b.n);
		expect(rows.pop()).toEqual({ n: 1 });
	});

	it("push returns the new size, accepts no items, and peek leaves the heap intact", () => {
		const h = new Heap([3, 2]);
		expect(h.push(1)).toBe(3);
		expect(h.peek()).toBe(1);
		expect(h.size).toBe(3);
		expect(h.pop()).toBe(1);
		expect(h.size).toBe(2);
		expect(h.pop()).toBe(2);

		const batch = new Heap<number>();
		expect(batch.push(3, 1, 2)).toBe(3);
		expect(batch.push()).toBe(3);
		expect(batch.peek()).toBe(1);
		expect(drain(batch)).toEqual([1, 2, 3]);
	});

	it("default comparator push errors leave the heap unchanged", () => {
		const h = new Heap<unknown>([1]);
		expect(() => h.push(undefined)).toThrow(TypeError);
		expect(() => h.push(2, NaN)).toThrow(RangeError);
		expect([...h]).toEqual([1]);
	});

	it("a throwing comparator on a batch push adds none of its items", () => {
		const cmp = (a: number, b: number): number => {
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

	it("a throwing comparator during pop or delete keeps every entry", () => {
		let fail = false;
		const heap = new Heap([1, 2, 3, 4], (a, b) => {
			if (fail) throw new Error("comparison failed");
			return a - b;
		});
		fail = true;
		expect(() => heap.pop()).toThrow("comparison failed");
		expect(() => heap.delete(1)).toThrow("comparison failed");
		expect(() => heap.delete(2)).toThrow("comparison failed");
		fail = false;
		expect(drain(heap)).toEqual([1, 2, 3, 4]);
	});

	it("delete removes one occurrence and updates membership", () => {
		const cases: [number[], number, boolean, boolean, number[]][] = [
			[[1, 2, 3], 1, true, false, [2, 3]],
			[[7, 9, 3, 5, 8, 1, 2, 6, 4], 5, true, false, [1, 2, 3, 4, 6, 7, 8, 9]],
			[[0, 10, 1, 11, 12, 5, 3], 11, true, false, [0, 1, 3, 5, 10, 12]],
			[[3, -1, 2, -1], -1, true, true, [-1, 2, 3]],
			[[1, 2, 3], 4, false, false, [1, 2, 3]],
		];
		for (const [initial, target, deleted, hasAfter, remaining] of cases) {
			const h = new Heap(initial);
			expect(h.delete(target)).toBe(deleted);
			expect(h.has(target)).toBe(hasAfter);
			expect(drain(h)).toEqual(remaining);
		}

		const tail = new Heap([1, 2, 3]);
		const last = [...tail.values()].at(-1);
		if (last === undefined) throw new Error("heap empty");
		expect(tail.delete(last)).toBe(true);
		expect(tail.has(last)).toBe(false);
		expect(drain(tail)).toEqual([1, 2, 3].filter((x) => x !== last));
	});

	it("has and delete use SameValueZero for NaN and signed zero", () => {
		const nanFirst = (a: number, b: number): number => {
			if (Number.isNaN(a) && Number.isNaN(b)) return 0;
			if (Number.isNaN(a)) return -1;
			if (Number.isNaN(b)) return 1;
			return a - b;
		};
		const withNaN = new Heap([1, NaN, 2], nanFirst);
		expect(withNaN.has(NaN)).toBe(true);
		expect(withNaN.delete(NaN)).toBe(true);
		expect(withNaN.has(NaN)).toBe(false);
		expect(drain(withNaN)).toEqual([1, 2]);

		const zeros = new Heap([0, 1]);
		expect(zeros.has(-0)).toBe(true);
		expect(zeros.delete(-0)).toBe(true);
		expect(zeros.has(0)).toBe(false);
	});

	it("keys, values, entries, forEach, spread, and toStringTag follow Set conventions", () => {
		const h = new Heap([1, 3, 2]);
		const heapOrder = [1, 3, 2];
		expect([...h.keys()]).toEqual(heapOrder);
		expect([...h.values()]).toEqual(heapOrder);
		expect([...h]).toEqual(heapOrder);
		expect([...h.entries()]).toEqual([
			[1, 1],
			[3, 3],
			[2, 2],
		]);
		const seen: unknown[] = [];
		h.forEach(function (this: unknown, value, key, heap) {
			seen.push([value, key, heap === h, this]);
		}, "ctx");
		expect(seen).toEqual([
			[1, 1, true, "ctx"],
			[3, 3, true, "ctx"],
			[2, 2, true, "ctx"],
		]);
		expect(Object.prototype.toString.call(h)).toBe("[object Heap]");
	});

	it("calls the comparator without a receiver during construction, push and delete", () => {
		const receivers: unknown[] = [];
		const heap = new Heap(
			[1, 2, 3],
			function (this: unknown, a: number, b: number): number {
				receivers.push(this);
				return a - b;
			},
		);
		expect(receivers.length).toBeGreaterThan(0);
		expect(receivers.every((receiver) => receiver === undefined)).toBe(true);
		receivers.length = 0;
		expect(heap.delete(2)).toBe(true);
		expect(receivers.length).toBeGreaterThan(0);
		expect(receivers.every((receiver) => receiver === undefined)).toBe(true);
		expect([...heap]).toEqual([1, 3]);
		receivers.length = 0;
		heap.push(0);
		expect(heap.peek()).toBe(0);
		expect(receivers.every((receiver) => receiver === undefined)).toBe(true);
	});

	it("treats numeric NaN comparator results like zero during both sifts", () => {
		const outcomes = [0, NaN].map((tie) => {
			const compare = (a: number, b: number) =>
				Math.floor(a / 10) - Math.floor(b / 10) || tie;
			const pushed = new Heap([11], compare);
			pushed.push(12);
			const popped = new Heap([1, 11, 12], compare);
			expect(popped.pop()).toBe(1);
			expect([...popped].sort(ascending)).toEqual([11, 12]);
			return [pushed.peek(), popped.peek()];
		});
		expect(outcomes[1]).toEqual(outcomes[0]);
	});

	it("keeps public method types", () => {
		type H = Heap<number>;
		expectTypeOf<H["size"]>().toEqualTypeOf<number>();
		expectTypeOf<H["push"]>().returns.toEqualTypeOf<number>();
		expectTypeOf<H["pop"]>().returns.toEqualTypeOf<number | undefined>();
		expectTypeOf<H["peek"]>().returns.toEqualTypeOf<number | undefined>();
		expectTypeOf<H["has"]>().returns.toEqualTypeOf<boolean>();
		expectTypeOf<H["delete"]>().returns.toEqualTypeOf<boolean>();
		expectTypeOf<H["clear"]>().returns.toEqualTypeOf<void>();
		expectTypeOf<H["values"]>().returns.toEqualTypeOf<IteratorObject<number>>();
		expectTypeOf<H["keys"]>().returns.toEqualTypeOf<IteratorObject<number>>();
		expectTypeOf<H["entries"]>().returns.toEqualTypeOf<
			IteratorObject<[number, number]>
		>();
		expectTypeOf<H[typeof Symbol.iterator]>().returns.toEqualTypeOf<
			IteratorObject<number>
		>();
	});
});
