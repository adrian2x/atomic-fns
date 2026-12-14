import { describe, expect, it } from "vitest";
import {
	chunk,
	difference,
	differenceBy,
	differenceWith,
	dropWhile,
	intersection,
	intersectionBy,
	range,
	remove,
	takeWhile,
	union,
	unionBy,
	uniqBy,
	uniqWith,
	xor,
	xorBy,
	zip,
} from "../src/array/index.ts";
import { sparse } from "./sparse.ts";

describe("chunk", () => {
	it("creates independent arrays and preserves holes", () => {
		const xs = sparse(3, { 0: 1, 2: 2 });
		const chunks = chunk(xs, 2);
		expect(chunks).toStrictEqual([sparse(2, { 0: 1 }), [2]]);
		expect([...xs]).toEqual([1, undefined, 2]);
		expect(Object.keys(xs)).toEqual(["0", "2"]);
		expect(chunks[0]).not.toBe(xs);
	});

	it("preserves array species", () => {
		class Chunks extends Array<number> {}
		class Input extends Array<number> {}
		Object.defineProperty(Input, Symbol.species, { value: Chunks });

		const chunks = chunk(new Input(1, 2, 3), 2);
		expect(chunks).toStrictEqual([new Chunks(1, 2), Chunks.of(3)]);
	});

	it("returns string chunks for string inputs", () => {
		expect(chunk("abc" as never, 2)).toStrictEqual(["ab", "c"]);
	});

	it("returns typed array chunks for typed array inputs", () => {
		expect(chunk(new Uint16Array([1, 2, 3]) as never, 2)).toStrictEqual([
			new Uint16Array([1, 2]),
			new Uint16Array([3]),
		]);
	});

	it("splits into pieces of size, the last holding the rest", () => {
		expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
		expect(chunk([], 3)).toEqual([]);
	});

	it.each([
		{ get: () => 9, configurable: true },
		{ value: 9, configurable: true },
	])("creates own chunk elements over an inherited index: %o", (descriptor) => {
		const xs = [1, 2];
		let chunks: number[][];
		Object.defineProperty(Array.prototype, "1", descriptor);
		try {
			chunks = chunk(xs, 2);
		} finally {
			Reflect.deleteProperty(Array.prototype, "1");
		}
		expect(chunks).toStrictEqual([[1, 2]]);
		expect(Object.getOwnPropertyDescriptor(chunks[0], "1")).toEqual({
			value: 2,
			configurable: true,
			enumerable: true,
			writable: true,
		});
	});

	it("refuses a size that is not a positive integer", () => {
		for (const size of [0, -1, 1.5, NaN, Infinity]) {
			expect(() => chunk([1], size)).toThrow(RangeError);
		}
	});

	it("refuses a huge sparse array instead of expanding its holes", () => {
		expect(() => chunk(sparse(2 ** 32 - 1, { 0: "x" }), 1)).toThrow(
			new RangeError("sparse array too large"),
		);
	});
});

describe("zip", () => {
	it("builds rows as long as the longest input", () => {
		expect(zip(["a", "b"], [1, 2])).toEqual([
			["a", 1],
			["b", 2],
		]);
		expect(zip(["a"], [1, 2])).toEqual([
			["a", 1],
			[undefined, 2],
		]);
		expect(zip()).toEqual([]);
	});

	it("undoes itself", () => {
		const rows = zip(["a", "b"], [1, 2]);
		expect(zip(...rows)).toEqual([
			["a", "b"],
			[1, 2],
		]);
	});

	it("infers widened row types", () => {
		const rows = zip(["a"], [1]);
		rows.push(["b", 2]);
		expect(rows).toEqual([
			["a", 1],
			["b", 2],
		]);
	});

	it("refuses a huge sparse input instead of expanding its holes", () => {
		expect(() => zip(["a"], sparse(2 ** 32 - 1, { 0: "x" }))).toThrow(
			new RangeError("sparse array too large"),
		);
		expect(() => zip({ length: 2 ** 32 - 1 } as never)).toThrow(
			new RangeError("sparse array too large"),
		);
	});
});

