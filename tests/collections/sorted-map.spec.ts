import { describe, expect, expectTypeOf, it } from "vitest";
import { SortedMap } from "../../src/collections/index.ts";
import { undefinedLast } from "../undefinedLast.ts";

const pairs = [
	[1, "a"],
	[2, "b"],
	[3, "c"],
] as const;
const makeMap = () => new SortedMap<number, string>(pairs);

function checkMapTypes() {
	const map = new SortedMap(pairs);
	expectTypeOf(map).toEqualTypeOf<SortedMap<1 | 2 | 3, "a" | "b" | "c">>();
	expectTypeOf(map.get(1)).toEqualTypeOf<"a" | "b" | "c" | undefined>();
	const copy = makeMap().clone().set(4, "d");
	expectTypeOf(copy).toEqualTypeOf<SortedMap<number, string>>();
	expectTypeOf(copy.at(0)).toEqualTypeOf<[number, string] | undefined>();
	expectTypeOf(copy.firstKey()).toEqualTypeOf<number | undefined>();
	expectTypeOf(copy.entries(1)).toEqualTypeOf<
		IteratorObject<[number, string]>
	>();
	expectTypeOf(copy.range(1, 3, { reverse: true })).toEqualTypeOf<
		IteratorObject<[number, string]>
	>();
	expectTypeOf(copy.entriesBetween(1, 3, { limit: 1 })).toEqualTypeOf<
		[number, string][]
	>();
}
void checkMapTypes;

