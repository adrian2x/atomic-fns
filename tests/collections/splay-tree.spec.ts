import { throws } from "node:assert/strict";
import { expect, expectTypeOf, it } from "vitest";
import { SplayTree } from "../../src/collections/index.ts";

const entries = [4, 2, 6].map((key) => [key, String(key)] as const);
const ascending = [entries[1], entries[0], entries[2]];
const probes = ["get", "has", "delete", "lower", "higher", "splay"] as const;

it("accepts nullish entries and returns empty results", () => {
	const misses = [undefined, false, false, undefined, undefined, undefined];
	for (const tree of [new SplayTree<number>(), new SplayTree<number>(null)]) {
		expect(tree.size).toBe(0);
		expect([...tree]).toEqual([]);
		expect([tree.firstKey(), tree.lastKey()]).toEqual([undefined, undefined]);
		expect(probes.map((method) => tree[method](2))).toEqual(misses);
	}
});

it("inserts iterable entries in input order and iterates in key order", () => {
	const source = [[4, "old"], ...entries] as const;
	const set = new Set(source);
	for (const pairs of [source, new Map(source), set, set.values()]) {
		const tree = new SplayTree(pairs, null);
		expect(tree.size).toBe(3);
		expect([...tree]).toEqual(ascending);
	}
});

it("rejects malformed entries and validates the comparator first", () => {
	for (const pairs of [{ 0: [1, "one"], length: 1 }, "ab", [1], Array(1)]) {
		expect(() => new SplayTree(pairs as never)).toThrow(TypeError);
	}
	expect(() => new SplayTree([[NaN, 0]], 0 as never)).toThrow(TypeError);
});

it("orders numbers and bigints exactly, and strings by UTF-16 code units", () => {
	const large = 2 ** 53;
	const numeric = [-Infinity, 0, 2n, large, 9007199254740993n, Infinity];
	const tree = new SplayTree(
		numeric.toReversed().map((key) => [key, String(key)] as const),
	);
	tree.set(2, "new");
	expect([...tree.keys()]).toEqual(numeric);
	expect(tree.get(2n)).toBe("new");
	expect(tree.delete(2)).toBe(true);
	expect(tree.has(2n)).toBe(false);
	const text = ["", "A", "a", "😀", "\uE000"];
	const strings = new SplayTree(
		text.toReversed().map((key) => [key, key] as const),
	);
	expect([...strings.keys()]).toEqual(text);
});

it("rejects invalid default-order keys without changing entries", () => {
	const nonOrderable = [null, undefined, true, Symbol(), {}, new Date(0), []];
	for (const initial of [[], entries]) {
		const tree = new SplayTree<unknown, string>(initial);
		const unsupported = initial.length ? [...nonOrderable, "2"] : nonOrderable;
		const cases = [
			[unsupported, TypeError],
			[[NaN], RangeError],
		] as const;
		for (const [keys, error] of cases) {
			for (const key of keys) {
				for (const method of probes)
					expect(() => tree[method](key)).toThrow(error);
				expect(() => tree.set(key, "invalid")).toThrow(error);
			}
		}
		expect([...tree]).toEqual(initial.length ? ascending : []);
		expect(tree.size).toBe(initial.length);
	}
});

it("rejects NaN with RangeError even when the stored keys are strings", () => {
	const tree = new SplayTree<string | number, number>([["a", 1]]);
	for (const method of probes)
		expect(() => tree[method](NaN)).toThrow(RangeError);
	expect(() => tree.set(NaN, 2)).toThrow(RangeError);
	expect([...tree]).toEqual([["a", 1]]);
});

it("stores values by identity and distinguishes undefined from a missing key", () => {
	const primitives = [undefined, null, false, NaN, -0, Infinity, "", "😀", 3n];
	const arrays = [[], [1, 2], Array(2), new Uint8Array([1])];
	const payloads: unknown[] = [
		...primitives,
		...arrays,
		Symbol("value"),
		{},
		Object.create(null),
		new Set([1]),
		new Map([[1, 2]]),
		new Date(0),
		/x/u,
		new ArrayBuffer(1),
		() => 1,
		[1].values(),
		Promise.resolve(1),
	];
	const tree = new SplayTree<number>();
	for (const [key, value] of payloads.entries()) {
		expect(tree.set(key, value)).toBe(tree);
		expect(tree.get(key)).toBe(value);
	}
	expect(tree.has(0)).toBe(true);
	expect(tree.has(-1)).toBe(false);
	expect(tree.get(-1)).toBeUndefined();
	const values = [...tree.values()];
	expect(values).toHaveLength(payloads.length);
	for (const [index, value] of payloads.entries())
		expect(values[index]).toBe(value);
});

