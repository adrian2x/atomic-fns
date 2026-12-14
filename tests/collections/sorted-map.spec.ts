import { describe, expect, expectTypeOf, it } from "vitest";
import { SortedMap, SortedSet } from "../../src/collections/index.ts";

const typeError = expect.objectContaining({ constructor: TypeError });
const rangeError = expect.objectContaining({ constructor: RangeError });
const entry = (key: number): [number, string] => [key, `item-${key}`];
const entries = (...keys: number[]) => keys.map(entry);
const numbers = () => new SortedMap(entries(30, 10, 40, 20));
const descending = (a: number, b: number) => b - a;

describe("SortedMap", () => {
	it.each<
		[string, Iterable<readonly [number, string]> | null | undefined, number[]]
	>([
		["omitted entries", undefined, []],
		["null entries", null, []],
		["readonly array", Object.freeze([entry(3), entry(1)]), [1, 3]],
		["Map", new Map(entries(1, 2)), [1, 2]],
		["one-shot iterator", entries(4, 2).values(), [2, 4]],
	])("loads %s", (_, input, keys) => {
		const map = new SortedMap(input, null);
		expect([...map]).toStrictEqual(entries(...keys));
		expect(map.size).toBe(keys.length);
	});

	it("orders strings and exact mixed numbers, with the latest equivalent key", () => {
		const next = 2n ** 53n + 1n;
		const map = new SortedMap<number | bigint, string>([
			[next, "bigint"],
			[2n, "old"],
			[Infinity, "high"],
			[2, "new"],
			[2 ** 53, "number"],
			[-Infinity, "low"],
			[1.5, "fraction"],
		]);
		expect([...map.keys()]).toStrictEqual([
			-Infinity,
			1.5,
			2,
			2 ** 53,
			next,
			Infinity,
		]);
		expect(map.get(2n)).toBe("new");
		expect([
			...new SortedMap([
				["\uE000", 3],
				["😀", 2],
				["", 1],
			]).keys(),
		]).toStrictEqual(["", "😀", "\uE000"]);
	});

	it("calls the comparator without a receiver and replaces equivalent record keys", () => {
		const old = { id: 2, name: "old" };
		const latest = { id: 2, name: "latest" };
		const lower = { id: 1, name: "low" };
		function compare(this: unknown, a: typeof old, b: typeof old) {
			expect(this).toBeUndefined();
			return b.id - a.id;
		}
		const map = new SortedMap(
			[
				[old, 1],
				[lower, 2],
				[latest, 3],
			],
			compare,
		);
		expect(map.firstKey()).toBe(latest);
		expect(map.get(old)).toBe(3);
		const replacement = { ...old, name: "replacement" };
		expect(map.set(replacement, 4)).toBe(map);
		expect([...map]).toStrictEqual([
			[replacement, 4],
			[lower, 2],
		]);
		expect(map.firstKey()).toBe(replacement);
		expect(map.removeRange(old, lower)).toBe(1);
		expect(map.has(replacement)).toBe(false);
	});

	it("normalizes signed zero for storage, lookups and bounds", () => {
		const defaultMap = new SortedMap<number, string>();
		defaultMap.set(-0, "x");
		expect([...defaultMap]).toStrictEqual([[0, "x"]]);
		const compare = (a: number, b: number) =>
			a - b || Number(Object.is(a, -0)) - Number(Object.is(b, -0));
		const map = new SortedMap([entry(-1), [-0, "zero"], entry(1)], compare);
		expect(map.at(1)).toStrictEqual([0, "zero"]);
		expect(map.get(-0)).toBe("zero");
		expect(map.rank(-0)).toBe(1);
		expect([...map.entries(-0)]).toStrictEqual([[0, "zero"], entry(1)]);
		expect(
			map.range(0, -0, { inclusiveEnd: true, reverse: true }).toArray(),
		).toStrictEqual([[0, "zero"]]);
		expect(map.removeRange(-0, 0, { inclusiveEnd: true })).toBe(1);
		expect(map.set(-0, "new").get(0)).toBe("new");
		expect(map.delete(-0)).toBe(true);
	});

	it("accepts undefined and NaN under a custom order, with undefined as an omitted iterator start", () => {
		const order = (key: number | undefined) =>
			key === undefined ? 2 : Number.isNaN(key) ? 0 : key;
		const map = new SortedMap<number | undefined, string>(
			[
				[undefined, "none"],
				[1, "one"],
				[NaN, "unknown"],
			],
			(a, b) => order(a) - order(b),
		);
		expect([...map.entries(undefined)]).toStrictEqual([
			[NaN, "unknown"],
			[1, "one"],
			[undefined, "none"],
		]);
		expect([...map.entriesDescending()]).toStrictEqual([
			[undefined, "none"],
			[1, "one"],
			[NaN, "unknown"],
		]);
		expect(map.delete(NaN)).toBe(true);
		expect(map.entriesBetween(1, undefined)).toStrictEqual([[1, "one"]]);
		expect(map.removeRange(undefined, undefined, { inclusiveEnd: true })).toBe(
			1,
		);
	});

	it("round-trips values by identity and distinguishes stored undefined from a miss", () => {
		const values: unknown[] = [
			undefined,
			null,
			false,
			NaN,
			-0,
			Infinity,
			4n,
			"",
			"🚀",
			Symbol("status"),
			{ id: 1 },
			Object.create(null),
			new Date(0),
			[],
			[1],
			Array(2),
			Uint8Array.of(1),
			new ArrayBuffer(1),
			new Map(),
			new Set(),
			/x/u,
			() => 1,
			[1].values(),
			Promise.resolve(1),
		];
		const map = new SortedMap<number, unknown>();
		for (const [key, value] of values.entries()) {
			map.set(key, value);
			expect(map.get(key)).toBe(value);
		}
		expect(map.has(0)).toBe(true);
		expect(map.get(-1)).toBeUndefined();
		expect(map.has(-1)).toBe(false);
		expect(map.size).toBe(values.length);
		expect(map.delete(0)).toBe(true);
		expect(map.delete(0)).toBe(false);
		expect(map.clear()).toBeUndefined();
		expect([
			map.size,
			map.firstKey(),
			map.lastKey(),
			map.rank(10),
			map.at(0),
		]).toStrictEqual([0, undefined, undefined, 0, undefined]);
		expect([...map]).toStrictEqual([]);
	});

	it("accepts an entry with no value and rejects malformed entries and comparators", () => {
		expect([...new SortedMap([[1]] as never)]).toStrictEqual([[1, undefined]]);
		for (const input of [{ length: 1 }, [1], ["ab"], [null], Array(2)]) {
			expect(() => new SortedMap(input as never)).toThrow(typeError);
		}
		expect(() => new SortedMap([], false as never)).toThrow(typeError);
		for (const result of [1, NaN, Infinity, "0"]) {
			expect(() => new SortedMap([[1, "a"]], () => result as number)).toThrow(
				typeError,
			);
		}
	});

	it("rejects unsupported default keys before changing the map", () => {
		const map = new SortedMap<unknown, string>([[1, "one"]]);
		for (const key of [
			undefined,
			null,
			false,
			Symbol("id"),
			{},
			[],
			new Date(0),
			() => 1,
		]) {
			expect(() => map.set(key, "new")).toThrow(typeError);
			expect(() => new SortedMap([[key, 1]])).toThrow(typeError);
		}
		expect(() => map.set("1", "new")).toThrow(typeError);
		expect(() => map.set(NaN, "new")).toThrow(rangeError);
		const strings = new SortedMap<string | number, number>([["one", 1]]);
		expect(() => strings.get(NaN)).toThrow(rangeError);
		expect([...map]).toStrictEqual([[1, "one"]]);
		expect(map.size).toBe(1);
	});

	it("validates empty default-order probes and permits custom-order misses", () => {
		const empty = new SortedMap();
		for (const [key, error] of [
			[NaN, rangeError],
			[null, typeError],
		] as const) {
			for (const lookup of [
				"get",
				"has",
				"delete",
				"rank",
				"lower",
				"higher",
				"floor",
				"ceiling",
			] as const) {
				expect(() => empty[lookup](key)).toThrow(error);
			}
			expect(() => empty.entries(key).next()).toThrow(error);
			expect(() => empty.entriesDescending(key).next()).toThrow(error);
		}
		const failure = new SyntaxError("unordered probe");
		const custom = new SortedMap<number>(null, () => {
			throw failure;
		});
		expect([
			custom.get(1),
			custom.has(1),
			custom.delete(1),
			custom.rank(1),
			custom.higher(1),
		]).toStrictEqual([undefined, false, false, 0, undefined]);
		expect(() => custom.set(1, true)).toThrow(failure);
	});

	it("checks the self-comparison before overwriting an equivalent key", () => {
		const original = { name: "original" };
		const bad = { name: "bad" };
		const map = new SortedMap([[original, 1]], (a, b) =>
			a === bad && b === bad ? 1 : 0,
		);
		expect(() => map.set(bad, 2)).toThrow(typeError);
		expect(map.firstKey()).toBe(original);
		expect([...map]).toStrictEqual([[original, 1]]);
	});

	it("returns strict and inclusive neighbors and insertion ranks", () => {
		const map = numbers();
		expect([map.firstKey(), map.lastKey()]).toStrictEqual([10, 40]);
		const rows = [
			[5, [undefined, 10, undefined, 10], 0],
			[10, [undefined, 20, 10, 10], 0],
			[25, [20, 30, 20, 30], 2],
			[40, [30, undefined, 40, 40], 3],
			[50, [40, undefined, 40, undefined], 4],
		] as const;
		for (const [key, neighbors, rank] of rows) {
			expect([
				map.lower(key),
				map.higher(key),
				map.floor(key),
				map.ceiling(key),
			]).toStrictEqual(
				neighbors.map((n) => (n === undefined ? undefined : entry(n))),
			);
			expect(map.rank(key)).toBe(rank);
		}
		for (const [index, key] of [
			[0, 10],
			[1.9, 20],
			[-1.9, 40],
			[-4, 10],
			[NaN, 10],
			[-5, undefined],
			[4, undefined],
			[Infinity, undefined],
			[-Infinity, undefined],
		] as const) {
			expect(map.at(index)).toStrictEqual(
				key === undefined ? undefined : entry(key),
			);
		}
	});

	it("iterates entries, keys and values in order and seeks from a hit or gap", () => {
		const map = numbers();
		expect([...map]).toStrictEqual(entries(10, 20, 30, 40));
		expect([...map.entries()]).toStrictEqual(entries(10, 20, 30, 40));
		expect([...map.entriesDescending()]).toStrictEqual(entries(40, 30, 20, 10));
		expect([...map.keys()]).toStrictEqual([10, 20, 30, 40]);
		expect([...map.values()]).toStrictEqual([
			"item-10",
			"item-20",
			"item-30",
			"item-40",
		]);
		for (const [key, up, down] of [
			[20, [20, 30, 40], [20, 10]],
			[25, [30, 40], [20, 10]],
			[5, [10, 20, 30, 40], []],
			[50, [], [40, 30, 20, 10]],
		] as const) {
			expect([...map.entries(key)]).toStrictEqual(entries(...up));
			expect([...map.entriesDescending(key)]).toStrictEqual(entries(...down));
		}
		expect(map[Symbol.toStringTag]).toBe("SortedMap");
	});

	it("forEach binds the receiver and follows live edits in key order", () => {
		const map = numbers();
		const seen: [number, string][] = [];
		expect(
			map.forEach(function (this: typeof seen, value, key, owner) {
				expect(owner).toBe(map);
				this.push([key, value]);
				if (key === 10) owner.delete(20);
				if (key === 30) owner.set(5, "behind").set(35, "ahead");
			}, seen),
		).toBeUndefined();
		expect(seen).toStrictEqual([
			entry(10),
			entry(30),
			[35, "ahead"],
			entry(40),
		]);
		expect(() => map.forEach(null as never)).toThrow(typeError);
	});

	it("reads comparator-ordered ranges with endpoint, direction and limit options", () => {
		const map = numbers();
		for (const [from, to, options, keys] of [
			[10, 40, undefined, [10, 20, 30]],
			[10, 40, { inclusiveEnd: true }, [10, 20, 30, 40]],
			[15, 35, { limit: 1 }, [20]],
			[15, 35, { limit: Infinity }, [20, 30]],
			[10, 40, { limit: 0 }, []],
			[20, 20, undefined, []],
			[20, 20, { inclusiveEnd: true }, [20]],
			[40, 10, { inclusiveEnd: true }, []],
		] as const) {
			expect(map.entriesBetween(from, to, options)).toStrictEqual(
				entries(...keys),
			);
			expect(map.range(from, to, options).toArray()).toStrictEqual(
				entries(...keys),
			);
		}
		for (const [from, to, options, keys] of [
			[10, 40, { reverse: true }, [30, 20, 10]],
			[10, 40, { inclusiveStart: false }, [20, 30]],
			[10, 40, { reverse: true, inclusiveStart: false, limit: 1 }, [30]],
			[10, 40, { reverse: true, inclusiveEnd: true, limit: 1 }, [40]],
			[40, 10, { reverse: true }, []],
			[20, 20, { reverse: true }, []],
			[20, 20, { reverse: true, inclusiveEnd: true }, [20]],
			[20, 20, { inclusiveStart: false, inclusiveEnd: true }, []],
			[
				10,
				40,
				{ inclusiveStart: 1, inclusiveEnd: 1, reverse: 1 } as never,
				[10, 20, 30],
			],
		] as const) {
			expect(map.range(from, to, options).toArray()).toStrictEqual(
				entries(...keys),
			);
		}
		const reverse = new SortedMap(entries(10, 20, 30, 40), descending);
		expect(
			reverse
				.range(40, 10)
				.map(([key]) => key)
				.toArray(),
		).toStrictEqual([40, 30, 20]);
		expect(reverse.range(40, 10, { reverse: true }).toArray()).toStrictEqual(
			entries(20, 30, 40),
		);
	});

	it("validates range options and bounds, including the default zero-limit case", () => {
		const empty = new SortedMap<unknown>();
		for (const method of ["entriesBetween", "range"] as const) {
			expect(() => empty[method](1, 3, null as never)).toThrow(typeError);
			for (const limit of ["1", null, 2n]) {
				expect(() => empty[method](1, 3, { limit: limit as never })).toThrow(
					typeError,
				);
			}
			for (const limit of [-1, 1.5, NaN, -Infinity]) {
				expect(() => empty[method](1, 3, { limit })).toThrow(rangeError);
			}
			for (const limit of [0, Infinity]) {
				expect(() => empty[method](NaN, "3", { limit })).toThrow(rangeError);
				expect(() => empty[method]("3", NaN, { limit })).toThrow(rangeError);
				expect(() => empty[method](1, "3", { limit })).toThrow(typeError);
			}
			const custom = new SortedMap<number>([], () => NaN);
			expect([...custom[method](1, 3, { limit: 0 })]).toStrictEqual([]);
			expect(() => custom[method](1, 3)).toThrow(typeError);
		}
		for (const [from, to, options, error] of [
			[1, 3, false as never, typeError],
			[1, "3", undefined, typeError],
			[NaN, "3", undefined, rangeError],
		] as const) {
			expect(() => empty.updateRange(from, to, () => null, options)).toThrow(
				error,
			);
			expect(() => empty.removeRange(from, to, options)).toThrow(error);
		}
	});

	it.each([false, true])(
		"resumes a live bounded iterator after edits (reverse %s)",
		(reverse) => {
			const map = new SortedMap<number, string>();
			const cursor = map.range(10, 40, { reverse });
			map.set(10, "low").set(20, "deleted").set(30, "high").set(40, "outside");
			const first = reverse ? 30 : 10;
			const last = reverse ? 10 : 30;
			expect(cursor.next().value).toStrictEqual([
				first,
				reverse ? "high" : "low",
			]);
			map.delete(first);
			map.delete(20);
			map.set(first, "again").set(25, "new").set(5, "outside");
			map.set(last, "updated");
			expect(cursor.toArray()).toStrictEqual([
				[25, "new"],
				[last, "updated"],
			]);
		},
	);

	it("updates in visit order and treats null and undefined as no edit", () => {
		const map = new SortedMap<number, unknown>(entries(10, 20, 30, 40, 50));
		const seen: number[] = [];
		expect(
			map.updateRange(10, 50, (value, key, owner) => {
				expect(owner).toBe(map);
				expect(value).toBe(entry(key)[1]);
				seen.push(key);
				if (key === 10) return null;
				if (key === 20) return undefined;
				if (key === 30) return { remove: true };
				return { replace: false };
			}),
		).toBe(4);
		expect(seen).toStrictEqual([10, 20, 30, 40]);
		expect([...map]).toStrictEqual([
			entry(10),
			entry(20),
			[40, false],
			entry(50),
		]);
	});

	it("honors stop alone or with a replacement or removal", () => {
		for (const [action, expected] of [
			[{ stop: true }, entries(10, 20, 30, 40)],
			[
				{ replace: undefined, stop: true },
				[[10, undefined], ...entries(20, 30, 40)],
			],
			[{ remove: true, stop: true }, entries(20, 30, 40)],
		] as const) {
			const map = new SortedMap<number, string | undefined>(
				entries(10, 20, 30, 40),
			);
			expect(map.updateRange(10, 40, () => action)).toBe(1);
			expect([...map]).toStrictEqual(expected);
		}
	});

	it("rolls back earlier writes on callback errors or invalid update results", () => {
		const failure = new SyntaxError("invalid inventory edit");
		for (const [invalid, error] of [
			[
				() => {
					throw failure;
				},
				failure,
			],
			[() => 0, typeError],
			[() => ({}), typeError],
			[() => ({ replace: "new", remove: true }), typeError],
			[async () => ({ replace: "new" }), typeError],
		] as const) {
			const map = numbers();
			const before = [...map];
			const iterator = map.entries();
			expect(iterator.next().value).toStrictEqual(entry(10));
			expect(() =>
				map.updateRange(10, 40, (_, key) =>
					key === 10 ? { remove: true } : (invalid() as never),
				),
			).toThrow(error);
			expect([...map]).toStrictEqual(before);
			expect(map.size).toBe(4);
			expect(iterator.toArray()).toStrictEqual(entries(20, 30, 40));
		}
	});

	it("applies half-open, closed and empty mutating ranges", () => {
		const paging = { inclusiveEnd: true, limit: 1 };
		const rows: [
			number,
			number,
			{ inclusiveEnd?: boolean } | undefined,
			number[],
			number[],
		][] = [
			[10, 30, undefined, [10, 20], [30, 40]],
			[10, 30, paging, [10, 20, 30], [40]],
			[20, 20, { inclusiveEnd: true }, [20], [10, 30, 40]],
			[20, 20, { inclusiveEnd: 1 } as never, [], [10, 20, 30, 40]],
			[30, 10, { inclusiveEnd: true }, [], [10, 20, 30, 40]],
		];
		for (const [from, to, options, visited, remaining] of rows) {
			const map = numbers();
			const seen: number[] = [];
			expect(
				map.updateRange(
					from,
					to,
					(_, key) => {
						seen.push(key);
						return null;
					},
					options,
				),
			).toBe(visited.length);
			expect(seen).toStrictEqual(visited);
			expect(map.removeRange(from, to, options)).toBe(visited.length);
			expect([...map]).toStrictEqual(entries(...remaining));
		}
	});

	it("resumes an iterator opened during an update on the restored entries", () => {
		const map = numbers();
		let cursor: IteratorObject<[number, string]> | undefined;
		const failure = new SyntaxError("cannot update");
		expect(() =>
			map.updateRange(10, 40, (_, key, owner) => {
				if (key === 30) {
					cursor = owner.entries();
					expect(cursor.next().value).toStrictEqual([10, "new"]);
					throw failure;
				}
				return { replace: "new", remove: false } as never;
			}),
		).toThrow(failure);
		expect(cursor?.toArray()).toStrictEqual(entries(20, 30, 40));
		expect([...map]).toStrictEqual(entries(10, 20, 30, 40));
	});

	it("rolls back range removal when a comparison fails", () => {
		const failure = new SyntaxError("comparison failed");
		const map = new SortedMap(entries(1, 2), (a, b) => {
			if (Object.is(a, 0) || Object.is(b, 0)) throw failure;
			return a - b;
		});
		expect(() => map.removeRange(-0, 2)).toThrow(failure);
		expect(map.size).toBe(2);
		expect([...map]).toStrictEqual(entries(1, 2));
	});

	it("keeps all entries if the comparator rejects an interior key during removal", () => {
		const failure = new Error("comparison failed");
		for (const make of [
			(compare: typeof descending) =>
				new SortedMap(entries(10, 20, 30), compare),
			(compare: typeof descending) => new SortedSet([10, 20, 30], compare),
		]) {
			let active = false;
			let rejected = false;
			const collection = make((a, b) => {
				if (active && a === 20 && b === 30) {
					rejected = true;
					throw failure;
				}
				return a - b;
			});
			active = true;
			let result: unknown;
			try {
				result = collection.removeRange(10, 30);
			} catch (error) {
				result = error;
			}
			expect(result).toBe(rejected ? failure : 2);
			expect([...collection.keys()]).toStrictEqual(
				rejected ? [10, 20, 30] : [30],
			);
		}
	});

	it("at does not call the comparator", () => {
		let comparing = false;
		const map = new SortedMap<number, string>([[1, "a"]], (a, b) => {
			if (comparing) throw new SyntaxError("at should not compare");
			return a - b;
		});
		comparing = true;
		expect(map.at(0)).toStrictEqual([1, "a"]);
	});

	it("keeps ranks, pairs and clones correct across a wide range removal", () => {
		const map = new SortedMap<number, string | undefined>(
			Array.from({ length: 4200 }, (_, i) => entry(i)),
		);
		const copy = map.clone();
		map.set(-1, undefined).set(2099, "updated");
		expect(map.rank(2099)).toBe(2100);
		expect(map.rank(2099.5)).toBe(2101);
		expect(map.at(2100)).toStrictEqual([2099, "updated"]);
		expect(map.entriesBetween(2098, 2101)).toStrictEqual([
			entry(2098),
			[2099, "updated"],
			entry(2100),
		]);
		copy.set(4199, "copy");
		expect(copy.get(4199)).toBe("copy");
		expect(map.get(4199)).toBe("item-4199");
		expect(map.removeRange(2, 4198)).toBe(4196);
		expect(map.size).toBe(5);
		expect([...map]).toStrictEqual([
			[-1, undefined],
			...entries(0, 1, 4198, 4199),
		]);
		expect(map.rank(4198)).toBe(3);
		expect(map.at(-2)).toStrictEqual(entry(4198));
		expect(copy.size).toBe(4200);
		expect(copy.at(2099)).toStrictEqual(entry(2099));
		copy.clear();
		copy.set(7, "only");
		expect([...copy]).toStrictEqual([[7, "only"]]);
		expect([...map.entriesDescending(4198)]).toStrictEqual([
			...entries(4198, 1, 0),
			[-1, undefined],
		]);
	});

	it("preserves the subclass and comparator when cloning", () => {
		class RankedMap extends SortedMap<number, string> {}
		const map = new RankedMap(entries(10, 20, 30), descending);
		const copy = map.clone();
		expect(copy).toBeInstanceOf(RankedMap);
		map.delete(30);
		copy.set(40, "other");
		expect([...map]).toStrictEqual(entries(20, 10));
		expect([...copy]).toStrictEqual([[40, "other"], ...entries(30, 20, 10)]);

		class FixedOrder extends SortedMap<number, string> {
			constructor() {
				super([], (a, b) => a - b);
			}
		}
		expect(() => new FixedOrder().clone()).toThrow(typeError);
		expectTypeOf(copy).toEqualTypeOf<RankedMap>();
		expectTypeOf(map.set).returns.toEqualTypeOf<RankedMap>();
		expectTypeOf<Parameters<typeof map.forEach>[0]>()
			.parameter(2)
			.toEqualTypeOf<RankedMap>();
		expectTypeOf<Parameters<typeof map.updateRange>[2]>()
			.parameter(2)
			.toEqualTypeOf<RankedMap>();
	});

	it("infers readonly entry types and preserves tuple and iterator precision", () => {
		const map = new SortedMap([["ready", 1]] as const);
		expectTypeOf(map).toEqualTypeOf<SortedMap<"ready", 1>>();
		type M = SortedMap<string, number>;
		type Pair = [string, number];
		expectTypeOf<M["get"]>().toEqualTypeOf<
			(key: string) => number | undefined
		>();
		expectTypeOf<
			M["at" | "lower" | "higher" | "floor" | "ceiling"]
		>().returns.toEqualTypeOf<Pair | undefined>();
		expectTypeOf<
			M["entries" | "entriesDescending" | "range" | typeof Symbol.iterator]
		>().returns.toEqualTypeOf<IteratorObject<Pair>>();
		expectTypeOf<M["entriesBetween"]>().returns.toEqualTypeOf<Pair[]>();
	});
});