describe("SortedMap", () => {
	it("constructs from iterable entry sources and keeps the last duplicate", () => {
		const sources: [
			string,
			Iterable<readonly [number, string]> | null | undefined,
			[number, string][],
		][] = [
			["undefined", undefined, []],
			["null", null, []],
			["empty array", [], []],
			[
				"unsorted Array",
				[
					[2, "b"],
					[1, "a"],
				],
				[
					[1, "a"],
					[2, "b"],
				],
			],
			[
				"Map",
				new Map([
					[2, "b"],
					[1, "a"],
				]),
				[
					[1, "a"],
					[2, "b"],
				],
			],
			[
				"Set of pairs",
				new Set<[number, string]>([
					[2, "b"],
					[1, "a"],
				]),
				[
					[1, "a"],
					[2, "b"],
				],
			],
			[
				"generator",
				(function* () {
					yield [2, "b"] as const;
					yield [1, "a"] as const;
				})(),
				[
					[1, "a"],
					[2, "b"],
				],
			],
		];
		for (const [label, entries, expected] of sources) {
			const map = new SortedMap(entries);
			expect(map.size, label).toBe(expected.length);
			expect([...map], label).toEqual(expected);
		}
		const map = new SortedMap<number, string>([
			[2, "old"],
			[1, "old"],
			...pairs,
		] as const);
		expect(map.size).toBe(3);
		expect([...map]).toEqual(pairs);
		expect([...map.keys()]).toEqual([1, 2, 3]);
		expect([...map.values()]).toEqual(["a", "b", "c"]);
		expect(map.firstKey()).toBe(1);
		expect(map.lastKey()).toBe(3);
		const seen: unknown[] = [];
		map.forEach(function (this: unknown, value, key, m) {
			seen.push([value, key, m === map, this]);
		}, "ctx");
		expect(seen).toEqual([
			["a", 1, true, "ctx"],
			["b", 2, true, "ctx"],
			["c", 3, true, "ctx"],
		]);
		expect(Object.prototype.toString.call(map)).toBe("[object SortedMap]");
		expect(() => map.forEach(null as never)).toThrow(TypeError);
	});

	it("calls its comparator without a receiver", () => {
		const map = new SortedMap<number, string>(
			[
				[1, "a"],
				[2, "b"],
			],
			function (this: unknown, a, b) {
				expect(this).toBeUndefined();
				return a - b;
			},
		);
		expect(map.rank(2)).toBe(1);
	});

	it("distinguishes undefined values from missing keys through replacement, delete and clear", () => {
		const map = new SortedMap<number, string | undefined>(null);
		expect(map.size).toBe(0);
		expect(map.set(2, "old")).toBe(map);
		map.set(2, undefined).set(1, "a");
		expect(map.size).toBe(2);
		expect(map.has(2)).toBe(true);
		expect(map.get(2)).toBeUndefined();
		expect(map.delete(2)).toBe(true);
		expect(map.delete(2)).toBe(false);
		expect(map.has(2)).toBe(false);
		expect(map.get(0)).toBeUndefined();
		expect(map.get(3)).toBeUndefined();
		map.clear();
		expect(map.size).toBe(0);
		expect([...map]).toEqual([]);
		expect(map.firstKey()).toBeUndefined();
		expect(map.lastKey()).toBeUndefined();
		expect(map.at(0)).toBeUndefined();
		expect(map.rank(1)).toBe(0);
	});

	it("orders strings by code unit and compares mixed numbers and bigints exactly", () => {
		expect([
			...new SortedMap([
				["2", 1],
				["10", 2],
				["", 3],
				["😀", 4],
			]).keys(),
		]).toEqual(["", "10", "2", "😀"]);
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
		expect(() => numeric.set("1" as never, "x")).toThrow(TypeError);
		expect(() => numeric.set(NaN, "x")).toThrow(RangeError);
		expect([...numeric]).toEqual(before);
	});

	it("pins default-comparator key rejections for every constructor and set", () => {
		const cases: [unknown, typeof TypeError | typeof RangeError][] = [
			[NaN, RangeError],
			[null, TypeError],
			[undefined, TypeError],
			[true, TypeError],
			[false, TypeError],
			[Symbol("s"), TypeError],
			[{}, TypeError],
			[[], TypeError],
			[new Date(0), TypeError],
			[/x/, TypeError],
			[new Map(), TypeError],
			[() => 1, TypeError],
		];
		for (const [key, error] of cases) {
			expect(() => new SortedMap([[key, "x"]] as never)).toThrow(error);
			const map = new SortedMap<number>();
			expect(() => map.set(key as never, "x")).toThrow(error);
			expect(map.size).toBe(0);
		}
		expect(() => new SortedMap([["1", 1]]).set(1 as never, 2)).toThrow(
			TypeError,
		);
		expect([
			...new SortedMap<number | bigint, number>([
				[1n, 1],
				[1, 2],
			]),
		]).toEqual([[1, 2]]);
	});

	it("rejects malformed entries and comparators", () => {
		for (const entries of [[1], ["ab"], "hey", [null], 0, false, {}]) {
			expect(() => new SortedMap(entries as never)).toThrow(TypeError);
		}
		expect([...new SortedMap([[1]] as never)]).toStrictEqual([[1, undefined]]);
		expect(() => new SortedMap(null, 5 as never)).toThrow(TypeError);
		for (const compare of [() => 1, () => -1, () => NaN, () => Infinity]) {
			expect(() => new SortedMap([[1, "a"]], compare)).toThrow(TypeError);
			const map = new SortedMap<number, string>([], compare);
			expect(() => map.set(1, "a")).toThrow(TypeError);
			expect(map.size).toBe(0);
		}
	});

	it("replaces both key and value on comparator equality, unless the new key is invalid", () => {
		const original = { id: 1 };
		const replacement = { id: 1 };
		const invalid = { id: 1 };
		const map = new SortedMap([[original, "old"]], (a, b) =>
			a === invalid && b === invalid ? 1 : a.id - b.id,
		);
		map.set(replacement, "new");
		expect(() => map.set(invalid, "bad")).toThrow(TypeError);
		expect(map.lastKey()).toBe(replacement);
		expect(map.get(original)).toBe("new");
		expect(map.size).toBe(1);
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
			for (const invalid of [null, undefined, true, {}, Symbol("s")])
				expect(() => probe.call(t, invalid)).toThrow(TypeError);
		}
		expect(() => t.entries(NaN).next()).toThrow(RangeError);
		expect(() => t.entriesDescending(null).next()).toThrow(TypeError);
		expect(() => t.set(undefined, 1)).toThrow(TypeError);
	});

	it("orders undefined as a key while undefined iterator starts mean omitted", () => {
		const map = new SortedMap<number | undefined, string>(
			[
				[1, "a"],
				[undefined, "u"],
			],
			undefinedLast,
		);
		expect(map.has(undefined)).toBe(true);
		expect(map.get(undefined)).toBe("u");
		expect([...map.entries(undefined)]).toStrictEqual([
			[1, "a"],
			[undefined, "u"],
		]);
		expect([...map.entriesDescending()]).toStrictEqual([
			[undefined, "u"],
			[1, "a"],
		]);
		expect(map.entriesBetween(1, undefined)).toEqual([[1, "a"]]);
		expect(
			map.entriesBetween(1, undefined, { inclusiveEnd: true }),
		).toStrictEqual([
			[1, "a"],
			[undefined, "u"],
		]);
		expect(map.delete(undefined)).toBe(true);
		const first = new SortedMap<number | undefined, string>(
			[
				[1, "a"],
				[undefined, "u"],
			],
			(a, b) => (a ?? -1) - (b ?? -1),
		);
		expect([...first.entriesDescending(undefined)]).toStrictEqual([
			[1, "a"],
			[undefined, "u"],
		]);
		first.delete(1);
		expect([...first]).toStrictEqual([[undefined, "u"]]);
		expect(first.higher(undefined)).toBeUndefined();
		expect(first.lower(undefined)).toBeUndefined();
	});

	it("removes a NaN key that the comparator orders", () => {
		const nanFirst = (x: number, y: number) => {
			if (Number.isNaN(x)) return Number.isNaN(y) ? 0 : -1;
			return Number.isNaN(y) ? 1 : x - y;
		};
		const tree = new SortedMap<number, string>(undefined, nanFirst);
		tree.set(NaN, "nan").set(1, "one");
		expect(tree.delete(NaN)).toBe(true);
		expect([...tree.keys()]).toEqual([1]);
		tree.set(NaN, "nan");
		expect(tree.removeRange(NaN, 5, { inclusiveEnd: true })).toBe(2);
		expect(tree.size).toBe(0);
	});

	it("stores positive zero and passes signed probes and bounds to a custom comparator", () => {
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
		expect(t.get(-0)).toBeUndefined();
		expect(t.has(-0)).toBe(false);
		expect(t.rank(-0)).toBe(1);
		expect(t.lower(-0)).toEqual([-1, "low"]);
		expect(t.floor(-0)).toEqual([-1, "low"]);
		expect(t.ceiling(-0)).toEqual([0, "zero"]);
		expect(t.higher(-0)).toEqual([0, "zero"]);
		expect([...t.entries(-0)]).toEqual([
			[0, "zero"],
			[1, "high"],
		]);
		expect([...t.entriesDescending(-0)]).toEqual([[-1, "low"]]);
		expect(t.entriesBetween(-0, -0, { inclusiveEnd: true })).toEqual([]);
		expect(t.entriesBetween(-0, 0, { inclusiveEnd: true })).toEqual([
			[0, "zero"],
		]);
		expect(
			t.updateRange(-0, -0, () => ({ replace: "new" }), { inclusiveEnd: true }),
		).toBe(0);
		expect(t.removeRange(0, -0, { inclusiveEnd: true })).toBe(0);
		expect(t.set(-0, "again").delete(-0)).toBe(false);
		expect(t.get(0)).toBe("again");
	});

	it("keeps an inclusive lower bound that sorts after positive zero", () => {
		const t = new SortedMap([[0, "zero"]], (a, b) =>
			a === 0 && b === 0
				? Number(Object.is(a, -0)) - Number(Object.is(b, -0))
				: a - b,
		);
		expect(t.entriesBetween(-0, 0, { inclusiveEnd: true })).toEqual([]);
	});

	it("stores negative zero as positive zero by default", () => {
		const map = new SortedMap([[-0, "a"]]);
		expect(map.firstKey()).toBe(0);
		map.set(-0, "b");
		expect([...map]).toStrictEqual([[0, "b"]]);
	});

	it("finds neighbors and insertion ranks on keys, between them and beyond the ends", () => {
		const map = makeMap();
		const [a, b, c] = pairs;
		for (const [key, lower, floor, ceiling, higher, rank] of [
			[0, undefined, undefined, a, a, 0],
			[1, undefined, a, a, b, 0],
			[2, a, b, b, c, 1],
			[2.5, b, b, c, c, 2],
			[3, b, c, c, undefined, 2],
			[4, c, c, undefined, undefined, 3],
		] as const) {
			expect([
				map.lower(key),
				map.floor(key),
				map.ceiling(key),
				map.higher(key),
				map.rank(key),
			]).toStrictEqual([lower, floor, ceiling, higher, rank]);
		}
		map.clear();
		expect([
			map.lower(0),
			map.floor(0),
			map.ceiling(0),
			map.higher(0),
		]).toStrictEqual([undefined, undefined, undefined, undefined]);
	});

	it("indexes sorted entries from either end and truncates fractional indices", () => {
		const map = makeMap();
		for (const [index, entry] of [
			[0, pairs[0]],
			[1.9, pairs[1]],
			[NaN, pairs[0]],
			[-1, pairs[2]],
			[-3, pairs[0]],
			[-4, undefined],
			[3, undefined],
		] as const) {
			expect(map.at(index)).toEqual(entry);
		}
		map.delete(1);
		expect(map.at(0)).toEqual(pairs[1]);
	});

	it("starts entries at the nearest key in the requested direction", () => {
		const map = makeMap();
		const [a, b, c] = pairs;
		for (const [key, forward, back] of [
			[0, pairs, []],
			[2, [b, c], [b, a]],
			[2.5, [c], [b, a]],
			[4, [], [c, b, a]],
		] as const) {
			expect([...map.entries(key)]).toEqual(forward);
			expect([...map.entriesDescending(key)]).toEqual(back);
		}
	});

	it("applies range limits after direction and endpoint selection", () => {
		const map = makeMap();
		const [a, b, c] = pairs;
		for (const [start, end, options, expected] of [
			[1, 3, {}, [a, b]],
			[1, 3, { limit: 0 }, []],
			[1, 3, { limit: 1 }, [a]],
			[1, 3, { limit: Infinity, inclusiveEnd: true }, pairs],
			[1, 3, { inclusiveStart: false }, [b]],
			[1, 3, { reverse: true }, [b, a]],
			[1, 3, { reverse: true, limit: 1 }, [b]],
			[
				1,
				3,
				{ reverse: true, inclusiveStart: false, inclusiveEnd: true },
				[c, b],
			],
			[3, 1, { reverse: true }, []],
			[2, 2, {}, []],
			[2, 2, { inclusiveEnd: true }, [b]],
			[2, 2, { reverse: true, inclusiveEnd: true }, [b]],
			[2, 2, { reverse: true, inclusiveEnd: true, inclusiveStart: false }, []],
		] as const) {
			expect(map.range(start, end, options).toArray()).toEqual(expected);
		}
		expect(
			map
				.range(1, 3, {
					inclusiveStart: 1,
					inclusiveEnd: 1,
					reverse: 1,
				} as never)
				.toArray(),
		).toEqual([a, b]);
		expect(
			map
				.range(2, 3, { inclusiveEnd: true })
				.map(([, value]) => value)
				.toArray(),
		).toEqual(["b", "c"]);
		expect(map.entriesBetween(1, 3)).toEqual([a, b]);
		expect(map.entriesBetween(1, 3, { inclusiveEnd: true })).toEqual(pairs);
		for (const [limit, expected] of [
			[0, []],
			[1, [a]],
			[3, [a, b]],
			[Infinity, [a, b]],
		] as const) {
			expect(map.entriesBetween(1, 3, { limit })).toEqual(expected);
		}
	});

	it("rejects invalid limits, bounds and options before changing entries", () => {
		const map = makeMap();
		for (const method of ["range", "entriesBetween"] as const) {
			for (const limit of [-1, 1.5, NaN])
				expect(() => map[method](1, 3, { limit })).toThrow(RangeError);
			for (const limit of ["1", null, 3n])
				expect(() => map[method](1, 3, { limit: limit as never })).toThrow(
					TypeError,
				);
			expect(() => map[method](1, 3, null as never)).toThrow(TypeError);
			expect(() => map[method](1, 3, 1 as never)).toThrow(TypeError);
			expect(() => map[method](NaN, 3, { limit: 0 })).toThrow(RangeError);
			expect(() => map[method](1, NaN)).toThrow(RangeError);
			expect(() => map[method](1, null as never, { limit: 0 })).toThrow(
				TypeError,
			);
		}
		const empty = new SortedMap<number>([], () => NaN);
		expect(empty.range(1, 3, { limit: 0 }).toArray()).toEqual([]);
		expect(empty.entriesBetween(1, 3, { limit: 0 })).toEqual([]);
		expect(() => empty.range(1, 3)).toThrow(TypeError);
		expect(() => map.removeRange(1, 3, true as never)).toThrow(TypeError);
		expect(() => map.removeRange(1, 3, null as never)).toThrow(TypeError);
		expect(() => map.updateRange(1, 3, () => undefined, true as never)).toThrow(
			TypeError,
		);
		expect(() => map.updateRange(1, 3, () => undefined, null as never)).toThrow(
			TypeError,
		);
		expect([...map]).toEqual(pairs);
	});

	it("starts lazily and resumes beyond the last key after mutations", () => {
		for (const reverse of [false, true]) {
			const map = new SortedMap<number, string>();
			const range = map.range(1, 4, { reverse });
			map.set(1, "a").set(2.5, "deleted").set(3, "c").set(4, "outside");
			const first = reverse ? 3 : 1;
			expect(range.next().value).toEqual(reverse ? pairs[2] : pairs[0]);
			map.delete(first);
			map.delete(2.5);
			map.set(first, "again").set(2, "b").set(0, "outside");
			expect(range.toArray()).toEqual(
				reverse ? [pairs[1], pairs[0]] : [pairs[1], pairs[2]],
			);
		}
	});

	it("open iterators see replacements and stop after clear", () => {
		const map = makeMap();
		const copy = map.clone();
		const up = map.entries();
		const down = map.entriesDescending();
		expect(up.next().value).toEqual(pairs[0]);
		expect(down.next().value).toEqual(pairs[2]);
		map.set(2, "new");
		expect(up.next().value).toEqual([2, "new"]);
		expect(down.next().value).toEqual([2, "new"]);
		map.clear();
		expect(up.next().done).toBe(true);
		expect(down.next().done).toBe(true);
		expect([...copy]).toEqual(pairs);
	});

	it("keeps ranks and undefined values aligned when deleting a run from a clone", () => {
		const map = new SortedMap<number, string | undefined>();
		for (let key = 0; key < 65; key++)
			map.set(key, key < 33 ? undefined : String(key));
		const copy = map.clone();
		expect(copy.removeRange(1, 32)).toBe(31);
		expect(copy.at(1)).toStrictEqual([32, undefined]);
		expect(copy.rank(33)).toBe(2);
		expect(copy.entriesBetween(32, 34)).toStrictEqual([
			[32, undefined],
			[33, "33"],
		]);
		expect(copy.has(32)).toBe(true);
		expect(copy.has(32.5)).toBe(false);
		expect(copy.get(64)).toBe("64");
		expect(copy.lower(32)).toStrictEqual([0, undefined]);
		expect(copy.higher(32)).toEqual([33, "33"]);
		expect(copy.updateRange(0, 33, () => ({ replace: "filled" }))).toBe(2);
		expect(copy.get(0)).toBe("filled");
		expect(map.get(0)).toBeUndefined();
		expect(map.rank(33)).toBe(33);
		expect(map.size).toBe(65);
	});

	it("shallow clones preserve subclass and comparator while writes stay independent", () => {
		class Tree extends SortedMap<number, object> {}
		const value = {};
		const map = new Tree([[1, value]], (a, b) => b - a);
		const copy = map.clone();
		const sibling = copy.clone();
		map.set(1, {}).set(2, {});
		copy.set(3, {});
		expect(copy).toBeInstanceOf(Tree);
		expect([...copy.keys()]).toEqual([3, 1]);
		expect(copy.get(1)).toBe(value);
		expect([...sibling]).toEqual([[1, value]]);
		expect(map.has(3)).toBe(false);
	});

	it("rejects a clone whose subclass drops its comparator", () => {
		class Reordered extends SortedMap<number, number> {
			constructor(
				entries?: Iterable<readonly [number, number]> | null,
				options?: { compare?: (a: number, b: number) => number },
			) {
				super(entries, options?.compare);
			}
		}
		const map = new Reordered(
			[
				[1, 1],
				[2, 2],
			],
			{ compare: (a, b) => b - a },
		);
		expect(() => map.clone()).toThrow(TypeError);
		expect(map.get(1)).toBe(1);
	});

	it("ignores reversed bounds and removes half-open or closed ranges without paging", () => {
		const map = makeMap();
		expect(map.entriesBetween(3, 1)).toEqual([]);
		expect(map.updateRange(3, 1, () => ({ remove: true }))).toBe(0);
		expect(map.removeRange(3, 1)).toBe(0);
		expect(map.removeRange(1, 2)).toBe(1);
		expect([...map]).toEqual([pairs[1], pairs[2]]);
		const options = { inclusiveEnd: true, limit: 1 };
		expect(map.removeRange(2, 3, options)).toBe(2);
		expect(map.size).toBe(0);
	});

	it("updates in key order and counts visited entries including unchanged ones", () => {
		const map = makeMap();
		const seen: unknown[] = [];
		expect(
			map.updateRange(
				1,
				3,
				(value, key, source) => {
					seen.push([value, key, source === map]);
					if (key === 1) return { replace: "A" };
					if (key === 2) return { remove: true };
					return null;
				},
				{ inclusiveEnd: true },
			),
		).toBe(3);
		expect(seen).toEqual([
			["a", 1, true],
			["b", 2, true],
			["c", 3, true],
		]);
		expect([...map]).toEqual([
			[1, "A"],
			[3, "c"],
		]);
		expect(map.updateRange(1, 3, () => undefined)).toBe(1);
		expect(map.updateRange(1, 3, () => ({ remove: true }))).toBe(1);
		expect([...map]).toEqual([pairs[2]]);
	});

	it("applies the final change before stopping", () => {
		for (const [action, expected] of [
			[{ stop: true }, pairs],
			[{ replace: "A", stop: true }, [[1, "A"], pairs[1], pairs[2]]],
			[{ remove: true, stop: true }, [pairs[1], pairs[2]]],
		] as const) {
			const map = makeMap();
			expect(map.updateRange(1, 4, () => action)).toBe(1);
			expect([...map]).toEqual(expected);
		}
	});

	it("stores falsy replacements and only removes on a truthy flag", () => {
		const map = new SortedMap<number, unknown>([[1, "old"]]);
		for (const value of [0, "", false, null, undefined]) {
			expect(
				map.updateRange(1, 1, () => ({ replace: value }), {
					inclusiveEnd: true,
				}),
			).toBe(1);
			expect([...map]).toStrictEqual([[1, value]]);
		}
		map.updateRange(1, 2, () => ({ replace: 9, remove: false }) as never);
		map.updateRange(1, 2, () => ({ remove: false }) as never);
		expect([...map]).toEqual([[1, 9]]);
	});

	it("rejects invalid update results without changing the map", () => {
		const map = makeMap();
		for (const result of [
			0,
			"x",
			true,
			{},
			{ delete: true },
			Promise.resolve({ replace: "x" }),
			{ replace: "x", remove: true },
		]) {
			expect(() => map.updateRange(1, 3, () => result as never)).toThrow(
				TypeError,
			);
		}
		expect([...map]).toEqual(pairs);
	});

	it("rolls back range removal when comparing its bounds fails", () => {
		let removing = false;
		const map: SortedMap<number, string> = new SortedMap<number, string>(
			pairs,
			(a, b) => {
				if (removing && a === 1 && b === 3)
					throw new Error("comparison failed");
				return a - b;
			},
		);
		removing = true;
		expect(() => map.removeRange(1, 3)).toThrow("comparison failed");
		removing = false;
		expect(map.size).toBe(3);
		expect([...map]).toEqual(pairs);
	});

	it.each([
		["lower", 2, 1],
		["upper", 3, 3],
	])(
		"aborts after comparator mutation during the %s boundary search",
		(_, left, right) => {
			let map: SortedMap<number, string>;
			let mutateAt: readonly [number, number] | undefined;
			let calls = 0;
			let callsAfterMutation = 0;
			map = new SortedMap<number, string>(pairs, (a, b) => {
				calls++;
				if (mutateAt?.[0] === a && mutateAt[1] === b) {
					mutateAt = undefined;
					map.set(4, "d");
					callsAfterMutation = calls;
				}
				return a - b;
			});
			const snapshot = map.clone();
			mutateAt = [left, right];
			expect(() => map.removeRange(1, 3)).toThrow(TypeError);
			expect(calls).toBe(callsAfterMutation);
			expect([...map]).toEqual([...pairs, [4, "d"]]);
			expect([...snapshot]).toEqual(pairs);
		},
	);

	it("removes a 4,095-entry multilevel range with correct ranks and clone isolation", () => {
		const map = new SortedMap(
			Array.from({ length: 4097 }, (_, key) => [key, key] as const),
		);
		expect(map.removeRange(1, 4096)).toBe(4095);
		expect([...map]).toEqual([
			[0, 0],
			[4096, 4096],
		]);
		expect([map.rank(0), map.rank(1), map.rank(4096), map.rank(4097)]).toEqual([
			0, 1, 1, 2,
		]);
		const snapshot = map.clone();
		map.set(2048, 2048);
		snapshot.set(-1, -1);
		expect([...map]).toEqual([
			[0, 0],
			[2048, 2048],
			[4096, 4096],
		]);
		expect([...snapshot]).toEqual([
			[-1, -1],
			[0, 0],
			[4096, 4096],
		]);
	});

	it("rolls back range edits when the callback fails", () => {
		const map = makeMap();
		let inner: IteratorObject<[number, string]> | undefined;
		expect(() =>
			map.updateRange(1, 4, (_, key, source) => {
				if (key === 1) return { replace: "new" };
				if (key === 2) return { remove: true };
				inner = source.entries();
				inner.next();
				throw new Error("failed");
			}),
		).toThrow("failed");
		expect(map.size).toBe(3);
		expect([...map]).toEqual(pairs);
		expect(inner === undefined ? undefined : [...inner]).toEqual([
			pairs[1],
			pairs[2],
		]);
	});
});