it("orders and deduplicates object keys with an unbound comparator", () => {
	const first = { id: 1 };
	const second = { id: 2 };
	const pairs = [
		[first, "old"],
		[second, "two"],
		[{ id: 1 }, "new"],
	] as const;
	const tree = new SplayTree(pairs, function (this: undefined, a, b) {
		expect(this).toBeUndefined();
		return b.id - a.id;
	});
	expect(tree.size).toBe(2);
	expect([...tree.entries()]).toEqual([
		[second, "two"],
		[first, "new"],
	]);
	expect(tree.get({ id: 1 })).toBe("new");
	expect(tree.firstKey()).toBe(second);
	expect(tree.lastKey()).toBe(first);
	expect(tree.lower({ id: 1 })).toEqual([second, "two"]);
	expect(tree.higher({ id: 2 })).toEqual([first, "new"]);
	expect(tree.delete({ id: 1 })).toBe(true);
	expect(tree.delete({ id: 1 })).toBe(false);
	expect([...tree]).toEqual([[second, "two"]]);
});

it("uses positive zero in storage and comparator arguments", () => {
	for (const initial of [null, entries]) {
		const tree = new SplayTree<number, string>(
			initial,
			(a, b) => a - b || Number(Object.is(b, -0)) - Number(Object.is(a, -0)),
		);
		tree.set(-0, "first").set(+0, "latest");
		expect(tree.firstKey()).toBe(0);
		expect(tree.size).toBe((initial?.length ?? 0) + 1);
		expect(tree.has(-0)).toBe(true);
		expect(tree.get(-0)).toBe("latest");
		expect(tree.lower(-0)).toBeUndefined();
		expect(tree.higher(-0)).toEqual(initial?.[1]);
		expect(tree.delete(-0)).toBe(true);
		expect([...tree]).toEqual(initial ? ascending : []);
	}
});

it("returns strict neighbors and preserves entries on splay", () => {
	for (const [key, lower, higher] of [
		[1, undefined, entries[1]],
		[2, undefined, entries[0]],
		[3, entries[1], entries[0]],
		[4, entries[1], entries[2]],
		[6, entries[0], undefined],
		[7, entries[2], undefined],
	] as const) {
		const tree = new SplayTree<number, string>(entries);
		expect(tree.splay(key)).toBeUndefined();
		expect(tree.lower(key)).toEqual(lower);
		expect(tree.higher(key)).toEqual(higher);
		expect([...tree]).toEqual(ascending);
		expect(tree.size).toBe(3);
	}
});

it("forEach visits values in key order with the supplied receiver and tree", () => {
	const tree = new SplayTree(entries);
	const context = { seen: [] as unknown[] };
	expect(tree[Symbol.toStringTag]).toBe("SplayTree");
	expect(
		tree.forEach(function (this: typeof context, value, key, owner) {
			expect(this).toBe(context);
			expect(owner).toBe(tree);
			this.seen.push([key, value]);
		}, context),
	).toBeUndefined();
	expect(context.seen).toEqual(ascending);
	expect(() => tree.forEach(null as never)).toThrow(TypeError);
});

it("an open iterator sees changes ahead of its last key", () => {
	const tree = new SplayTree<number, string>();
	const cursor = tree.entries();
	tree.set(2, "two").set(4, "four").set(6, "six").set(8, "eight");
	expect(cursor.next().value).toEqual([2, "two"]);
	tree.splay(6);
	expect(tree.delete(2)).toBe(true);
	expect(tree.delete(6)).toBe(true);
	expect(tree.has(6)).toBe(false);
	tree.set(1, "earlier").set(2, "same").set(3, "new").set(4, "updated");
	expect([...cursor]).toEqual([
		[3, "new"],
		[4, "updated"],
		[8, "eight"],
	]);
	expect(tree.size).toBe(5);
	const pending = tree.keys();
	expect(pending.next().value).toBe(1);
	expect(tree.clear()).toBeUndefined();
	expect(pending.next().done).toBe(true);
	expect(tree.size).toBe(0);
});