describe("range", () => {
	it("follows Python bounds", () => {
		expect(range(4)).toEqual([0, 1, 2, 3]);
		expect(range(1, 4)).toEqual([1, 2, 3]);
		expect(range(1, 10, 3)).toEqual([1, 4, 7]);
		expect(range(3, 0, -1)).toEqual([3, 2, 1]);
		expect(range(5, 1)).toEqual([]);
		expect(range(0)).toEqual([]);
	});

	it("computes each element from start, so fractional steps do not drift", () => {
		expect(range(0, 1, 0.1)).toHaveLength(10);
		expect(range(0, 1, 0.1)[9]).toBe(0.9);
		expect(range(0, 0.3, 0.1)).toEqual([0, 0.1, 0.2]);
	});

	it("stops before stop when rounding overcounts", () => {
		expect(range(0, 3 * 0.1, 0.1)).toEqual([0, 0.1, 0.2]);
	});

	it("refuses bad bounds and steps", () => {
		expect(() => range(0, 1, 0)).toThrow(RangeError);
		expect(() => range(0, 0, 0)).toThrow(RangeError);
		expect(() => range(5, 1, 0)).toThrow(RangeError);
		expect(() => range(NaN)).toThrow(RangeError);
		expect(() => range(0, Infinity)).toThrow(RangeError);
		expect(() => range(0, 1, Infinity)).toThrow(RangeError);
		expect(() => range("3" as never)).toThrow(TypeError);
	});

	it("refuses more numbers than an array can hold", () => {
		expect(() => range(0, 2 ** 40)).toThrow(RangeError);
	});
});

describe("remove", () => {
	it("returns removed elements and updates the array in place", () => {
		const xs = [1, 2, 3, 4];
		expect(remove(xs, (n) => n % 2 === 0)).toStrictEqual([2, 4]);
		expect(xs).toEqual([1, 3]);
		expect(remove(xs, () => false)).toStrictEqual([]);
		expect(xs).toEqual([1, 3]);
	});

	it("narrows the removed elements with a type guard", () => {
		const xs: (number | string)[] = [1, "a", 2];
		const numbers: number[] = remove(
			xs,
			(x): x is number => typeof x === "number",
		);
		expect(numbers).toEqual([1, 2]);
		expect(xs).toEqual(["a"]);
	});

	it("keeps every element the predicate kept when the predicate edits the array", () => {
		const xs = ["a", "b", "c", "d"];
		const removed = remove(xs, (_value, index, array) => {
			if (index === 1) delete array[0];
			return index === 0;
		});
		expect(removed).toEqual(["a"]);
		expect(xs).toEqual(["b", "c", "d"]);
	});

	it("passes (value, index, array) with the original indices", () => {
		const xs = ["a", "b", "c"];
		const seen: [string, number][] = [];
		remove(xs, (value, index, array) => {
			seen.push([value, index]);
			return array === xs && index === 0;
		});
		expect(seen).toEqual([
			["a", 0],
			["b", 1],
			["c", 2],
		]);
		expect(xs).toEqual(["b", "c"]);
	});

	it("skips holes", () => {
		const seen: number[] = [];
		remove(sparse(4, { 0: 1, 2: 3, 3: 4 }), (_value, index) => {
			seen.push(index);
			return false;
		});
		expect(seen).toEqual([0, 2, 3]);
	});

	it("keeps holes next to their neighbours", () => {
		const xs = sparse(4, { 0: 1, 2: 3, 3: 4 });
		expect(remove(xs, (_value, index) => index === 0)).toEqual([1]);
		expect(xs).toHaveLength(3);
		expect(0 in xs).toBe(false);
		expect(xs.slice(1)).toEqual([3, 4]);
	});

	it("stays linear on a huge sparse array", () => {
		const xs = sparse(2 ** 32 - 1, { 0: "x", 4000000000: "y" });
		expect(remove(xs, (value) => value === "x")).toEqual(["x"]);
		expect(xs).toHaveLength(2 ** 32 - 2);
		expect(xs[3_999_999_999]).toBe("y");
	});
});

