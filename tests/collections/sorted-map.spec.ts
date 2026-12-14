import { deepStrictEqual } from "node:assert/strict";
import { describe, expect, it, vi } from "vitest";
import { SortedMap } from "../../src/collections/index.ts";
import { injectSortedMapInspection } from "../../vitest.config.ts";
import { seededRandom } from "../seededRandom.ts";
import { undefinedLast } from "../undefinedLast.ts";
import { checkSortedMap } from "./sorted-map-invariants.ts";

const ENTRY_ERROR = "entries must be [key, value] pairs";
const SELF_COMPARE_ERROR =
	"comparator must return 0 for a key compared with itself";
const FINITE_ERROR = "comparator must return a finite number";

const neverEqual = (a: number, b: number) => (a < b ? -1 : 1);
const selfLess = (a: number, b: number) => (a <= b ? -1 : 1);

describe("SortedMap", () => {
	describe("range", () => {
		const makeMap = () =>
			new SortedMap([
				[1, "a"],
				[2, "b"],
				[3, "c"],
			]);

		it("projects keys and values with iterator helpers", () => {
			const map = makeMap();
			const entries = () => map.range(2, 3, { inclusiveEnd: true });
			expect(
				entries()
					.map(([k]) => k)
					.toArray(),
			).toEqual([2, 3]);
			expect(
				entries()
					.map(([, v]) => v)
					.toArray(),
			).toEqual(["b", "c"]);
		});

		it("applies the limit after choosing direction and excluding endpoints", () => {
			const map = makeMap();
			expect(map.range(1, 3, { limit: 1 }).toArray()).toEqual([[1, "a"]]);
			expect(map.range(1, 3, { reverse: true }).toArray()).toEqual([
				[2, "b"],
				[1, "a"],
			]);
			expect(map.range(1, 2, { reverse: true }).toArray()).toEqual([[1, "a"]]);
			expect(map.range(1, 2, { inclusiveStart: false }).toArray()).toEqual([]);
			expect(map.range(1, 3, { reverse: true, limit: 1 }).toArray()).toEqual([
				[2, "b"],
			]);
			expect(
				map
					.range(1, 3, {
						reverse: true,
						inclusiveStart: false,
						inclusiveEnd: true,
					})
					.toArray(),
			).toEqual([
				[3, "c"],
				[2, "b"],
			]);
			expect(map.range(3, 1, { reverse: true }).toArray()).toEqual([]);
		});

		it("requires both endpoints to be included for equal bounds", () => {
			const map = makeMap();
			for (const reverse of [true, false]) {
				expect(map.range(2, 2, { reverse }).toArray()).toEqual([]);
				expect(
					map.range(2, 2, { reverse, inclusiveEnd: true }).toArray(),
				).toEqual([[2, "b"]]);
				expect(
					map
						.range(2, 2, { reverse, inclusiveEnd: true, inclusiveStart: false })
						.toArray(),
				).toEqual([]);
			}
		});

		it("keeps the defaults for non-boolean flags", () => {
			const map = makeMap();
			expect(
				map
					.range(1, 3, {
						inclusiveStart: 1,
						inclusiveEnd: 1,
						reverse: 1,
					} as never)
					.toArray(),
			).toEqual([
				[1, "a"],
				[2, "b"],
			]);
			expect(
				map.range(1, 3, { inclusiveStart: null as never }).toArray(),
			).toEqual([
				[1, "a"],
				[2, "b"],
			]);
		});

		it("validates options and bounds like entriesBetween", () => {
			const map = makeMap();
			expect(() => map.range(1, 3, null as never)).toThrow(TypeError);
			expect(() => map.range(1, 3, { limit: "1" as never })).toThrow(TypeError);
			for (const limit of [-1, 1.5, NaN]) {
				expect(() => map.range(1, 3, { limit })).toThrow(RangeError);
			}
			for (const limit of [0, Infinity]) {
				expect(() => map.range(NaN, 3, { limit })).toThrow(RangeError);
				expect(() => map.range(1, NaN, { limit })).toThrow(RangeError);
				expect(map.range(1, 3, { limit }).toArray()).toEqual(
					map.entriesBetween(1, 3, { limit }),
				);
			}
			const compare = vi.fn(() => NaN);
			const empty = new SortedMap<number, string>([], compare);
			expect(empty.range(1, 3, { limit: 0 }).toArray()).toEqual([]);
			expect(compare).not.toHaveBeenCalled();
			expect(() => empty.range(1, 3)).toThrow(FINITE_ERROR);
		});

		it("seeks lazily and resumes beyond the last key after mutations", () => {
			for (const reverse of [false, true]) {
				const map = new SortedMap<number, string>();
				const range = map.range(1, 5, { reverse });
				map.set(1, "a").set(2.5, "deleted").set(3, "c").set(5, "e");
				const first = reverse ? 3 : 1;
				expect(range.next().value).toEqual([first, reverse ? "c" : "a"]);
				map.delete(first);
				map.delete(2.5);
				map.set(first, "again").set(2, "b").set(0, "outside");
				expect(range.toArray()).toEqual(
					reverse
						? [
								[2, "b"],
								[1, "a"],
							]
						: [
								[2, "b"],
								[3, "c"],
							],
				);
			}
		});
	});

	it("injects tree inspection with CRLF and different indentation", () => {
		const source = [
			"export class SortedMap<K = unknown, V = unknown> {",
			"  #keyOnly = false;",
			"  static {",
			"  }",
			"}",
		].join("\r\n");
		const instrumented = injectSortedMapInspection(source);
		expect(instrumented).toContain("static inspectTree(map)");
		expect(instrumented.split("\r\n")).toHaveLength(
			source.split("\r\n").length,
		);
	});

	it("checks the self-comparison of a replacement key before writing", () => {
		const original = {};
		const replacement = {};
		const t = new SortedMap([[original, 1]], (a, b) =>
			a === replacement && b === replacement ? 1 : 0,
		);
		const snapshot = t.clone();
		expect(() => t.set(replacement, 2)).toThrow(SELF_COMPARE_ERROR);
		expect(t.firstKey()).toBe(original);
		expect(t.get(original)).toBe(1);
		expect(snapshot.firstKey()).toBe(original);
		expect(snapshot.get(original)).toBe(1);
	});

	it("treats signed zeros as one key in probes, iterators and ranges", () => {
		const t = new SortedMap(
			[
				[-1, "low"],
				[-0, "zero"],
				[1, "high"],
			],
			(a, b) =>
				a === 0 && b === 0
					? Number(Object.is(b, -0)) - Number(Object.is(a, -0))
					: a - b,
		);
		expect(t.get(0)).toBe("zero");
		expect(t.get(-0)).toBe("zero");
		expect(t.has(-0)).toBe(true);
		expect(t.rank(-0)).toBe(1);
		expect(t.lower(-0)).toEqual([-1, "low"]);
		expect(t.floor(-0)).toEqual([0, "zero"]);
		expect(t.ceiling(-0)).toEqual([0, "zero"]);
		expect(t.higher(-0)).toEqual([1, "high"]);
		expect([...t.entries(-0)]).toEqual([
			[0, "zero"],
			[1, "high"],
		]);
		expect([...t.entriesDescending(-0)]).toEqual([
			[0, "zero"],
			[-1, "low"],
		]);
		expect(t.entriesBetween(-0, -0, { inclusiveEnd: true })).toEqual([
			[0, "zero"],
		]);
		expect(t.entriesBetween(-0, 0, { inclusiveEnd: true })).toEqual([
			[0, "zero"],
		]);
		expect(
			t.updateRange(-0, -0, () => ({ replace: "new" }), { inclusiveEnd: true }),
		).toBe(1);
		expect(t.get(0)).toBe("new");
		expect(t.removeRange(0, -0, { inclusiveEnd: true })).toBe(1);
		expect(t.set(-0, "again").delete(-0)).toBe(true);
		expect(t.get(0)).toBeUndefined();
	});

	it("includes a zero bound even if the comparator orders negative zero last", () => {
		const t = new SortedMap([[0, "zero"]], (a, b) =>
			a === 0 && b === 0
				? Number(Object.is(a, -0)) - Number(Object.is(b, -0))
				: a - b,
		);
		expect(t.entriesBetween(-0, 0, { inclusiveEnd: true })).toEqual([
			[0, "zero"],
		]);
	});

	it("calls strict comparators with canonical zeros during bulk load, writes and live range iteration", () => {
		function compare(this: undefined, a: number, b: number): number {
			expect(this).toBeUndefined();
			if (Object.is(a, -0) || Object.is(b, -0))
				throw new Error("negative zero");
			return a - b;
		}
		const t = new SortedMap(
			[
				[2, "high"],
				[-0, "first"],
				[-2, "low"],
				[0, "latest"],
			],
			compare,
		);
		expect(t.size).toBe(3);
		expect(t.at(1)).toEqual([0, "latest"]);
		const copy = t.clone();
		const descending = copy.range(-2, -0, {
			reverse: true,
			inclusiveEnd: true,
		});
		expect(descending.next().value).toEqual([0, "latest"]);
		copy.set(-0, "again").set(-1, "new");
		expect(copy.get(-0)).toBe("again");
		expect(descending.toArray()).toEqual([
			[-1, "new"],
			[-2, "low"],
		]);
		expect(t.get(-0)).toBe("latest");
		expect(t.range(-0, 2, { reverse: true }).toArray()).toEqual([
			[0, "latest"],
		]);
		expect(copy.delete(-0)).toBe(true);
		expect(copy.rank(-0)).toBe(2);
	});

	it("validates normalized range comparisons and rolls back a failed removal", () => {
		let removing = false;
		const t = new SortedMap(
			[
				[0, "zero"],
				[1, "one"],
				[2, "two"],
			],
			function (this: undefined, a, b) {
				expect(this).toBeUndefined();
				if (Object.is(a, -0) || Object.is(b, -0))
					throw new Error("negative zero");
				return removing && a === 1 && b === 2 ? NaN : a - b;
			},
		);
		removing = true;
		expect(() => t.removeRange(-0, 2)).toThrow(FINITE_ERROR);
		expect([...t]).toEqual([
			[0, "zero"],
			[1, "one"],
			[2, "two"],
		]);
		expect(t.get(-0)).toBe("zero");
	});

	it("uses an explicitly bound comparator and keeps the latest equivalent key", () => {
		const order = { direction: -1 };
		function compare(this: typeof order, a: { id: number }, b: { id: number }) {
			expect(this).toBe(order);
			return this.direction * (a.id - b.id);
		}
		const first = { id: 2 };
		const next = { id: 2 };
		const t = new SortedMap(
			[
				[{ id: 1 }, "low"],
				[first, "first"],
				[next, "latest"],
			],
			compare.bind(order),
		);
		expect(t.firstKey()).toBe(next);
		expect(t.get(first)).toBe("latest");
		expect(t.get(next)).toBe("latest");
		const copy = t.clone();
		copy.set(first, "again");
		expect(copy.firstKey()).toBe(first);
		expect(copy.get(first)).toBe("again");
		expect(copy.get(next)).toBe("again");
		expect(t.firstKey()).toBe(next);
		expect(t.get(first)).toBe("latest");
		expect(t.get(next)).toBe("latest");
	});

	it("validates default-order range bounds with a zero limit", () => {
		const t = new SortedMap<unknown>();
		expect(() => t.entriesBetween(NaN, NaN, { limit: 0 })).toThrow(RangeError);
		expect(() => t.entriesBetween(1, null, { limit: 0 })).toThrow(TypeError);
		expect(t.entriesBetween(1, 2, { limit: 0 })).toEqual([]);
	});

	it("skips a custom comparator for a zero-limit range", () => {
		const t = new SortedMap<number>([], () => {
			throw new Error("unexpected comparison");
		});
		expect(t.entriesBetween(-0, 0, { limit: 0 })).toEqual([]);
	});

	it("validates default-order probes on an empty map", () => {
		const t = new SortedMap<unknown>();
		for (const probe of [
			t.get,
			t.has,
			t.delete,
			t.rank,
			t.lower,
			t.floor,
			t.ceiling,
			t.higher,
		]) {
			expect(() => probe.call(t, NaN)).toThrow(RangeError);
			expect(() => probe.call(t, null)).toThrow(TypeError);
		}
		expect(() => t.entries(NaN).next()).toThrow(RangeError);
		expect(() => t.entriesDescending(null).next()).toThrow(TypeError);
	});

	it("reads across leaves without copying the cursor branch stack", () => {
		const entries = Array.from({ length: 4096 }, (_, i) => [i, i] as const);
		const t = new SortedMap(entries);
		const slice = vi.spyOn(Array.prototype, "slice");
		let copies: number;
		let range: [number, number][];
		try {
			range = t.entriesBetween(17, 4031);
			copies = slice.mock.calls.length;
		} finally {
			slice.mockRestore();
		}
		expect(range).toEqual(entries.slice(17, 4031));
		expect(copies).toBe(0);
	});

	it("get and has find each key set, and size counts them", () => {
		const tree = new SortedMap<number, number>();
		for (let i = 100; i > 0; i--) {
			tree.set(i, i * 2);
			expect(tree.get(i)).toBe(i * 2);
			expect(tree.has(i)).toBe(true);
		}
		expect(tree.size).toBe(100);
		checkSortedMap(tree);
	});

	it("clear removes every entry", () => {
		const tree = new SortedMap<number, number>();
		for (let i = 100; i > 0; i--) tree.set(i, i * 2);
		tree.clear();
		expect(tree.size).toBe(0);
		expect(tree.has(100)).toBe(false);
		expect([...tree]).toEqual([]);
		checkSortedMap(tree);
	});

	it("set returns this and replaces value", () => {
		const tree = new SortedMap<number, string>();
		expect(tree.set(1, "a")).toBe(tree);
		tree.set(1, "b");
		expect(tree.get(1)).toBe("b");
		expect(tree.size).toBe(1);
	});

	it("has finds a key whose value is undefined", () => {
		const tree = new SortedMap<number, number | undefined>();
		tree.set(1, undefined);
		expect(tree.has(1)).toBe(true);
		expect(tree.get(1)).toBeUndefined();
		expect(tree.delete(1)).toBe(true);
		expect(tree.has(1)).toBe(false);
		const multiLevel = new SortedMap<number, undefined>();
		for (let i = 0; i < 80; i++) multiLevel.set(i, undefined);
		expect(multiLevel.has(5)).toBe(true);
		expect(multiLevel.has(5.5)).toBe(false);
		expect(multiLevel.has(99)).toBe(false);
	});

	it("updateRange on one map leaves another map with the same undefined values alone", () => {
		const a = new SortedMap<number, string | undefined>();
		const b = new SortedMap<number, string | undefined>();
		for (let i = 0; i < 200; i++) {
			a.set(i, undefined);
			b.set(i, undefined);
		}
		a.updateRange(0, 199, () => ({ replace: "LEAK" }), { inclusiveEnd: true });
		for (let i = 0; i < 200; i++) {
			expect(b.get(i)).toBeUndefined();
			expect(a.get(i)).toBe("LEAK");
		}
	});

	it("get finds keys and misses before the first and past the last on a multi-level tree", () => {
		const tree = new SortedMap<number, string>();
		for (let i = 0; i < 80; i++) tree.set(i, String(i));
		for (let i = 0; i < 80; i++) expect(tree.get(i)).toBe(String(i));
		expect(tree.get(100)).toBeUndefined();
		expect(tree.get(-1)).toBeUndefined();
		checkSortedMap(tree);
	});

	it("higher, lower, floor and ceiling find the neighbors of a key and miss past the ends", () => {
		const tree = new SortedMap<number, number>();
		for (let i = 1; i <= 9; i++) tree.set(i, i);
		expect(tree.higher(5)?.[0]).toBe(6);
		expect(tree.lower(5)?.[0]).toBe(4);
		expect(tree.floor(5)?.[0]).toBe(5);
		expect(tree.ceiling(5)?.[0]).toBe(5);
		expect(tree.higher(9)).toBeUndefined();
		expect(tree.lower(1)).toBeUndefined();
		expect(tree.floor(0)).toBeUndefined();
		expect(tree.ceiling(10)).toBeUndefined();
	});

	it("iterates in order and reversed", () => {
		const tree = new SortedMap<number, number>();
		const entries: [number, number][] = [];
		for (let i = 9; i >= 0; i--) {
			tree.set(i, i * 2);
			entries.push([i, i * 2]);
		}
		entries.sort((x, y) => x[0] - y[0]);
		expect([...tree]).toEqual(entries);
		expect([...tree.entriesDescending()]).toEqual([...entries].reverse());
		expect([...tree.keys()]).toEqual(entries.map((e) => e[0]));
		expect([...tree.values()]).toEqual(entries.map((e) => e[1]));
	});

	it("firstKey and lastKey return the smallest and largest key", () => {
		const tree = new SortedMap<number, number>();
		for (let i = 10; i >= 0; i--) tree.set(i, i * 2);
		expect(tree.firstKey()).toBe(0);
		expect(tree.lastKey()).toBe(10);
	});

	it("comparator NaN result throws TypeError and leaves the tree unchanged", () => {
		const tree = new SortedMap<number, number>(undefined, (a, b) => a - b);
		tree.set(1, 1);
		expect(() => tree.set(Number.NaN, 2)).toThrowError(
			new TypeError(FINITE_ERROR),
		);
		expect(tree.size).toBe(1);
		expect([...tree]).toEqual([[1, 1]]);
		checkSortedMap(tree);
	});

	it.each([8, 9, 16, 32])(
		"matches a Map model through writes, reads and range reads with seed %i",
		(seed) => {
			const tree = new SortedMap<number, number>();
			const model = new Map<number, number>();
			const rnd = seededRandom(seed * 1000 + 7);
			const counts = {
				insert: 0,
				delete: 0,
				hit: 0,
				miss: 0,
				inclusive: 0,
				exclusive: 0,
				atHit: 0,
				atMiss: 0,
			};
			const sync = () => {
				expect([...tree]).toStrictEqual([...model].sort((a, b) => a[0] - b[0]));
				checkSortedMap(tree);
			};
			for (let k = 0; k <= 128; k++) {
				tree.set(k, k);
				model.set(k, k);
				sync();
			}
			for (let k = 0; k <= 128; k++) {
				expect(tree.delete(k)).toBe(model.delete(k));
				sync();
			}
			for (let op = 0; op < 2000; op++) {
				const kind = rnd() % 5;
				const k = rnd() % 500;
				if (kind === 0) {
					if (!model.has(k)) counts.insert++;
					const v = rnd() % 1000;
					tree.set(k, v);
					model.set(k, v);
				} else if (kind === 1) {
					const removed = model.delete(k);
					if (removed) counts.delete++;
					expect(tree.delete(k)).toBe(removed);
				} else if (kind === 2) {
					counts[model.has(k) ? "hit" : "miss"]++;
					expect(tree.has(k)).toBe(model.has(k));
					expect(tree.get(k)).toBe(model.get(k));
				} else if (kind === 3) {
					expect([...tree.keys()]).toStrictEqual(
						[...model.keys()].sort((a, b) => a - b),
					);
				} else {
					const lo = rnd() % 500;
					const hi = lo + (rnd() % 50);
					const inclusiveEnd = rnd() % 2 === 0;
					counts[inclusiveEnd ? "inclusive" : "exclusive"]++;
					const expected = [...model]
						.filter(
							([key]) => key >= lo && (inclusiveEnd ? key <= hi : key < hi),
						)
						.sort((a, b) => a[0] - b[0]);
					expect(tree.entriesBetween(lo, hi, { inclusiveEnd })).toStrictEqual(
						expected,
					);
				}
				const ordered = [...model].sort((a, b) => a[0] - b[0]);
				const i = (rnd() % (ordered.length + 3)) - 1;
				const expected = ordered.at(i);
				counts[expected === undefined ? "atMiss" : "atHit"]++;
				expect(tree.at(i)).toStrictEqual(expected);
				if (op % 500 === 0) sync();
			}
			expect(tree.size).toBe(model.size);
			sync();
			for (const [kind, count] of Object.entries(counts))
				expect(count, kind).toBeGreaterThan(0);
		},
	);

	it("rejects a comparator that is not a function", () => {
		expect(() => new SortedMap(null, 5 as never)).toThrowError(
			new TypeError("comparator must be a function"),
		);
	});

	it("undefined is a key when the comparator orders it", () => {
		const t = new SortedMap<number | undefined, string>(
			undefined,
			undefinedLast,
		);
		t.set(2, "b");
		t.set(undefined, "u");
		t.set(1, "a");
		const forward = [...t.entries()];
		expect(forward).toHaveLength(3);
		expect([...t]).toEqual(forward);
		expect([...t.entriesDescending()]).toEqual([...forward].reverse());
		expect([...t.keys()]).toContain(undefined);
		expect(t.has(undefined)).toBe(true);
		expect(t.get(undefined)).toBe("u");
		expect(t.entriesBetween(2, undefined)).toEqual([[2, "b"]]);
		expect(t.entriesBetween(2, undefined, { inclusiveEnd: true })).toEqual([
			[2, "b"],
			[undefined, "u"],
		]);
		expect(t.delete(undefined)).toBe(true);
		expect(t.size).toBe(2);
		expect(t.has(undefined)).toBe(false);
		expect(() => new SortedMap<undefined, number>().set(undefined, 1)).toThrow(
			/pass a comparator/,
		);
	});

	it("undefined is the only key", () => {
		const t = new SortedMap<number | undefined, number>(
			undefined,
			undefinedLast,
		);
		t.set(undefined, 1);
		expect([...t]).toEqual([[undefined, 1]]);
		expect([...t.entriesDescending()]).toEqual([[undefined, 1]]);
		expect(t.higher(undefined)).toBeUndefined();
		expect(t.lower(undefined)).toBeUndefined();
	});

	it("iteration terminates when mutated during iteration", () => {
		const t = new SortedMap<number, number>();
		for (let i = 0; i < 200; i++) t.set(i, i);
		let visited = 0;
		for (const [k] of t.entries()) {
			visited++;
			t.delete(k + 1);
			if (k < 200 && k % 3 === 0) t.set(k + 1000, 0);
			t.set(k, k);
			expect(visited).toBeLessThan(10_000);
		}
		checkSortedMap(t);
		let reversed = 0;
		for (const [k] of t.entriesDescending()) {
			reversed++;
			t.delete(k - 1);
			if (k > 0 && k % 5 === 0) t.set(k - 1000, 0);
			expect(reversed).toBeLessThan(10_000);
		}
		checkSortedMap(t);
		for (const k of t.keys()) t.delete(k);
		expect(t.size).toBe(0);
		expect([...t.entries()]).toEqual([]);
	});

	it("clear during iteration ends iteration", () => {
		const t = new SortedMap<number, number>([
			[1, 1],
			[2, 2],
			[3, 3],
		]);
		const seen: number[] = [];
		for (const [k] of t.entries()) {
			seen.push(k);
			t.clear();
		}
		expect(seen).toEqual([1]);
		const back: number[] = [];
		t.set(1, 1);
		t.set(2, 2);
		for (const [k] of t.entriesDescending()) {
			back.push(k);
			t.clear();
		}
		expect(back).toEqual([2]);
	});

	it("borrow and merge keep keys aligned with undefined values", () => {
		const t = new SortedMap<number, string | undefined>();
		const model = new Map<number, string | undefined>();
		const sync = () => {
			expect([...t]).toStrictEqual(
				[...model.entries()].sort((a, b) => a[0] - b[0]),
			);
			checkSortedMap(t);
		};
		for (let k = 0; k < 66; k++) {
			const value = k < 33 ? undefined : `v${k}`;
			t.set(k, value);
			model.set(k, value);
			sync();
		}
		for (const k of [0, 1, 2]) {
			t.delete(k);
			model.delete(k);
			sync();
		}
	});

	it("neighbors around key 0, on one leaf and on a multi-level tree", () => {
		const t = new SortedMap<number, number>([
			[-2, 123],
			[0, 1234],
			[2, 12345],
		]);
		expect(t.lower(0)).toEqual([-2, 123]);
		expect(t.higher(0)).toEqual([2, 12345]);
		expect(t.lower(-2)).toBeUndefined();
		expect(t.higher(2)).toBeUndefined();
		for (let k = -10; k <= 300; k++) t.set(k, 2 * k);
		expect(t.lower(0)).toEqual([-1, -2]);
		expect(t.higher(0)).toEqual([1, 2]);
		expect(t.lower(1000)).toEqual([300, 600]);
		expect(t.higher(-1000)).toEqual([-10, -20]);
		for (let k = -10; k <= 300; k++) {
			expect(t.ceiling(k)?.[0]).toBe(k);
			expect(t.floor(k)?.[0]).toBe(k);
			expect(t.higher(k)?.[0]).toBe(k === 300 ? undefined : k + 1);
			expect(t.lower(k)?.[0]).toBe(k === -10 ? undefined : k - 1);
			expect(t.ceiling(k - 0.5)?.[0]).toBe(k);
			expect(t.floor(k + 0.5)?.[0]).toBe(k);
		}
		const empty = new SortedMap<number, number>();
		expect(empty.lower(0)).toBeUndefined();
		expect(empty.higher(0)).toBeUndefined();
		expect(empty.floor(0)).toBeUndefined();
		expect(empty.ceiling(0)).toBeUndefined();
	});

	it("entries and entriesDescending start at, around and past the given key", () => {
		const t = new SortedMap<number, number>(undefined, (a, b) => a - b);
		t.set(10, 10);
		t.set(20, 20);
		t.set(30, 30);
		expect([...t.entriesDescending(40)].map(([k]) => k)).toEqual([30, 20, 10]);
		expect([...t.entriesDescending(25)].map(([k]) => k)).toEqual([20, 10]);
		expect([...t.entriesDescending(5)].map(([k]) => k)).toEqual([]);
		expect([...t.entries(25)].map(([k]) => k)).toEqual([30]);
		expect([...t.entries(40)].map(([k]) => k)).toEqual([]);
		expect([...t.entries(20)]).toEqual([
			[20, 20],
			[30, 30],
		]);
		expect([...t.entriesDescending(20)]).toEqual([
			[20, 20],
			[10, 10],
		]);
		const big = new SortedMap<number, number>(undefined, (a, b) => a - b);
		for (let k = 0; k <= 498; k += 2) big.set(k, k);
		expect(
			[...big.entriesDescending(1001)].map(([k]) => k).slice(0, 3),
		).toEqual([498, 496, 494]);
		const mid = [...big.entriesDescending(251)].map(([k]) => k);
		expect(mid).toHaveLength(126);
		expect(mid[0]).toBe(250);
		expect([...big.entriesDescending(-1)]).toEqual([]);
		// Every key, so the starts include each leaf's first and last key.
		for (let k = 0; k <= 498; k += 2) {
			expect(big.entries(k).next().value).toEqual([k, k]);
			expect(big.entriesDescending(k).next().value).toEqual([k, k]);
			expect(big.entries(k - 1).next().value).toEqual([k, k]);
			expect(big.entriesDescending(k + 1).next().value).toEqual([k, k]);
		}
	});

	it("a clone keeps its entries when its source loses two levels", () => {
		const t = new SortedMap<number, number>(
			Array.from({ length: 8192 }, (_, i) => [i, 0] as [number, number]),
		);
		t.removeRange(1, 16);
		const c = t.clone();
		t.removeRange(4, Infinity);
		t.set(0, 1);
		expect(c.get(0)).toBe(0);
		expect(c.size).toBe(8177);
		checkSortedMap(t);
		checkSortedMap(c);
	});

	it("clones stay isolated from their source and from each other", () => {
		const t = new SortedMap<number, number>();
		for (let i = 0; i < 512; i++) t.set(i, i);
		for (let i = 0; i < 512; i++) if (i % 4 !== 0) t.delete(i);
		const snapA = [...t];
		const A = t.clone();
		const B = A.clone();
		for (let i = 0; i < 512; i++) if (i % 16 !== 0) t.delete(i);
		for (let i = 0; i < 512; i++) t.set(i, 7);
		expect([...A]).toEqual(snapA);
		expect([...B]).toEqual(snapA);
		for (const k of [...B.keys()]) B.delete(k);
		expect(B.size).toBe(0);
		expect([...A]).toEqual(snapA);
		const empty = new SortedMap<number, number>();
		const c = empty.clone();
		empty.set(1, 1);
		c.set(2, 2);
		expect([...empty]).toEqual([[1, 1]]);
		expect([...c]).toEqual([[2, 2]]);
	});

	it("interleaved inserts and deletes keep the tree valid", () => {
		const t = new SortedMap<number, number>();
		for (let i = 0; i < 4000; i++) {
			t.set(i, i);
			if (t.size > 100 && i % 2 === 0) {
				t.delete(i / 2);
				expect(t.size).toBe(i / 2 + 50);
			}
			if (i % 500 === 0) checkSortedMap(t);
		}
		checkSortedMap(t);
	});

	it("orders string keys as the default comparator does", () => {
		const t = new SortedMap<string, number>();
		const keys = [
			"24e26f0b-3c1a-47f8-a7a1-e8461ddb69ce6",
			"0",
			"1",
			"2",
			"3",
			"4",
			"Cheese",
			"10",
			"11",
			"12",
			"13",
			"15",
			"16",
		];
		for (const k of keys) {
			t.set(k, 1);
			expect(t.has(keys[0])).toBe(true);
		}
		expect([...t.keys()]).toEqual(keys.toSorted());
		checkSortedMap(t);
	});

	it("the default comparator orders numbers and bigints together and asks for a comparator otherwise", () => {
		const numeric = new SortedMap<number | bigint, string>([
			[2n, "two"],
			[1.5, "one and a half"],
			[-Infinity, "low"],
			[2 ** 53, "big"],
			[2n ** 53n + 1n, "bigger"],
		]);
		expect([...numeric.keys()]).toEqual([
			-Infinity,
			1.5,
			2n,
			2 ** 53,
			2n ** 53n + 1n,
		]);
		numeric.set(2, "number two");
		expect(numeric.size).toBe(5);
		expect(numeric.get(2n)).toBe("number two");
		const before = [...numeric];
		for (const key of [
			"1",
			{},
			null,
			undefined,
			true,
			Symbol("s"),
			new Date(0),
		]) {
			expect(() => numeric.set(key as never, "x")).toThrow(TypeError);
		}
		expect(() => numeric.set(Number.NaN, "x")).toThrow(RangeError);
		expect([...numeric]).toEqual(before);
		checkSortedMap(numeric);
	});

	it("stores a -0 key as +0, as Map does", () => {
		const m = new SortedMap([[-0, "a"]]);
		expect(Object.is(m.firstKey(), 0)).toBe(true);
		m.set(-0, "b");
		expect(Object.is([...m.keys()][0], 0)).toBe(true);
		expect(m.get(0)).toBe("b");
		expect(m.size).toBe(1);
	});

	it("matches a Map model through range removals, range reads and clones", () => {
		for (const seed of [8, 16, 32]) {
			interface Snap {
				tree: SortedMap<number, number>;
				map: Map<number, number>;
			}
			const snaps: Snap[] = [];
			let cur = new SortedMap<number, number>();
			let model = new Map<number, number>();
			const rnd = seededRandom(seed * 999 + 13);
			const counts = {
				insert: 0,
				delete: 0,
				hit: 0,
				miss: 0,
				removeInclusive: 0,
				removeExclusive: 0,
				readInclusive: 0,
				readExclusive: 0,
			};
			for (let op = 0; op < 20_000; op++) {
				const kind = rnd() % 6;
				const k = rnd() % 600;
				if (kind === 0) {
					if (!model.has(k)) counts.insert++;
					const v = rnd() % 1000;
					cur.set(k, v);
					model.set(k, v);
				} else if (kind === 1) {
					const removed = model.delete(k);
					if (removed) counts.delete++;
					expect(cur.delete(k)).toBe(removed);
				} else if (kind === 2) {
					const lo = rnd() % 600;
					const hi = lo + (rnd() % 40);
					const incl = rnd() % 2 === 0;
					counts[incl ? "removeInclusive" : "removeExclusive"]++;
					let removed = 0;
					for (const key of [...model.keys()]) {
						const inRange = incl
							? key >= lo && key <= hi
							: key >= lo && key < hi;
						if (inRange) {
							model.delete(key);
							removed++;
						}
					}
					expect(cur.removeRange(lo, hi, { inclusiveEnd: incl })).toBe(removed);
				} else if (kind === 3) {
					const lo = rnd() % 600;
					const hi = lo + (rnd() % 40);
					const incl = rnd() % 2 === 0;
					counts[incl ? "readInclusive" : "readExclusive"]++;
					const fromTree = cur.entriesBetween(lo, hi, { inclusiveEnd: incl });
					const fromMap = [...model.entries()]
						.filter(([key]) =>
							incl ? key >= lo && key <= hi : key >= lo && key < hi,
						)
						.sort((a, b) => a[0] - b[0]);
					expect(fromTree).toStrictEqual(fromMap);
				} else if (kind === 4) {
					snaps.push({ tree: cur.clone(), map: new Map(model) });
					const pick = snaps[rnd() % snaps.length];
					cur = pick.tree;
					model = pick.map;
				} else {
					counts[model.has(k) ? "hit" : "miss"]++;
					expect(cur.get(k)).toBe(model.get(k));
				}
				if (op % 500 === 0) checkSortedMap(cur);
			}
			for (const [kind, count] of Object.entries(counts))
				expect(count, kind).toBeGreaterThan(0);
			for (const s of snaps) {
				expect([...s.tree]).toStrictEqual(
					[...s.map.entries()].sort((a, b) => a[0] - b[0]),
				);
				checkSortedMap(s.tree);
			}
		}
	});

	it("at answers by position with Array.prototype.at rules", () => {
		const t = new SortedMap<number, number>();
		for (let k = 0; k <= 998; k += 2) t.set(k, k);
		expect(t.at(0)?.[0]).toBe(0);
		expect(t.at(499)?.[0]).toBe(998);
		expect(t.at(500)).toBeUndefined();
		expect(t.at(-1)?.[0]).toBe(998);
		expect(t.at(-500)?.[0]).toBe(0);
		expect(t.at(-501)).toBeUndefined();
		expect(t.at(1.9)?.[0]).toBe(2);
		expect(t.at(Number.NaN)?.[0]).toBe(0);
		t.delete(0);
		expect(t.at(0)?.[0]).toBe(2);
		const c = t.clone();
		t.delete(2);
		expect(c.at(0)?.[0]).toBe(2);
		expect(new SortedMap().at(0)).toBeUndefined();
		const sm = new SortedMap([
			[2, "b"],
			[1, "a"],
		]);
		expect(sm.at(0)).toEqual([1, "a"]);
	});

	it("removeRange and updateRange leave the map as it was when they throw", () => {
		const cmp = (a: number, b: number) => {
			if (a === 13 || b === 13) return Number.NaN;
			return a - b;
		};
		const t = new SortedMap<number, number>(undefined, cmp);
		for (let i = 0; i < 10; i++) t.set(i, i);
		const before = [...t];
		expect(() => t.removeRange(0, 13, { inclusiveEnd: true })).toThrow(
			TypeError,
		);
		expect([...t]).toEqual(before);
		expect(() =>
			t.updateRange(
				0,
				100,
				(_, k) => {
					if (k === 5) throw new Error("x");
					return { replace: 0 };
				},
				{ inclusiveEnd: true },
			),
		).toThrow("x");
		expect([...t]).toEqual(before);
	});

	it.each([false, true])(
		"leaves the map and its clone untouched at every failed comparison (inclusiveEnd=%s)",
		(inclusiveEnd) => {
			const before = Array.from({ length: 257 }, (_, i): [number, number] => [
				i,
				-i,
			]);
			let onCompare: (() => void) | undefined;
			const map = new SortedMap(before, (a, b) => {
				onCompare?.();
				return a - b;
			});
			const shared = map.clone();
			const probe = map.clone();
			const options = { inclusiveEnd };
			const sizes: number[] = [];
			onCompare = () => sizes.push(probe.size);
			expect(probe.removeRange(10, 240, options)).toBe(
				inclusiveEnd ? 231 : 230,
			);
			expect(sizes.length).toBeGreaterThan(1);
			expect(new Set(sizes)).toEqual(new Set([before.length]));

			const failure = new Error("comparator failed");
			for (let at = 1; at <= sizes.length; at++) {
				let calls = 0;
				onCompare = () => {
					if (++calls === at) throw failure;
				};
				expect(() => map.removeRange(10, 240, options)).toThrow(failure);
				onCompare = undefined;
				expect(map.size).toBe(before.length);
				expect([...map]).toEqual(before);
				expect([...shared]).toEqual(before);
				checkSortedMap(map);
				checkSortedMap(shared);
			}
		},
	);

	it("aborts removeRange when the comparator clears the map", () => {
		const entries: [number, string][] = [
			[1, "a"],
			[2, "b"],
			[3, "c"],
		];
		let removing = false;
		const map = new SortedMap(entries, (a, b) => {
			if (removing && a === 2 && b === 3) {
				removing = false;
				map.clear();
			}
			return a - b;
		});
		const copy = map.clone();
		removing = true;
		expect(() => map.removeRange(1, 3)).toThrow(TypeError);
		expect(map.size).toBe(0);
		expect([...map]).toEqual([]);
		expect([...map.set(4, "d")]).toEqual([[4, "d"]]);
		expect([...copy]).toEqual(entries);
	});

	it.each([false, true])(
		"stops before reading a stale boundary key (inclusiveEnd=%s)",
		(inclusiveEnd) => {
			let removing = false;
			const map = new SortedMap(
				[
					[1, 1],
					[2, 2],
					[3, 3],
				],
				(a, b) => {
					if (a === undefined) throw new RangeError("stale key");
					if (removing && a === 2 && b === 3) {
						removing = false;
						map.delete(2);
						map.delete(3);
					}
					return a - b;
				},
			);
			removing = true;
			expect(() =>
				inclusiveEnd
					? map.removeRange(1, 3, { inclusiveEnd })
					: map.removeRange(3, 4),
			).toThrow(TypeError);
			expect([...map]).toEqual([[1, 1]]);
		},
	);

	it("aborts removeRange when the comparator only replaces a value", () => {
		let removing = false;
		const map = new SortedMap(
			[
				[1, "a"],
				[2, "b"],
				[3, "c"],
			],
			(a, b) => {
				if (removing && a === 1 && b === 3) {
					removing = false;
					map.set(2, "updated");
				}
				return a - b;
			},
		);
		removing = true;
		expect(() => map.removeRange(1, 3)).toThrow(TypeError);
		expect(map.size).toBe(3);
		expect([...map]).toEqual([
			[1, "a"],
			[2, "updated"],
			[3, "c"],
		]);
	});

	it("updateRange restores the size when update throws after removing entries", () => {
		const t = new SortedMap([
			[0, "a"],
			[1, "b"],
			[2, "c"],
		]);
		expect(() =>
			t.updateRange(0, 3, (_, k) => {
				if (k === 2) throw new Error("x");
				return { remove: true };
			}),
		).toThrow("x");
		expect(t.size).toBe(3);
		expect([...t]).toEqual([
			[0, "a"],
			[1, "b"],
			[2, "c"],
		]);
		checkSortedMap(t);
	});

	it("an iterator opened inside a failed updateRange walks the restored map", () => {
		const t = new SortedMap([
			[0, 0],
			[1, 1],
			[2, 2],
		]);
		let inner: IteratorObject<[number, number]> | undefined;
		expect(() =>
			t.updateRange(0, 3, (_, k, map) => {
				if (k === 2) {
					inner = map.entries();
					inner.next();
					throw new Error("x");
				}
				return { replace: 9 };
			}),
		).toThrow("x");
		expect(inner === undefined ? undefined : [...inner]).toEqual([
			[1, 1],
			[2, 2],
		]);
	});

	it("updateRange passes value, key and the map, in key order", () => {
		const t = new SortedMap([
			[2, "b"],
			[1, "a"],
			[3, "c"],
		]);
		const seen: [string, number, unknown][] = [];
		t.updateRange(1, 4, (value, key, map) => {
			seen.push([value, key, map]);
			return key === 2 ? { remove: true } : null;
		});
		expect(seen).toEqual([
			["a", 1, t],
			["b", 2, t],
			["c", 3, t],
		]);
		expect(seen.every(([, , map]) => map === t)).toBe(true);
	});

	it("updateRange ends after the entry whose update says stop", () => {
		const tenKeys = () =>
			new SortedMap<number, number>(
				Array.from({ length: 10 }, (_, i) => [i, i] as [number, number]),
			);

		const stopOnly = tenKeys();
		expect(
			stopOnly.updateRange(0, 10, (_, k) => (k === 3 ? { stop: true } : null)),
		).toBe(4);
		expect([...stopOnly.keys()]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

		const replaceAndStop = tenKeys();
		expect(
			replaceAndStop.updateRange(0, 10, () => ({ replace: 9, stop: true })),
		).toBe(1);
		expect([...replaceAndStop.values()]).toEqual([
			9, 1, 2, 3, 4, 5, 6, 7, 8, 9,
		]);

		const removeAndStop = tenKeys();
		expect(
			removeAndStop.updateRange(0, 10, () => ({ remove: true, stop: true })),
		).toBe(1);
		expect([...removeAndStop.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
	});

	it("updateRange and removeRange leave a key at the exclusive end alone", () => {
		const pairs: [number, string][] = [
			[1, "a"],
			[2, "b"],
		];

		const updated = new SortedMap(pairs);
		expect(updated.updateRange(1, 2, () => ({ replace: "x" }))).toBe(1);
		expect([...updated]).toEqual([
			[1, "x"],
			[2, "b"],
		]);

		const removed = new SortedMap(pairs);
		expect(removed.updateRange(1, 2, () => ({ remove: true }))).toBe(1);
		expect([...removed]).toEqual([[2, "b"]]);

		const ranged = new SortedMap(pairs);
		expect(ranged.removeRange(1, 2)).toBe(1);
		expect([...ranged]).toEqual([[2, "b"]]);
	});

	it("removeRange ignores a limit passed with its options", () => {
		const t = new SortedMap([
			[1, 1],
			[2, 2],
			[3, 3],
		]);
		const paging = {
			inclusiveEnd: true,
			get limit(): never {
				throw new Error("unexpected limit read");
			},
		};

		expect(t.removeRange(1, 3, paging)).toBe(3);
		expect(t.size).toBe(0);
		expect(t.removeRange(1, 3, { limit: -1 } as never)).toBe(0);
	});

	it("runs inherited removeRange independently of delete and updateRange overrides", () => {
		class CustomDelete extends SortedMap<number, number> {
			override delete(): boolean {
				throw new Error("custom delete");
			}
		}
		class CustomUpdate extends SortedMap<number, number> {
			override updateRange(): number {
				throw new Error("custom update");
			}
		}
		for (const MapClass of [CustomDelete, CustomUpdate]) {
			const map = new MapClass([
				[1, 1],
				[2, 2],
				[3, 3],
			]);
			expect(map.removeRange(1, 3)).toBe(2);
			expect([...map]).toEqual([[3, 3]]);
		}
	});

	it("bounds comparisons for large spans and collapses a root with two surviving keys", () => {
		const size = 8192;
		const data = Array.from({ length: size }, (_, i): [number, number] => [
			i,
			i + 1,
		]);
		let calls = 0;
		const original = new SortedMap(data, (a, b) => {
			calls++;
			return a - b;
		});
		const map = original.clone();
		calls = 0;
		expect(map.removeRange(1, size - 1)).toBe(size - 2);
		expect(calls).toBeLessThan(80);
		expect([...map]).toEqual([data[0], data[size - 1]]);
		checkSortedMap(map);
		map.set(2, 3);
		expect(map.delete(0)).toBe(true);
		expect(map.at(map.rank(2))).toEqual([2, 3]);
		checkSortedMap(map);
		expect([...original]).toEqual(data);
		checkSortedMap(original);
	});

	it("keeps multi-level trees and clones valid through repeated random range removals", () => {
		const size = 8320;
		const entries = Array.from(
			{ length: size },
			(_, i): [number, number | undefined] => [
				2 * i,
				i % 2 === 0 ? undefined : i,
			],
		);
		const source = new SortedMap(entries);
		const random = seededRandom(31080);
		for (let run = 0; run < 12; run++) {
			const map = source.clone();
			let expected = entries;
			for (let op = 0; op < 6; op++) {
				const lo = (random() % (2 * size)) - 100;
				const hi = lo + (random() % (op % 2 === 0 ? 180 : size));
				const inclusiveEnd = random() % 2 === 0;
				const snapshot = map.clone();
				const before = expected;
				expected = before.filter(
					([key]) => key < lo || key > hi || (key === hi && !inclusiveEnd),
				);
				expect(map.removeRange(lo, hi, { inclusiveEnd })).toBe(
					before.length - expected.length,
				);
				deepStrictEqual([...map], expected);
				const rank = expected.findIndex(([key]) => key >= lo);
				expect(map.rank(lo)).toBe(rank < 0 ? expected.length : rank);
				expect(map.at(map.rank(lo))).toEqual(
					rank < 0 ? undefined : expected[rank],
				);
				deepStrictEqual([...snapshot], before);
				checkSortedMap(map);
				checkSortedMap(snapshot);
			}
		}
		expect([...source]).toEqual(entries);
		checkSortedMap(source);
	});

	it("resumes live range iterators across a removed subtree in either direction", () => {
		const data = Array.from({ length: 8192 }, (_, i): [number, number] => [
			i,
			i,
		]);
		const map = new SortedMap(data);
		const forward = map.range(100, 8001);
		const reverse = map.range(100, 8001, { reverse: true });
		expect(forward.next().value).toEqual([100, 100]);
		expect(reverse.next().value).toEqual([8000, 8000]);
		expect(map.removeRange(99, 8001)).toBe(7902);
		map.set(101, -1).set(7999, -2);
		expect(forward.toArray()).toEqual([
			[101, -1],
			[7999, -2],
		]);
		expect(reverse.toArray()).toEqual([
			[7999, -2],
			[101, -1],
		]);
		checkSortedMap(map);
	});

	it("bulk load compares sorted input in linear time, and the last duplicate wins", () => {
		let calls = 0;
		const cmp = (a: number, b: number) => {
			calls++;
			return a - b;
		};
		const sorted = Array.from(
			{ length: 10_000 },
			(_, i) => [i, i] as [number, number],
		);
		calls = 0;
		const t = new SortedMap(sorted, cmp);
		// one self-compare per key, one compare per adjacent pair
		expect(calls).toBe(19_999);
		checkSortedMap(t);
		const u = new SortedMap([
			[2, "a"],
			[1, "x"],
			[2, "b"],
		]);
		expect([...u]).toEqual([
			[1, "x"],
			[2, "b"],
		]);
		const adjacentDuplicates = new SortedMap([
			[1, "a"],
			[1, "b"],
		]);
		expect([...adjacentDuplicates]).toEqual([[1, "b"]]);
		const nothing = new SortedMap<number, string>([]);
		nothing.set(1, "a");
		expect([...nothing]).toEqual([[1, "a"]]);
	});

	it.each([false, true])(
		"iteration under mutation fuzz (reverse: %s)",
		(reverse) => {
			const rnd = seededRandom(7);
			const t = new SortedMap<number, number>();
			const model = new Map<number, number>();
			for (let i = 0; i < 100; i++) {
				t.set(i, i);
				model.set(i, i);
			}
			const counts = { insert: 0, delete: 0, hit: 0, miss: 0, clear: 0 };
			let last: number | undefined;
			const iter = reverse ? t.entriesDescending() : t.entries();
			for (let step = 0; step < 200; step++) {
				const ordered = [...model].sort((a, b) =>
					reverse ? b[0] - a[0] : a[0] - b[0],
				);
				const expected = ordered.find(
					([key]) => last === undefined || (reverse ? key < last : key > last),
				);
				const next = iter.next();
				expect(next.value).toStrictEqual(expected);
				expect(next.done).toBe(expected === undefined);
				if (next.done) break;
				last = next.value[0];
				const op = rnd() % 5;
				const key = (rnd() % 200) - 50;
				if (op === 0) {
					if (!model.has(key)) counts.insert++;
					t.set(key, step);
					model.set(key, step);
				} else if (op === 1) {
					const victim = ordered[rnd() % ordered.length][0];
					expect(t.delete(victim)).toBe(model.delete(victim));
					counts.delete++;
				} else if (op === 2) {
					counts[model.has(key) ? "hit" : "miss"]++;
					expect(t.get(key)).toBe(model.get(key));
				} else if (
					op === 3 &&
					step > 20 &&
					counts.insert &&
					counts.delete &&
					counts.hit &&
					counts.miss
				) {
					t.clear();
					model.clear();
					counts.clear++;
				}
				expect([...t]).toStrictEqual([...model].sort((a, b) => a[0] - b[0]));
			}
			for (const [kind, count] of Object.entries(counts))
				expect(count, kind).toBeGreaterThan(0);
			expect([...t]).toStrictEqual([...model].sort((a, b) => a[0] - b[0]));
			checkSortedMap(t);
		},
	);

	it("key-object replacement refreshes separators", () => {
		interface K {
			id: number;
			tag?: string;
		}
		const t = new SortedMap<K, string>(undefined, (a, b) => a.id - b.id);
		for (let id = 0; id < 132; id++) t.set({ id }, "v");
		for (const id of [31, 32, 131]) {
			t.set({ id, tag: "new" }, "x");
			checkSortedMap(t);
			expect([...t.keys()][id]?.tag).toBe("new");
		}
	});

	it("rejects a comparator that does not return 0 for a key against itself", () => {
		for (const cmp of [neverEqual, selfLess]) {
			expect(() => new SortedMap([[1, "a"]], cmp)).toThrow(SELF_COMPARE_ERROR);
			const t = new SortedMap<number, string>(undefined, cmp);
			expect(() => t.set(1, "a")).toThrow(SELF_COMPARE_ERROR);
			expect(t.size).toBe(0);
		}
	});

	it("rejects a key the comparator cannot order before it enters an empty tree", () => {
		const subtract = (a: unknown, b: unknown) => Number(a) - Number(b);
		const t = new SortedMap<unknown, number>(undefined, subtract);

		for (const bad of [Number.NaN, Infinity, undefined]) {
			expect(() => t.set(bad, 1)).toThrow(FINITE_ERROR);
			expect(() => new SortedMap([[bad, 1]], subtract)).toThrow(FINITE_ERROR);
		}

		expect(t.size).toBe(0);
		t.set(1, 1);
		expect([...t]).toEqual([[1, 1]]);
	});

	it("rejects items that are not entries, as native Map does", () => {
		expect(() => new SortedMap(JSON.parse("[1,2,3]") as never)).toThrow(
			ENTRY_ERROR,
		);
		expect(() => new SortedMap(JSON.parse('["ab","cd"]') as never)).toThrow(
			ENTRY_ERROR,
		);
		expect(() => new SortedMap("hey" as never)).toThrow(ENTRY_ERROR);
		expect(() => new SortedMap([null] as never)).toThrow(ENTRY_ERROR);
		expect([...new SortedMap([[1]] as never)]).toEqual([[1, undefined]]);
	});

	it("treats null entries as none, as native Map does", () => {
		expect(new SortedMap(null).size).toBe(0);
	});

	it("shallow clones keep the subclass and comparator", () => {
		class Tree extends SortedMap<number, string> {}
		const pairs = Array.from(
			{ length: 128 },
			(_, i) => [i, String(i)] as [number, string],
		);
		const t = new Tree(pairs, (a, b) => b - a);

		const copy = t.clone();
		expect(copy).toBeInstanceOf(Tree);
		checkSortedMap(copy);
		expect([...copy]).toEqual([...t]);
		for (let i = 128; i < 192; i++) copy.set(i, String(i));
		checkSortedMap(copy);
		expect([...copy.keys()].slice(0, 3)).toEqual([191, 190, 189]);
		expect(t.size).toBe(128);
	});

	it("clone throws TypeError when a subclass constructor does not pass its arguments on", () => {
		class Reordered extends SortedMap<number, number> {
			constructor(
				entries?: Iterable<readonly [number, number]> | null,
				options?: { compare?: (a: number, b: number) => number },
			) {
				super(entries, options?.compare);
			}
		}
		const pairs = Array.from(
			{ length: 100 },
			(_, i) => [i, i] as [number, number],
		);
		const source = new Reordered(pairs, { compare: (a, b) => b - a });
		expect(() => source.clone()).toThrow(TypeError);
		expect(source.get(5)).toBe(5);
		checkSortedMap(source);
	});

	it("iteration sees a value replaced in a leaf shared with a clone", () => {
		const map = new SortedMap([
			[1, "old"],
			[2, "old"],
			[3, "old"],
		]);
		map.clone();
		const seen: [number, string][] = [];
		for (const [k, v] of map) {
			seen.push([k, v]);
			if (k === 1) map.set(2, "new");
		}
		expect(seen).toEqual([
			[1, "old"],
			[2, "new"],
			[3, "old"],
		]);
	});

	it("at and clone do not compare keys", () => {
		let compares = 0;
		const t = new SortedMap<number, number>(
			[
				[1, 1],
				[2, 2],
			],
			(a, b) => {
				compares++;
				return a - b;
			},
		);
		compares = 0;

		t.at(1);
		t.clone();

		expect(compares).toBe(0);
	});

	it("updateRange acts on a truthy remove only", () => {
		const t = new SortedMap<number, number>([
			[0, 0],
			[1, 1],
			[2, 2],
		]);

		t.updateRange(0, 3, (_, k) =>
			k === 1 ? ({ remove: false } as never) : undefined,
		);
		expect([...t.keys()]).toEqual([0, 1, 2]);

		t.updateRange(0, 3, () => ({ replace: 9, remove: false }) as never);
		expect([...t.values()]).toEqual([9, 9, 9]);

		expect(() =>
			t.updateRange(0, 3, () => ({ replace: 1, remove: true }) as never),
		).toThrow("an update cannot both replace and remove");
		expect([...t.values()]).toEqual([9, 9, 9]);
	});

	it("updateRange leaves an entry alone on null or undefined", () => {
		const t = new SortedMap([
			[1, "one"],
			[2, "two"],
		]);

		expect(t.updateRange(1, 2, () => null, { inclusiveEnd: true })).toBe(2);
		expect(t.updateRange(1, 2, () => undefined, { inclusiveEnd: true })).toBe(
			2,
		);
		expect([...t]).toEqual([
			[1, "one"],
			[2, "two"],
		]);
	});

	it("updateRange names the contract when update returns a primitive", () => {
		const t = new SortedMap<number, number>([[0, 0]]);

		for (const primitive of [0, "x", true]) {
			expect(() => t.updateRange(0, 1, () => primitive as never)).toThrow(
				"update must return an object, null or undefined",
			);
		}
		expect([...t]).toEqual([[0, 0]]);
	});

	it("updateRange rejects an object with none of replace, remove and stop", () => {
		const t = new SortedMap([
			[1, 1],
			[2, 2],
		]);
		const error = "update must return { replace }, { remove } or { stop }";

		expect(() => t.updateRange(1, 3, () => ({}) as never)).toThrow(TypeError);
		expect(() =>
			t.updateRange(1, 3, () => ({ delete: true }) as never),
		).toThrow(error);
		expect(() =>
			t.updateRange(1, 3, (async (v: number) => ({ replace: v + 1 })) as never),
		).toThrow(error);
		expect([...t]).toEqual([
			[1, 1],
			[2, 2],
		]);
	});

	it("rejects options that are not objects", () => {
		const t = new SortedMap([
			[1, 1],
			[2, 2],
			[3, 3],
		]);
		const error = "options must be an object";

		expect(() => t.entriesBetween(1, 3, true as never)).toThrow(error);
		expect(() => t.removeRange(1, 3, true as never)).toThrow(error);
		expect(() => t.updateRange(1, 3, () => undefined, true as never)).toThrow(
			error,
		);

		expect(t.size).toBe(3);
	});

	it("an explicit undefined start means omitted, even with an undefined key", () => {
		const numbers = new SortedMap([
			[1, "a"],
			[2, "b"],
		]);
		const undefinedFirst = new SortedMap<number | undefined, string>(
			[
				[1, "a"],
				[undefined, "u"],
			],
			(a, b) => (a ?? -1) - (b ?? -1),
		);
		const withUndefinedLast = new SortedMap<number | undefined, string>(
			[
				[1, "a"],
				[undefined, "u"],
			],
			undefinedLast,
		);

		expect([...numbers.entries(undefined)]).toEqual([...numbers]);
		expect([...withUndefinedLast.entries(undefined)]).toEqual([
			[1, "a"],
			[undefined, "u"],
		]);
		expect([...undefinedFirst.entriesDescending(undefined)]).toEqual([
			[1, "a"],
			[undefined, "u"],
		]);
	});

	it("keeps values aligned when a leaf of undefined values merges with its sibling", () => {
		const tree = new SortedMap<number, string | undefined>();
		for (let i = 0; i < 64; i++) {
			tree.set(i, undefined);
		}
		tree.set(64, "last");
		tree.delete(0);
		tree.delete(1);
		expect([...tree]).toStrictEqual([
			...Array.from({ length: 62 }, (_, i) => [i + 2, undefined]),
			[64, "last"],
		]);
		checkSortedMap(tree);
	});

	it("entries survives keys removed while it runs", () => {
		const tree = new SortedMap<number, number>();
		for (let i = 0; i < 80; i++) {
			tree.set(i, i);
		}
		const entries = tree.entries(33);
		entries.next();
		tree.removeRange(0, 15, { inclusiveEnd: true });
		tree.removeRange(0, 80, { inclusiveEnd: true });
		expect([...entries]).toEqual([]);
	});

	it("entriesDescending survives keys removed while it runs", () => {
		const lower = new SortedMap<number, number>();
		for (let i = 0; i < 192; i++) {
			lower.set(i, i);
		}
		const lowerSeen: number[] = [];
		for (const [key] of lower.entriesDescending()) {
			lowerSeen.push(key);
			lower.removeRange(0, key, { inclusiveEnd: true });
		}
		expect(lowerSeen).toEqual([191]);

		const next = new SortedMap([
			[1, "a"],
			[2, "b"],
			[3, "c"],
			[4, "d"],
		]);
		const nextSeen: number[] = [];
		for (const [key] of next.entriesDescending()) {
			nextSeen.push(key);
			next.delete(key);
			next.delete(key - 1);
		}
		expect(nextSeen).toEqual([4, 2]);
	});

	it("removes a NaN key that the comparator orders", () => {
		const nanFirst = (x: number, y: number) => {
			if (Number.isNaN(x)) return Number.isNaN(y) ? 0 : -1;
			return Number.isNaN(y) ? 1 : x - y;
		};
		const tree = new SortedMap<number, string>(undefined, nanFirst);
		tree.set(Number.NaN, "nan");
		tree.set(1, "one");
		expect(tree.delete(Number.NaN)).toBe(true);
		expect(tree.size).toBe(1);
		expect([...tree.keys()]).toEqual([1]);

		tree.set(Number.NaN, "nan");
		expect(tree.removeRange(Number.NaN, 5, { inclusiveEnd: true })).toBe(2);
		expect(tree.size).toBe(0);
	});

	it("updateRange stores falsy values", () => {
		for (const value of [0, "", false, null, undefined]) {
			const tree = new SortedMap<number, unknown>([[1, "old"]]);
			tree.updateRange(1, 1, () => ({ replace: value }), {
				inclusiveEnd: true,
			});
			expect([...tree]).toStrictEqual([[1, value]]);
		}
	});

	it("entriesBetween stops at the limit", () => {
		const tree = new SortedMap<number, number>();
		for (let i = 0; i < 160; i++) {
			tree.set(i, i);
		}
		const keys = (limit: number) =>
			tree
				.entriesBetween(0, 159, { inclusiveEnd: true, limit })
				.map(([key]) => key);
		expect(
			tree.entriesBetween(0, 159, { inclusiveEnd: true, limit: 2 }),
		).toEqual([
			[0, 0],
			[1, 1],
		]);
		expect(keys(3)).toEqual([0, 1, 2]);
		expect(keys(0)).toEqual([]);
		expect(keys(160)).toHaveLength(160);
		expect(keys(200)).toHaveLength(160);
		expect(keys(Infinity)).toHaveLength(160);
		for (const limit of [-1, 1.5, Number.NaN]) {
			expect(() => keys(limit)).toThrowError(
				new RangeError("limit must be a non-negative integer or Infinity"),
			);
		}
		for (const limit of ["3", null, 3n]) {
			expect(() => keys(limit as never)).toThrowError(
				new TypeError("limit must be a number"),
			);
		}
	});

	it("reversed bounds give an empty range without Iterator.from", () => {
		const tree = new SortedMap<number, number>();
		for (let i = 0; i < 10; i++) {
			tree.set(i, i);
		}
		const from = Object.getOwnPropertyDescriptor(globalThis.Iterator, "from");
		try {
			Reflect.deleteProperty(globalThis.Iterator, "from");
			expect(tree.entriesBetween(5, 2, { inclusiveEnd: true })).toEqual([]);
			expect(
				tree.updateRange(5, 2, () => ({ remove: true }), {
					inclusiveEnd: true,
				}),
			).toBe(0);
			expect(tree.removeRange(5, 2, { inclusiveEnd: true })).toBe(0);
			expect(tree.range(2, 5, { limit: 0 }).toArray()).toEqual([]);
		} finally {
			if (from) Object.defineProperty(globalThis.Iterator, "from", from);
		}
	});

	it("iterates an undefined key in comparator order", () => {
		const tree = new SortedMap<number | undefined, string>(
			undefined,
			(x, y) => (x ?? -1) - (y ?? -1),
		);
		tree.set(1, "one");
		tree.set(undefined, "none");
		expect([...tree]).toStrictEqual([
			[undefined, "none"],
			[1, "one"],
		]);
		expect([...new SortedMap([[undefined, "only"]], () => 0)]).toStrictEqual([
			[undefined, "only"],
		]);
	});

	it("entriesDescending starts at the last key when that key is undefined", () => {
		const tree = new SortedMap<number | undefined, number | undefined>(
			undefined,
			(x, y) => (x ?? 1000) - (y ?? 1000),
		);
		const keys = [...Array(160).keys(), undefined];
		for (const key of keys) {
			tree.set(key, key);
		}
		expect([...tree.entriesDescending()].map(([key]) => key)).toStrictEqual(
			keys.toReversed(),
		);
		expect([
			...new SortedMap([[undefined, "only"]], () => 0).entriesDescending(),
		]).toStrictEqual([[undefined, "only"]]);
	});

	it("lastKey returns the key object set last", () => {
		const tree = new SortedMap<{ id: number }, number | string>(
			undefined,
			(x, y) => x.id - y.id,
		);
		for (let id = 0; id < 160; id++) {
			tree.set({ id }, id);
		}
		const replacement = { id: 159 };
		tree.set(replacement, "new");
		expect(tree.lastKey()).toBe(replacement);
	});

	it("rank counts the keys before a key, present or not", () => {
		const tree = new SortedMap<number, number>();
		const keys: number[] = [];
		for (let k = 0; k < 600; k += 3) {
			tree.set(k, k);
			keys.push(k);
		}
		for (let probe = -2; probe < 605; probe++) {
			const expected = keys.filter((k) => k < probe).length;
			expect(tree.rank(probe)).toBe(expected);
			if (tree.has(probe)) expect(tree.at(tree.rank(probe))?.[0]).toBe(probe);
		}
		expect(new SortedMap().rank(1)).toBe(0);
		const copy = tree.clone();
		copy.delete(0);
		expect(copy.rank(3)).toBe(0);
		expect(tree.rank(3)).toBe(1);
	});

	it("iterates like a Map, in key order", () => {
		const map = new SortedMap([
			["b", 2],
			["a", 1],
		]);
		expect([...map]).toEqual([
			["a", 1],
			["b", 2],
		]);
		const seen: unknown[] = [];
		map.forEach(function (this: unknown, value, key, m) {
			seen.push([value, key, m === map, this]);
		}, "ctx");
		expect(seen).toEqual([
			[1, "a", true, "ctx"],
			[2, "b", true, "ctx"],
		]);
		expect(new Map(map)).toEqual(
			new Map([
				["a", 1],
				["b", 2],
			]),
		);
		expect(Object.prototype.toString.call(map)).toBe("[object SortedMap]");
		expect(Reflect.ownKeys(map)).toEqual([]);
	});

	it("accepts readonly entries, as Map does", () => {
		const entries: ReadonlyArray<readonly [number, string]> = [[1, "a"]];
		expect([...new SortedMap(entries)]).toEqual([[1, "a"]]);
	});
});