it("resumes after yielding an undefined key under a custom comparator", () => {
	const tree = new SplayTree<number | undefined, string>(
		null,
		(a, b) => (a ?? 0) - (b ?? 0),
	);
	tree.set(2, "two").set(undefined, "missing").set(1, "one");
	const cursor = tree.keys();
	expect(cursor.next()).toMatchObject({ value: undefined, done: false });
	tree.splay(2);
	expect([...cursor]).toEqual([1, 2]);
});

it("preserves entries and an open iterator when splay, set or delete comparison throws", () => {
	const keys = [1, 2, 3, 4, 5, 6, 7];
	const pairs = keys.map((key) => [key, String(key)] as const);
	const failure = new RangeError("outside supported range");
	for (const method of ["splay", "set", "delete"] as const) {
		let reject = false;
		const tree = new SplayTree(pairs, (a, b) => {
			if (reject && a === 4 && b === 4) throw failure;
			if (Math.min(a, b) === 0 && Math.max(a, b) === 1) throw failure;
			return a - b;
		});
		const cursor = tree.keys();
		expect(cursor.next().value).toBe(1);
		throws(
			() => (method === "set" ? tree.set(-0, "zero") : tree[method](-0)),
			(error) => error === failure,
		);
		if (method === "delete") {
			reject = true;
			throws(
				() => tree.delete(4),
				(error) => error === failure,
			);
			reject = false;
		}
		expect([...cursor]).toEqual(keys.slice(1));
		expect([...tree]).toEqual(pairs);
		expect(tree.size).toBe(pairs.length);
	}
});

it("rejects non-finite or non-number comparison results before storing a key", () => {
	for (const initial of [[], entries]) {
		for (const result of [NaN, Infinity, -Infinity, "0", undefined]) {
			const tree = new SplayTree<number, string>(initial, (a, b) =>
				a === 0 ? (result as number) : a - b,
			);
			expect(() => tree.set(0, "zero")).toThrow(TypeError);
			expect([...tree]).toEqual(initial.length ? ascending : []);
			expect(tree.size).toBe(initial.length);
		}
	}
});

it("allows reading size during comparison but rejects reentrant reads and writes", () => {
	for (const initial of [[], entries]) {
		let reenter: (() => unknown) | undefined;
		const tree = new SplayTree<number, string>(initial, (a, b) => {
			if (reenter) {
				expect(tree.size).toBe(initial.length);
				reenter();
			}
			return a - b;
		});
		for (const operation of [
			...probes.map((method) => () => tree[method](2)),
			() => tree.set(2, "replacement"),
			() => tree.firstKey(),
			() => tree.lastKey(),
			() => tree.clear(),
			() => tree.keys().next(),
		]) {
			reenter = operation;
			expect(() => tree.set(8, "eight")).toThrow(TypeError);
			expect([...tree]).toEqual(initial.length ? ascending : []);
			expect(tree.size).toBe(initial.length);
		}
	}
});

it("infers key and value types and keeps fluent subclass and callback types", () => {
	class Derived extends SplayTree<number, string> {
		label = "derived";
	}
	const tree = new SplayTree(new Map([[1, "one"]]), (a, b) => a - b);
	expectTypeOf(tree).toEqualTypeOf<SplayTree<number, string>>();
	expectTypeOf(tree.get).returns.toEqualTypeOf<string | undefined>();
	expectTypeOf(tree.lower).returns.toEqualTypeOf<
		[number, string] | undefined
	>();
	expectTypeOf(tree[Symbol.iterator]).returns.toEqualTypeOf<
		IteratorObject<[number, string]>
	>();
	expectTypeOf<Derived["set"]>().toEqualTypeOf<
		(key: number, value: string) => Derived
	>();
	expectTypeOf<Parameters<Derived["forEach"]>[0]>().toEqualTypeOf<
		(value: string, key: number, tree: Derived) => void
	>();
});