describe("dropWhile and takeWhile", () => {
	it("split at the first element that fails", () => {
		expect(dropWhile([1, 2, 3, 1], (n) => n < 3)).toEqual([3, 1]);
		expect(takeWhile([1, 2, 3, 1], (n) => n < 3)).toEqual([1, 2]);
		expect(dropWhile([1, 2], () => true)).toEqual([]);
		expect(takeWhile([1, 2], () => true)).toEqual([1, 2]);
	});

	it("pass the index and the array", () => {
		const xs = ["a", "b", "c"];
		expect(takeWhile(xs, (_v, i, arr) => arr === xs && i < 2)).toEqual([
			"a",
			"b",
		]);
		expect(dropWhile(xs, (_v, i, arr) => arr === xs && i < 2)).toEqual(["c"]);
	});

	it("skip holes", () => {
		const seen: number[] = [];
		takeWhile(sparse(4, { 0: 1, 2: 3, 3: 4 }), (_value, index) => {
			seen.push(index);
			return true;
		});
		expect(seen).toEqual([0, 2, 3]);
	});

	it("leave a hole before the first failing element in the taken part", () => {
		const xs = sparse(4, { 0: 1, 2: 3, 3: 4 });
		const taken = takeWhile(xs, (n) => n === 1);
		expect(taken).toHaveLength(2);
		expect(1 in taken).toBe(false);
		expect(taken[0]).toBe(1);
		expect(dropWhile(xs, (n) => n === 1)).toEqual([3, 4]);
	});

	it("narrow takeWhile with a type guard", () => {
		const xs: (number | string)[] = [1, 2, "a", 3];
		const numbers: number[] = takeWhile(
			xs,
			(x): x is number => typeof x === "number",
		);
		expect(numbers).toEqual([1, 2]);
	});

	it("stay linear on a huge sparse array", () => {
		const xs = sparse(2 ** 32 - 1, { 0: 1, 4000000000: 2 });
		const taken = takeWhile(xs, () => true);
		expect(taken).toHaveLength(2 ** 32 - 1);
		expect(taken[4_000_000_000]).toBe(2);
		const dropped = dropWhile(xs, (n) => n === 1);
		expect(dropped).toHaveLength(2 ** 32 - 1 - 4_000_000_000);
		expect(dropped[0]).toBe(2);
	});
});

describe("uniqBy and uniqWith", () => {
	it("keep the first element for each key", () => {
		expect(uniqBy([2.1, 1.2, 2.3], Math.floor)).toEqual([2.1, 1.2]);
		expect(uniqBy([NaN, NaN, -0, 0], (n) => n)).toEqual([NaN, -0]);
		expect(uniqBy(new Set(["a", "bb", "c"]), (s) => s.length)).toEqual([
			"a",
			"bb",
		]);
	});

	it("uniqWith compares with the given function", () => {
		const a = { x: 1, y: 1 };
		expect(
			uniqWith([a, { x: 1, y: 2 }, { x: 2, y: 0 }], (p, q) => p.x === q.x),
		).toEqual([a, { x: 2, y: 0 }]);
	});

	it("uniqWith passes the element under test first and the kept element second", () => {
		expect(uniqWith(["ab", "a"], (a, b) => a.startsWith(b))).toEqual([
			"ab",
			"a",
		]);
		expect(uniqWith(["a", "ab"], (a, b) => a.startsWith(b))).toEqual(["a"]);
	});
});

describe("difference", () => {
	it("drops the values the other arrays hold, with SameValueZero", () => {
		expect(difference([1, 2, 3], [2], [3])).toEqual([1]);
		expect(difference([NaN, 1], [NaN])).toEqual([1]);
	});

	it("drops duplicates within its first array", () => {
		expect(difference([2, 1, 2, 3], [2])).toEqual([1, 3]);
		expect(difference([1, 3, 1], [2])).toEqual([1, 3]);
		expect(differenceBy([1.1, 1.9], [], Math.floor)).toEqual([1.1]);
	});

	it("compares objects by identity", () => {
		const a = { id: 1 };
		expect(difference([a, { id: 1 }], [{ id: 1 }])).toHaveLength(2);
		expect(difference([a], [a])).toEqual([]);
	});
});

describe("intersection", () => {
	it("keeps the distinct values of the first array that every other array holds", () => {
		expect(intersection([2, 1, 2], [2, 3], [4, 2])).toEqual([2]);
		expect(intersection([-0], [0])).toEqual([-0]);
		expect(intersection()).toEqual([]);
	});
});

describe("union", () => {
	it("keeps the distinct values of all arrays in order of first appearance", () => {
		expect(union([2], [1, 2], [3])).toEqual([2, 1, 3]);
	});
});

