import { expect, expectTypeOf, it } from "vitest";
import {
	type Collection,
	type CollectionCallback,
	countBy,
	maxBy,
	minBy,
	orderBy,
	type SortKey,
	type SortOrder,
} from "../src/collections/index.ts";

type Project = (
	source: Collection,
	keyOf: CollectionCallback<Collection, number>,
) => unknown;

const singleKey: readonly (readonly [string, Project])[] = [
	["countBy", countBy],
	["minBy", minBy],
	["maxBy", maxBy],
];
const projections: readonly (readonly [string, Project])[] = [
	...singleKey,
	["orderBy", (source, keyOf) => orderBy(source, [keyOf])],
];

const map = new Map([
	["second", 2],
	["first", 1],
]);
const set = new Set(["second", "first"]);
const taggedMap = {
	[Symbol.iterator]: () => map.entries(),
	[Symbol.toStringTag]: "Map",
} satisfies Iterable<[string, number]> & { [Symbol.toStringTag]: string };
const taggedSet = {
	[Symbol.iterator]: () => set.values(),
	[Symbol.toStringTag]: "Set",
} satisfies Iterable<string> & { [Symbol.toStringTag]: string };

class Slots extends Array<number | undefined> {
	get 4() {
		return 40;
	}

	override [Symbol.iterator]() {
		return [99].values();
	}
}

function sparseArray() {
	const source = new Slots(6);
	source[1] = undefined;
	source[5] = 5;
	return Object.defineProperty(source, 2, { value: 20 });
}

class Ticket {
	own = "open";

	get inherited() {
		return "closed";
	}
}

const ignored = Symbol("ignored");
const typed = Object.assign(new Float16Array([2.5, 1]), {
	[Symbol.iterator]: () => [99].values(),
	label: "ignored",
});
const iterable = {
	rows: [3, 1],
	*[Symbol.iterator]() {
		yield* this.rows;
	},
};
const callbackSource = Object.assign(() => "unused", { status: "ready" });

const inputs: readonly (readonly [
	name: string,
	make: () => Collection,
	values: readonly unknown[],
	keys: readonly unknown[],
])[] = [
	["dense array", () => [2, 1], [2, 1], [0, 1]],
	["own enumerable array slots", sparseArray, [undefined, 5], [1, 5]],
	["string code points", () => "a😀b", ["a", "😀", "b"], [0, 1, 2]],
	["typed array", () => typed, [2.5, 1], [0, 1]],
	["bigint typed array", () => BigInt64Array.of(2n), [2n], [0]],
	["Map", () => map, [2, 1], ["second", "first"]],
	["Set", () => set, ["second", "first"], ["second", "first"]],
	[
		"tagged Map iterable",
		() => taggedMap,
		[
			["second", 2],
			["first", 1],
		],
		[0, 1],
	],
	["tagged Set iterable", () => taggedSet, ["second", "first"], [0, 1]],
	[
		"Map entries iterator",
		() => map.entries(),
		[
			["second", 2],
			["first", 1],
		],
		[0, 1],
	],
	["iterable receiver", () => iterable, [3, 1], [0, 1]],
	[
		"record",
		() => ({ status: "open", 2: "queued", [ignored]: "hidden" }),
		["queued", "open"],
		["2", "status"],
	],
	[
		"null-prototype record",
		() => Object.assign(Object.create(null), { status: "open" }),
		["open"],
		["status"],
	],
	["class instance", () => new Ticket(), ["open"], ["own"]],
	["function with own data", () => callbackSource, ["ready"], ["status"]],
	[
		"Date with own enumerable data",
		() => Object.assign(new Date(0), { rank: 1 }),
		[1],
		["rank"],
	],
	[
		"record with null iterator",
		() => ({ x: 1, [Symbol.iterator]: null }),
		[1],
		["x"],
	],
];

it.each(inputs)(
	"projects %s in collection order",
	(_name, make, values, keys) => {
		for (const [name, project] of projections) {
			const source = make();
			const visitedValues: unknown[] = [];
			const visitedKeys: unknown[] = [];
			const result = project(source, (value, key, collection) => {
				expect(collection, name).toBe(source);
				visitedValues.push(value);
				visitedKeys.push(key);
				return name === "countBy" ? 0 : -visitedValues.length;
			});
			expect(visitedValues, name).toStrictEqual(values);
			expect(visitedKeys, name).toStrictEqual(keys);
			if (name === "countBy") expect(result).toEqual({ 0: values.length });
			else if (name === "orderBy")
				expect(result).toStrictEqual(values.toReversed());
			else
				expect(result).toStrictEqual(
					name === "minBy" ? values.at(-1) : values[0],
				);
		}
	},
);

