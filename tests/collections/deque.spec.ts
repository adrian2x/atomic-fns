import { describe, expect, expectTypeOf, it } from "vitest";
import { Deque } from "../../src/collections/index.ts";

describe("Deque", () => {
	it("starts empty and treats omitted or null items as empty", () => {
		for (const deque of [new Deque<number>(), new Deque<number>(null)]) {
			expect(deque.size).toBe(0);
			expect(deque.maxlen).toBeUndefined();
			expect([...deque]).toEqual([]);
			expect(deque.pop()).toBeUndefined();
			expect(deque.shift()).toBeUndefined();
			expect(deque.at(0)).toBeUndefined();
			expect(deque.includes(1)).toBe(false);
		}
	});

	it("copies an iterable snapshot from arrays, sets and iterators", () => {
		const values = [1, 2, 3, 4];
		const deque = new Deque(values);
		values[0] = 99;
		values.push(5);
		expect([...deque]).toStrictEqual([1, 2, 3, 4]);
		expect([...deque.values()]).toStrictEqual([1, 2, 3, 4]);
		expect(deque.size).toBe(4);
		expect([...new Deque(new Set([3, 1, 2]))]).toStrictEqual([3, 1, 2]);
		expect([...new Deque([7, 8].values())]).toStrictEqual([7, 8]);
	});

	it("push appends and unshift prepends in argument order", () => {
		const appended = new Deque([1, 2, 3, 4]);
		expect(appended.push(5)).toBe(5);
		expect([...appended]).toEqual([1, 2, 3, 4, 5]);

		const front = new Deque([3]);
		expect(front.unshift(1, 2)).toBe(3);
		expect([...front]).toEqual([1, 2, 3]);

		const sequential = new Deque([1, 2, 3, 4]);
		expect(sequential.unshift(0)).toBe(5);
		expect(sequential.unshift(1)).toBe(6);
		expect(sequential.unshift(1)).toBe(7);
		expect(sequential.unshift(0)).toBe(8);
		expect([...sequential]).toEqual([0, 1, 1, 0, 1, 2, 3, 4]);
	});

	it("pop and shift remove from their ends and keep the remaining order", () => {
		const cases: {
			remove: (deque: Deque<number>) => number | undefined;
			expected: number[];
		}[] = [
			{ remove: (deque) => deque.pop(), expected: [4, 3, 2, 1] },
			{ remove: (deque) => deque.shift(), expected: [1, 2, 3, 4] },
		];
		for (const { remove, expected } of cases) {
			const deque = new Deque([1, 2, 3, 4]);
			for (const value of expected) expect(remove(deque)).toBe(value);
			expect(remove(deque)).toBeUndefined();
			expect(deque.size).toBe(0);
			expect([...deque]).toEqual([]);
		}

		const remaining = new Deque([1, 2, 3]);
		expect(remaining.pop()).toBe(3);
		expect(remaining.push(4, 5)).toBe(4);
		expect([...remaining]).toEqual([1, 2, 4, 5]);
	});

	it("includes uses SameValueZero for NaN and signed zero", () => {
		const deque = new Deque([1, 2, NaN, 4]);
		expect(deque.includes(2)).toBe(true);
		expect(deque.includes(NaN)).toBe(true);
		expect(deque.includes(3)).toBe(false);
		expect(new Deque([0]).includes(-0)).toBe(true);
	});

	it("at coerces indices like Array.prototype.at and handles negatives and bounds", () => {
		const deque = new Deque([10, 20, 30]);
		const cases: [unknown, number | undefined][] = [
			[undefined, 10],
			[null, 10],
			["x", 10],
			["1", 20],
			[{}, 10],
			[[], 10],
			[true, 20],
			[NaN, 10],
			[-0, 10],
			[0.5, 10],
			[-0.5, 10],
			[-1.5, 30],
			[0, 10],
			[2, 30],
			[-1, 30],
			[-2, 20],
			[-3, 10],
			[3, undefined],
			[-4, undefined],
			[99, undefined],
			[-99, undefined],
		];
		for (const [index, expected] of cases) {
			expect(deque.at(index as number)).toBe(expected);
		}
	});

	it("at reports undefined when indices fall out of range after pop and shift", () => {
		const deque = new Deque([1, 2, 3]);
		deque.pop();
		expect(deque.at(2)).toBeUndefined();
		expect(deque.at(-3)).toBeUndefined();
		deque.shift();
		expect(deque.at(1)).toBeUndefined();
		expect(deque.at(-2)).toBeUndefined();
	});

	it("set replaces in range, coerces indices like at, and returns this", () => {
		const deque = new Deque([1, 2, 3]);
		expect(deque.set(1, 9)).toBe(deque);
		expect([...deque]).toEqual([1, 9, 3]);
		expect(deque.set(-1, 8)).toBe(deque);
		expect([...deque]).toEqual([1, 9, 8]);
		for (const index of [undefined, "x", {}] as number[]) {
			const target = new Deque([1, 2]);
			expect(target.set(index, 9)).toBe(target);
			expect([...target]).toEqual([9, 2]);
		}
	});

	it("set out of range throws RangeError naming the caller index", () => {
		const cases: [number, string][] = [
			[2, "index 2 out of range"],
			[-3, "index -3 out of range"],
			[Infinity, "index Infinity out of range"],
			[-10, "index -10 out of range"],
		];
		for (const [index, message] of cases) {
			const deque = new Deque([1, 2]);
			expect(() => deque.set(index, 0)).toThrow(RangeError);
			expect(() => deque.set(index, 0)).toThrow(message);
			expect([...deque]).toEqual([1, 2]);
		}
	});

	it("keys, values, entries, forEach, spread, and toStringTag run front to back", () => {
		const deque = new Deque(["a", "b", "c"]);
		deque.unshift("z");
		expect([...deque]).toEqual(["z", "a", "b", "c"]);
		expect([...deque.values()]).toEqual(["z", "a", "b", "c"]);
		expect([...deque.keys()]).toEqual([0, 1, 2, 3]);
		expect([...deque.entries()]).toEqual([
			[0, "z"],
			[1, "a"],
			[2, "b"],
			[3, "c"],
		]);
		const seen: unknown[] = [];
		deque.forEach(function (this: unknown, value, index, d) {
			seen.push([value, index, d === deque, this]);
		}, "ctx");
		expect(seen).toEqual([
			["z", 0, true, "ctx"],
			["a", 1, true, "ctx"],
			["b", 2, true, "ctx"],
			["c", 3, true, "ctx"],
		]);
		expect(Object.prototype.toString.call(deque)).toBe("[object Deque]");
	});

	it("rejects non-iterable items and invalid maxlen values", () => {
		expect(() => new Deque({ length: 1 } as never)).toThrow(TypeError);
		for (const maxlen of [-1, 1.5, NaN, 2 ** 53]) {
			expect(() => new Deque([], { maxlen })).toThrow(RangeError);
		}
		for (const maxlen of ["3", 3n, true, {}, [3]]) {
			const make = () => new Deque([], { maxlen: maxlen as never });
			expect(make).toThrow(TypeError);
			expect(make).toThrow("maxlen must be a number");
		}
	});

	it("null, undefined, and Infinity maxlen are unbounded", () => {
		for (const maxlen of [null, undefined, Infinity]) {
			const deque = new Deque([1, 2], { maxlen });
			expect(deque.maxlen).toBeUndefined();
			expect(deque.push(3)).toBe(3);
			expect([...deque]).toEqual([1, 2, 3]);
		}
	});

	it("maxlen trims initial items and bounds push and unshift", () => {
		expect([...new Deque([1, 2, 3, 4, 5], { maxlen: 3 })]).toEqual([3, 4, 5]);

		const pushed = new Deque<number>([], { maxlen: 3 });
		expect(pushed.maxlen).toBe(3);
		expect(pushed.push(1, 2, 3, 4)).toBe(3);
		expect([...pushed]).toEqual([2, 3, 4]);
		expect(pushed.size).toBe(3);

		const unshifted = new Deque([1, 2, 3], { maxlen: 3 });
		expect(unshifted.unshift(0)).toBe(3);
		expect([...unshifted]).toEqual([0, 1, 2]);

		const zero = new Deque<number>([1, 2], { maxlen: 0 });
		expect(zero.maxlen).toBe(0);
		expect(zero.size).toBe(0);
		expect(zero.push(9)).toBe(0);
		expect(zero.unshift(8)).toBe(0);
		expect([...zero]).toEqual([]);
	});

	it("maxlen evicts oldest values after growth to the ring capacity", () => {
		const deque = new Deque<number>([], { maxlen: 10 });
		expect(deque.push(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11)).toBe(10);
		expect([...deque]).toStrictEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
	});

	it("preserves order when appending and prepending after shifts wraps the buffer", () => {
		const pushed = new Deque([1, 2, 3, 4, 5, 6, 7, 8]);
		pushed.shift();
		pushed.shift();
		pushed.shift();
		expect(pushed.push(9, 10, 11, 12)).toBe(9);
		expect(pushed.size).toBe(9);
		expect([...pushed]).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12]);

		const unshifted = new Deque([1, 2, 3, 4, 5, 6, 7, 8]);
		unshifted.shift();
		unshifted.shift();
		unshifted.push(9, 10);
		expect(unshifted.unshift(0)).toBe(9);
		expect(unshifted.push(11)).toBe(10);
		expect(unshifted.unshift(-1)).toBe(11);
		expect([...unshifted]).toEqual([-1, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
		expect(unshifted.at(0)).toBe(-1);
		expect(unshifted.at(-1)).toBe(11);
	});

	it("set writes the logical index after a shift and after eviction wraps the ring", () => {
		const deque = new Deque([1, 2, 3]);
		deque.shift();
		deque.set(0, 9);
		expect([...deque]).toEqual([9, 3]);
		deque.set(-1, 8);
		expect([...deque]).toEqual([9, 8]);

		const ring = new Deque<number>([], { maxlen: 4 });
		ring.push(1, 2, 3, 4, 5, 6, 7, 8, 9, 10);
		expect([0, 1, 2, 3].map((i) => ring.at(i))).toStrictEqual([7, 8, 9, 10]);
		expect([-1, -2, -3, -4].map((i) => ring.at(i))).toStrictEqual([
			10, 9, 8, 7,
		]);
		ring.set(0, 70);
		ring.set(3, 100);
		expect([...ring]).toStrictEqual([70, 8, 9, 100]);
	});

	it("clear empties the deque and allows refilling", () => {
		const deque = new Deque(["a", "b", "c"]);
		expect(deque.shift()).toBe("a");
		expect(deque.at(-1)).toBe("c");
		deque.clear();
		expect(deque.size).toBe(0);
		expect(deque.at(0)).toBeUndefined();
		deque.push("z");
		expect([...deque]).toEqual(["z"]);
	});

	it("typed storage preserves contents through removals, refill and eviction", () => {
		const bytes = new Deque<number>([1, 2, 3], { arrType: Uint8Array });
		expect(bytes.pop()).toBe(3);
		expect(bytes.shift()).toBe(1);
		expect([...bytes]).toStrictEqual([2]);

		const ring = new Deque<number>([1, 2, 3], {
			arrType: Uint8Array,
			maxlen: 3,
		});
		ring.push(4);
		expect([...ring]).toStrictEqual([2, 3, 4]);
		ring.unshift(9);
		expect([...ring]).toStrictEqual([9, 2, 3]);

		const big = new Deque([1n, 2n, 3n], {
			arrType: BigInt64Array,
			maxlen: 3,
		});
		expect(big.pop()).toBe(3n);
		expect(big.shift()).toBe(1n);
		big.push(4n, 5n, 6n);
		expect([...big]).toEqual([4n, 5n, 6n]);

		const over = new Deque([1n, 2n, 3n], {
			arrType: BigUint64Array,
			maxlen: 2,
		});
		expect([...over]).toEqual([2n, 3n]);

		const iterated = new Deque([1, 2].values(), {
			arrType: Float64Array,
			maxlen: 1,
		});
		expect([...iterated]).toEqual([2]);
	});

	it("a value typed storage rejects leaves the deque unchanged", () => {
		const open = new Deque([1n, 2n, 3n], { arrType: BigInt64Array });
		expect(() => open.unshift(5 as never)).toThrow(TypeError);
		expect(() => open.push(5 as never)).toThrow(TypeError);
		expect([...open]).toEqual([1n, 2n, 3n]);
		open.push(4n);
		expect([...open]).toEqual([1n, 2n, 3n, 4n]);

		for (const maxlen of [3, 8]) {
			const items = Array.from({ length: maxlen }, (_, i) => BigInt(i + 1));
			const ring = new Deque(items, { arrType: BigInt64Array, maxlen });
			ring.shift();
			ring.push(BigInt(maxlen + 1));
			const before = [...ring];
			expect(() => ring.push(0 as never)).toThrow(TypeError);
			expect(() => ring.unshift(0 as never)).toThrow(TypeError);
			expect([...ring]).toEqual(before);
			expect(ring.size).toBe(maxlen);
		}
	});

	it("keeps its public method types", () => {
		type D = Deque<number>;
		expectTypeOf<D["size"]>().toEqualTypeOf<number>();
		expectTypeOf<D["maxlen"]>().toEqualTypeOf<number | undefined>();
		expectTypeOf<D["push"]>().returns.toEqualTypeOf<number>();
		expectTypeOf<D["unshift"]>().returns.toEqualTypeOf<number>();
		expectTypeOf<D["pop"]>().returns.toEqualTypeOf<number | undefined>();
		expectTypeOf<D["shift"]>().returns.toEqualTypeOf<number | undefined>();
		expectTypeOf<D["at"]>().returns.toEqualTypeOf<number | undefined>();
		expectTypeOf<D["set"]>().returns.toEqualTypeOf<D>();
		expectTypeOf<D["includes"]>().returns.toEqualTypeOf<boolean>();
		expectTypeOf<D["clear"]>().returns.toEqualTypeOf<void>();
		expectTypeOf<D["values"]>().returns.toEqualTypeOf<Generator<number>>();
		expectTypeOf<D["keys"]>().returns.toEqualTypeOf<Generator<number>>();
		expectTypeOf<D["entries"]>().returns.toEqualTypeOf<
			Generator<[number, number]>
		>();
		expectTypeOf<D[typeof Symbol.iterator]>().returns.toEqualTypeOf<
			Generator<number>
		>();
	});
});