describe("xor", () => {
	it("keeps the distinct values exactly one array holds", () => {
		expect(xor([2, 1], [2, 3])).toEqual([1, 3]);
		expect(xor([1, 1], [2])).toEqual([1, 2]);
		expect(xor([1], [1], [1])).toEqual([]);
		expect(xor([1, 2], [2, 3], [3, 4])).toEqual([1, 4]);
	});

	it("keeps first representatives and counts repeated inputs by position", () => {
		const repeated = [NaN, 1];
		expect(xor([-0, 0, NaN], repeated, repeated)).toEqual([-0]);
		expect(xor([NaN, NaN])).toEqual([NaN]);
	});

	it("rejects a noniterable array-like in xor", () => {
		expect(() => xor({ 0: 1, length: 1 } as never)).toThrow(TypeError);
	});

	it("rejects a noniterable array-like in xorBy", () => {
		expect(() => xorBy([2], { 0: 1, length: 1 } as never, Math.floor)).toThrow(
			TypeError,
		);
	});

	it("reads one-shot iterators once", () => {
		expect(xor(new Set([1, 2]).values(), [2, 3])).toEqual([1, 3]);
		expect(xor(new Set([1, 2]).values(), new Set([2, 3]).values())).toEqual([
			1, 3,
		]);
	});

	it("calls the key function once per item and keeps the first value for each surviving key", () => {
		const calls: number[] = [];
		const floor = (n: number) => {
			calls.push(n);
			return Math.floor(n);
		};
		expect(xorBy([2.9, 2.1, 3.2], [3.4, 4.7], [3.8], floor)).toEqual([
			2.9, 4.7,
		]);
		expect(calls).toEqual([2.9, 2.1, 3.2, 3.4, 4.7, 3.8]);
	});

	it("counts only the items yielded at each position when a generator is repeated", () => {
		function* values() {
			yield 1;
			yield 2;
			yield 1;
		}
		const input = values();
		expect(xor(input, [2, 3], input)).toEqual([1, 3]);
	});

	it("accepts an arguments object as an iterable", () => {
		function fromArguments(..._values: number[]) {
			// biome-ignore lint/complexity/noArguments: exercise a native arguments object.
			return xor<number>(arguments, [2, 3]);
		}
		expect(fromArguments(1, 2, 1)).toEqual([1, 3]);
	});

	it("closes a generator when the key function throws", () => {
		let closed = false;
		function* values() {
			try {
				yield 1;
				yield 2;
			} finally {
				closed = true;
			}
		}
		const error = new Error("key failed");
		expect(() =>
			xorBy(values(), () => {
				throw error;
			}),
		).toThrow(error);
		expect(closed).toBe(true);
	});
});

describe("the By and With forms", () => {
	it("the By forms take the key function last", () => {
		expect(differenceBy([2.1, 1.2], [2.3], Math.floor)).toEqual([1.2]);
		expect(intersectionBy([2.1, 1.2], [2.3], Math.floor)).toEqual([2.1]);
		expect(unionBy([2.1], [1.2, 2.3], Math.floor)).toEqual([2.1, 1.2]);
	});

	it("differenceWith takes the equality function last", () => {
		const eq = (a: { x: number }, b: { x: number }) => a.x === b.x;
		expect(
			differenceWith([{ x: 1 }, { x: 2 }, { x: 2 }], [{ x: 1 }], eq),
		).toEqual([{ x: 2 }]);
		expect(
			differenceWith(
				[{ x: 1 }, { x: 2 }, { x: 3 }],
				[{ x: 1 }],
				[{ x: 3 }],
				eq,
			),
		).toEqual([{ x: 2 }]);
	});

	it("refuse a last argument that is not a function", () => {
		const message = "the last argument must be a key function, got object";
		expect(() => differenceBy([], [1] as never)).toThrow(
			new TypeError(message),
		);
		expect(() => intersectionBy([], [1] as never)).toThrow(
			new TypeError(message),
		);
		expect(() => unionBy([], [] as never)).toThrow(new TypeError(message));
		expect(() => xorBy([], [] as never)).toThrow(new TypeError(message));
		expect(() => differenceWith([], [] as never)).toThrow(
			new TypeError(
				"the last argument must be an equality function, got object",
			),
		);
	});
});

it("chunk ignores an overridden slice", () => {
	const xs = Object.assign([1, 2], { slice: () => [9] });
	expect(chunk(xs, 1)).toEqual([[1], [2]]);
});

it("chunk rejects non-numeric sizes with TypeError", () => {
	for (const size of ["2", null, undefined, true, 2n, Symbol("size")]) {
		expect(() => chunk([1], size as never)).toThrow(TypeError);
	}
});

it("chunk rejects a size object without coercion", () => {
	const size = {
		[Symbol.toPrimitive]() {
			throw new Error("coerced size");
		},
	};
	expect(() => chunk([1], size as never)).toThrow(TypeError);
});

it("range rejects a null step", () => {
	expect(() => range(0, 2, null as never)).toThrow(TypeError);
});