it("returns empty results when the collection has no entries", () => {
	const sources = [
		null,
		undefined,
		"",
		[],
		{},
		new Map(),
		new Set(),
		new Uint8Array(),
		true,
		3,
		3n,
		ignored,
		new Date(0),
		/ticket/u,
		new ArrayBuffer(4),
		new DataView(new ArrayBuffer(4)),
		Promise.resolve("unread"),
	];
	for (const source of sources) {
		const unexpected = () => {
			throw new Error("projected an empty collection");
		};
		const counts = countBy(source as Collection, unexpected);
		expect(Object.getPrototypeOf(counts)).toBeNull();
		expect(counts).toEqual({});
		expect(orderBy(source as Collection, [unexpected])).toStrictEqual([]);
		expect(minBy(source as Collection, unexpected)).toBeUndefined();
		expect(maxBy(source as Collection, unexpected)).toBeUndefined();
	}
});

it.each(projections)(
	"%s observes changes to future array slots",
	(_name, project) => {
		const source = Array<number>(4);
		source[0] = 1;
		source[1] = 2;
		source[2] = 3;
		const visits: [unknown, unknown][] = [];
		project(source, (value, key) => {
			visits.push([value, key]);
			if (key === 0) {
				source[1] = 20;
				Reflect.deleteProperty(source, 2);
				source[3] = 30;
				source[4] = 40;
			}
			return 0;
		});
		expect(visits).toStrictEqual([
			[1, 0],
			[20, 1],
			[30, 3],
		]);
	},
);

it.each(projections)(
	"%s closes a generator when the callback throws",
	(_name, project) => {
		const sentinel = new Error("stop");
		let closed = false;
		function* source() {
			try {
				yield 1;
				yield 2;
			} finally {
				closed = true;
			}
		}
		let thrown: unknown;
		try {
			project(source(), () => {
				throw sentinel;
			});
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toBe(sentinel);
		expect(closed).toBe(true);
	},
);

it("reads surviving values after a long gap and skips deleted slots", () => {
	const source = Array<number>(10_000);
	source[1_000] = 1;
	source[2_000] = 2;
	source[3_000] = 3;
	const counts = countBy(source, (value, key) => {
		if (key === 1_000) {
			source[2_000] = 20;
			Reflect.deleteProperty(source, 3_000);
			source[4_000] = 4;
		}
		return value;
	});
	expect({ ...counts }).toStrictEqual({ 1: 1, 20: 1 });
});

it("countBy merges number and string property keys and keeps symbol and built-in names", () => {
	const symbol = Symbol("ticket");
	const counts = countBy(
		[1, "1", "__proto__", "toString", symbol, symbol] as const,
		(value) => value,
	);
	expectTypeOf<typeof counts>().toEqualTypeOf<
		Partial<Record<1 | "1" | "__proto__" | "toString" | typeof symbol, number>>
	>();
	expect(Object.getPrototypeOf(counts)).toBeNull();
	expect({ ...counts }).toStrictEqual({
		1: 2,
		["__proto__"]: 1,
		toString: 1,
		[symbol]: 2,
	});
});

const rows = [
	{ id: "first", queue: "b", rank: 2 },
	{ id: "missing", queue: undefined, rank: 2 },
	{ id: "other", queue: "a", rank: 4 },
	{ id: "tie", queue: "b", rank: 2 },
	{ id: "lower", queue: "b", rank: 1 },
	{ id: "null", queue: null, rank: 1 },
] as const;
type Row = (typeof rows)[number];
const sortCases: readonly (readonly [
	string,
	number,
	readonly SortOrder[] | undefined,
	readonly Row["id"][],
])[] = [
	[
		"no projections",
		0,
		undefined,
		["first", "missing", "other", "tie", "lower", "null"],
	],
	[
		"default ascending",
		1,
		undefined,
		["other", "first", "tie", "lower", "missing", "null"],
	],
	[
		"descending then default ascending",
		2,
		["desc"],
		["lower", "first", "tie", "other", "null", "missing"],
	],
	[
		"ascending then descending",
		2,
		["asc", "desc"],
		["other", "first", "tie", "lower", "missing", "null"],
	],
];

it.each(sortCases)("orderBy with %s", (_name, keyCount, orders, ids) => {
	const source = rows.map((row) => ({ ...row }));
	const visits: [Row["id"], string][] = [];
	const projected = orderBy(
		source,
		[
			(row: Row) => {
				visits.push([row.id, "queue"]);
				return row.queue;
			},
			(row: Row) => {
				visits.push([row.id, "rank"]);
				return row.rank;
			},
		].slice(0, keyCount),
		orders,
	);
	expect(projected.map(({ id }) => id)).toStrictEqual(ids);
	for (const [index, id] of ids.entries()) {
		expect(projected[index]).toBe(source.find((row) => row.id === id));
	}
	expect(projected).not.toBe(source);
	expect(source).toStrictEqual(rows);
	expect(visits).toStrictEqual(
		rows.flatMap(({ id }) =>
			["queue", "rank"].slice(0, keyCount).map((key) => [id, key]),
		),
	);
});

it.each([
	[
		"mixed numeric keys",
		[2n ** 53n + 1n, 2 ** 53, -0, Infinity, -Infinity, 0n, 1.5, 1n],
		[-Infinity, -0, 0n, 1n, 1.5, 2 ** 53, 2n ** 53n + 1n, Infinity],
		-Infinity,
		Infinity,
	],
	[
		"UTF-16 string keys",
		["a", "😀", "B", "", "\uE000"],
		["", "B", "a", "😀", "\uE000"],
		"",
		"\uE000",
	],
] as const)("orders %s consistently", (_name, input, sorted, min, max) => {
	expect(orderBy(input, [(value) => value])).toStrictEqual(sorted);
	expect(minBy(input, (value) => value)).toBe(min);
	expect(maxBy(input, (value) => value)).toBe(max);
});

it("finds extrema across adjacent large keys", () => {
	const input = [2n ** 53n + 1n, 2 ** 53];
	expect(minBy(input, (value) => value)).toBe(2 ** 53);
	expect(maxBy(input, (value) => value)).toBe(2n ** 53n + 1n);
});

it.each([
	["keeps the first minimum", minBy, 1, 2],
	["keeps the first maximum", maxBy, 2, 1],
] as const)("%s and skips missing keys", (_name, find, best, other) => {
	const first = { score: best };
	const tie = { score: best };
	const missing = [{ score: null }, { score: undefined }];
	expect(
		find(
			[missing[0], { score: other }, first, tie, missing[1]],
			(row) => row.score,
		),
	).toBe(first);
	expect(find(missing, (row) => row.score)).toBeUndefined();
});

it.each([
	["NaN first", [NaN], RangeError],
	["NaN after a valid key", [1, NaN], RangeError],
	["string mixed with bigint", ["2", 1n], TypeError],
	["boolean key", [true], TypeError],
	["symbol key", [ignored], TypeError],
	["object key", [new Date(0)], TypeError],
] as const)("rejects %s", (_name, keys, error) => {
	expect(() => minBy(keys, (key) => key as SortKey)).toThrow(error);
	expect(() => maxBy(keys, (key) => key as SortKey)).toThrow(error);
	expect(() =>
		orderBy(keys, [(_, index) => index, (key) => key as SortKey]),
	).toThrow(error);
});

const key = () => 1;
const invalidOptions: readonly (readonly [
	string,
	readonly (() => SortKey)[],
	readonly SortOrder[],
])[] = [
	["key list is not an array", key as never, []],
	["key list has a hole", Array<never>(1), []],
	["key list has a non-function", ["rank" as never], []],
	["orders is not an array", [key], false as never],
	["orders has too many entries", [key], ["asc", "desc"]],
	["orders has a hole", [key], Array<never>(1)],
	[
		"orders contains an invalid indexed entry",
		[key],
		Object.assign(["up" as never], {
			[Symbol.iterator]: () => ["asc"].values(),
		}),
	],
];

it.each(invalidOptions)(
	"orderBy rejects invalid options before reading data when %s",
	(_name, keys, orders) => {
		let reads = 0;
		const source = {
			get rank() {
				return ++reads;
			},
		};
		expect(() => orderBy(source, keys, orders)).toThrow(TypeError);
		expect(reads).toBe(0);
	},
);

it.each(singleKey)(
	"%s rejects a non-function before visiting",
	(_name, project) => {
		let reads = 0;
		const source = {
			get rank() {
				return ++reads;
			},
		};
		expect(() => project([], "rank" as never)).toThrow(TypeError);
		expect(() => project(source, "rank" as never)).toThrow(TypeError);
		expect(reads).toBe(0);
	},
);