it("range handles overflowing distances and step products", () => {
	const max = Number.MAX_VALUE;
	const step = max * 0.75;
	expect(range(-max, max, max)).toEqual([-max, 0]);
	expect(range(max, -max, -max)).toEqual([max, 0]);
	expect(range(-max, max, step)).toEqual([
		-max,
		step - max,
		(step - max / 2) * 2,
	]);
	expect(() => range(-max, max)).toThrow(RangeError);
});

it("remove preserves the array when an index cannot be deleted", () => {
	const xs = Object.defineProperty([1, 2, 3], "1", { configurable: false });
	expect(() => remove(xs, (n) => n === 1)).toThrow(TypeError);
	expect(xs).toEqual([1, 2, 3]);
});

it("remove preserves the array when kept indices cannot be recreated", () => {
	const xs = Object.preventExtensions([1, 2, 3]);
	expect(() => remove(xs, (n) => n === 1)).toThrow(TypeError);
	expect(xs).toEqual([1, 2, 3]);
});

it.each([
	["remove", () => remove([], "key" as never)],
	["dropWhile", () => dropWhile([], "key" as never)],
	["takeWhile", () => takeWhile([], "key" as never)],
	["uniqBy", () => uniqBy([], "key" as never)],
	["uniqWith", () => uniqWith([], "key" as never)],
] as const)("%s validates its callback on empty input", (_name, run) => {
	expect(run).toThrow(TypeError);
});

it("range keeps the first element when the count ratio underflows", () => {
	expect(range(0, Number.MIN_VALUE, Number.MAX_VALUE)).toEqual([0]);
});

it("range retains the candidate below a rounded exclusive bound", () => {
	const step = 2 ** 1023;
	const stop = step + 2 ** 971;
	expect(range(-step, stop, step)).toEqual([-step, 0, step]);
	expect(range(step, -stop, -step)).toEqual([step, 0, -step]);
});

it("remove writes moved elements as own properties without invoking inherited setters", () => {
	class Numbers extends Array<number> {}
	const xs = new Numbers(1, 2);
	let setterCalls = 0;
	Object.defineProperty(Numbers.prototype, "0", {
		set() {
			setterCalls++;
		},
	});
	expect(remove(xs, (n) => n === 1)).toEqual([1]);
	expect(Object.getOwnPropertyDescriptor(xs, "0")?.value).toBe(2);
	expect(setterCalls).toBe(0);
	expect(xs).toHaveLength(1);
});

it("remove retains elements when Object.prototype has a get property", () => {
	const xs = [1, 2, 3];
	let removed: number[];
	Object.defineProperty(Object.prototype, "get", {
		value() {},
		configurable: true,
	});
	try {
		removed = remove(xs, (n) => n === 1);
	} finally {
		Reflect.deleteProperty(Object.prototype, "get");
	}
	expect(removed).toEqual([1]);
	expect(xs).toEqual([2, 3]);
});

it("keeps ordinary list predicates on own enumerable indices", () => {
	class Numbers extends Array<number> {}
	const xs = new Numbers(3);
	Object.defineProperty(Numbers.prototype, "0", { value: 10 });
	Object.defineProperty(xs, "1", { value: 20, configurable: true });
	xs[2] = 30;

	const seen: number[] = [];
	const predicate = (value: number) => {
		seen.push(value);
		return true;
	};
	expect(takeWhile(xs, predicate)).toStrictEqual(sparse(3, { 2: 30 }));
	expect(dropWhile(xs, predicate)).toStrictEqual([]);
	expect(remove(xs, predicate)).toStrictEqual([30]);
	expect(seen).toStrictEqual([30, 30, 30]);
});

it("remove skips indices added after its sparse snapshot", () => {
	const xs = sparse(303, { 300: 1 });
	const removed = remove(xs, (_value, index, array) => {
		if (index === 300) array[302] = 2;
		return true;
	});
	expect(removed).toEqual([1]);
	expect(xs).toStrictEqual(sparse(302, {}));
});

it.each([
	["takeWhile", takeWhile, sparse(500, { 300: 1 })],
	["dropWhile", dropWhile, [2]],
] as const)(
	"%s skips indices added after its sparse snapshot",
	(_name, slice, expected) => {
		const xs = sparse(501, { 300: 1, 500: 2 });
		const seen: number[] = [];
		expect(
			slice(xs, (_value, index) => {
				seen.push(index);
				if (index === 300) xs[302] = 3;
				return index === 300;
			}),
		).toStrictEqual(expected);
		expect(seen).toEqual([300, 500]);
	},
);
