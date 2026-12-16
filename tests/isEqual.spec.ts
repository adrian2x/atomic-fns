import { runInNewContext } from "node:vm";
import { expect, expectTypeOf, it } from "vitest";
import { isEqual, isEqualWith } from "../src/object/index.ts";
import type { EqualityCustomizer } from "../src/object/isEqual.ts";
import { sparse } from "./sparse.ts";

class Point {
	x: number;
	y: number;
	constructor(x: number, y: number) {
		this.x = x;
		this.y = y;
	}
}

function args(..._values: unknown[]) {
	// biome-ignore lint/complexity/noArguments: compare actual arguments objects
	return arguments;
}

function ring(length: number) {
	const first: { next?: unknown } = {};
	let node = first;
	for (let i = 1; i < length; i++) node = node.next = {} as { next?: unknown };
	node.next = first;
	return first;
}

const defer = () => undefined;

function compare(
	rows: [label: string, a: unknown, b: unknown, equal: boolean][],
) {
	for (const [label, a, b, equal] of rows) {
		expect(isEqual(a, b), label).toBe(equal);
		expect(isEqualWith(a, b, defer), `defer - ${label}`).toBe(equal);
	}
}

it("isEqual and isEqualWith compare primitives, records and indexed values", () => {
	const tag = Symbol("tag");
	const scalars = [null, undefined, true, "", "𝄞", 1n, tag];
	const hidden = Object.defineProperties(
		{ a: 1 },
		{
			b: { value: 2 },
			[tag]: { value: 3 },
		},
	);
	const hole = new Array(1);
	const gap = (last: number) => sparse(3, { 0: 1, 2: last });
	class List extends Array<number> {}
	List.prototype[0] = 1;
	const inherited = new List(1);
	const own = List.of(1);
	expect(Object.hasOwn(inherited, 0)).toBe(false);
	expect(Object.hasOwn(own, 0)).toBe(true);
	compare([
		["NaN", NaN, NaN, true],
		["signed zero", 0, -0, true],
		["different infinities", Infinity, -Infinity, false],
		["nullish", null, undefined, false],
		["number and bigint", 1, 1n, false],
		["number and string", 1, "1", false],
		["boolean and number", false, 0, false],
		["symbol identity", tag, Symbol("tag"), false],
		["scalar list", scalars, scalars.slice(), true],
		["nested example", { a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }, true],
		["key order", { a: 1, b: 2 }, { b: 2, a: 1 }, true],
		["symbol key", { [tag]: [NaN] }, { [tag]: [NaN] }, true],
		["symbol value", { [tag]: 1 }, { [tag]: 2 }, false],
		["extra key", { a: 1 }, { a: 1, b: undefined }, false],
		["key presence", { a: undefined }, { b: undefined }, false],
		["hidden keys", hidden, { a: 1 }, true],
		["null prototype", Object.create(null), {}, true],
		[
			"getter value",
			{
				get id() {
					return 1;
				},
			},
			{ id: 1 },
			true,
		],
		["array length", [], [undefined], false],
		["array order", [1, 2], [2, 1], false],
		[
			"nonenumerable index",
			Object.defineProperty([0], "0", { value: 1, enumerable: false }),
			[1],
			true,
		],
		["inherited index", inherited, own, true],
		["hole", hole, [undefined], true],
		["missing left", hole, [1], false],
		["missing right", [1], hole, false],
		["after a gap", gap(2), gap(3), false],
		["array metadata", Object.assign(gap(2), { extra: true }), gap(2), true],
		["array-like record", [1], { 0: 1, length: 1 }, false],
		["arguments", args(1, [2]), args(1, [2]), true],
		["argument count", args(1), args(1, 2), false],
		["arguments and array", args(1), [1], false],
		["arguments and record", args(1), { 0: 1 }, false],
	]);
});

it("isEqual and isEqualWith use membership for Map keys and Set members", () => {
	class Index extends Map<number, number> {}
	class List extends Array<number> {}
	const key = {};
	const left = new Map<unknown, unknown>([
		[key, { id: 1 }],
		[NaN, 2],
	]);
	const right = new Map<unknown, unknown>([
		[NaN, 2],
		[key, { id: 1 }],
	]);
	compare([
		["Map example", new Map([[1, NaN]]), new Map([[1, NaN]]), true],
		["reversed entries", left, right, true],
		["distinct keys", new Map([[{}, 1]]), new Map([[{}, 1]]), false],
		["absent key", new Map([[1, undefined]]), new Map([[2, undefined]]), false],
		["different value", new Map([[1, 1]]), new Map([[1, 2]]), false],
		["Map size", new Map(), left, false],
		["Set order", new Set([0, key, NaN]), new Set([NaN, key, -0]), true],
		["distinct members", new Set([{}]), new Set([{}]), false],
		["Set size", new Set([1]), new Set([1, 2]), false],
		["same subclass", new Index([[1, 1]]), new Index([[1, 1]]), true],
		["Map subclass", new Index(), new Map(), false],
		["array subclass", List.from([1]), [1], false],
	]);
});

it("isEqual and isEqualWith compare native values and visible storage", () => {
	const at = (pattern: RegExp, lastIndex: number) =>
		Object.assign(pattern, { lastIndex });
	const bytes = (...values: number[]) => new Uint8Array(values).buffer;
	const view = new DataView(bytes(0, 1, 2, 3), 1, 2);
	compare([
		["time", new Date(1), new Date(2), false],
		["invalid dates", new Date(NaN), new Date(NaN), true],
		["source", /a/, /b/, false],
		["flags", /a/g, /a/i, false],
		["same position", at(/a/g, 1), at(/a/g, 1), true],
		["plain lastIndex", at(/a/, 1), /a/, false],
		["global position", at(/a/g, NaN), /a/g, false],
		["sticky position", at(/a/y, 1), /a/y, false],
		["global lastIndex", at(/a/g, NaN), at(/a/g, NaN), true],
		["sticky lastIndex", at(/a/y, -0), /a/y, true],
		["boxed number", Object(1), Object(2), false],
		["boxed NaN", Object(NaN), Object(NaN), true],
		["boxed boolean", Object(false), Object(false), true],
		["boxed bigint", Object(1n), Object(2n), false],
		["boxed symbol", Object(Symbol("a")), Object(Symbol("a")), false],
		["boxed string", Object("a"), Object("a"), true],
		["box and primitive", Object("a"), "a", false],
		["buffer contents", bytes(1, 2), bytes(1, 2), true],
		["buffer length", bytes(1), bytes(1, 0), false],
		["changed byte", bytes(1), bytes(0), false],
		["view window", view, new DataView(bytes(1, 2)), true],
		["view contents", view, new DataView(bytes(1, 3)), false],
		["integer view", new Uint8Array([1, 2]), new Uint8Array([1, 2]), true],
		["element type", new Uint8Array([1]), new Int8Array([1]), false],
		["byte length", new Uint8Array([1]), new Uint8Array([1, 0]), false],
		[
			"signed bigint window",
			new BigInt64Array([0n, -1n]).subarray(1),
			new BigInt64Array([-1n]),
			true,
		],
		[
			"unsigned bigint mismatch",
			new BigUint64Array([2n ** 63n]),
			new BigUint64Array([2n ** 63n + 1n]),
			false,
		],
		[
			"float values",
			new Float64Array([0, NaN]),
			new Float64Array([-0, NaN]),
			true,
		],
		["float length", new Float64Array(1), new Float64Array(2), false],
		[
			"float mismatch",
			new Float32Array([1, 2]),
			new Float32Array([1, 3]),
			false,
		],
	]);
});

it("isEqual and isEqualWith compare error details and ignore engine locations", () => {
	const error = (cause: unknown) => new Error("x", { cause });
	const coded = (code: number) => Object.assign(new Error("x"), { code });
	const located = Object.defineProperty(
		Object.assign(new Error("x"), { line: 1, column: 2, sourceURL: "a.js" }),
		"stack",
		{ value: "trace", enumerable: true },
	);
	const cyclic = () => {
		const value = new Error("x");
		return Object.assign(value, { cause: value });
	};
	compare([
		["message", new Error("x"), new Error("y"), false],
		["class", new TypeError("x"), new Error("x"), false],
		[
			"name",
			Object.defineProperty(new Error("x"), "name", { value: "Custom" }),
			new Error("x"),
			false,
		],
		["cause", error([1]), error([1]), true],
		["different cause", error(1), error(2), false],
		["cause presence", error(undefined), new Error("x"), false],
		["cyclic cause", cyclic(), cyclic(), true],
		["aggregate", new AggregateError([1]), new AggregateError([1]), true],
		[
			"aggregate members",
			new AggregateError([1]),
			new AggregateError([2]),
			false,
		],
		["extra field", coded(1), new Error("x"), false],
		["field value", coded(1), coded(2), false],
		["locations", located, new Error("x"), true],
	]);
});

it("isEqual and isEqualWith compare tagged foreign errors and reparented errors by content", () => {
	const tagged = (message: string) =>
		runInNewContext(`(() => {
			class Fault extends Error { get [Symbol.toStringTag]() { return "Fault"; } }
			return new Fault(${JSON.stringify(message)});
		})()`);
	const reparented = (message: string) =>
		Object.setPrototypeOf(new TypeError(message), Object.prototype);
	compare([
		["tagged foreign errors", tagged("x"), tagged("x"), true],
		["tagged foreign messages", tagged("x"), tagged("y"), false],
		["reparented errors", reparented("x"), reparented("x"), true],
		["reparented messages", reparented("x"), reparented("y"), false],
	]);
});

it("isEqual and isEqualWith distinguish foreign content from identity", () => {
	const foreign = runInNewContext(`({
		record: { a: [1] }, date: new Date(5), error: new RangeError("x"),
		view: new Uint8Array([1]), map: new Map([[1, 2]]), set: new Set([1]),
		point: new (class Point { x = 1; y = 2 })(), tagged: { [Symbol.toStringTag]: "Invoice" }
	})`);
	const point = new Point(1, 2);
	const fn = () => 1;
	const promise = Promise.resolve(1);
	compare([
		["foreign record", foreign.record, { a: [1] }, true],
		["foreign date", foreign.date, new Date(5), true],
		["foreign error", foreign.error, new RangeError("x"), true],
		["foreign view", foreign.view, new Uint8Array([1]), true],
		["foreign Map", foreign.map, new Map([[1, 2]]), true],
		["foreign Set", foreign.set, new Set([1]), true],
		["foreign instance", foreign.point, point, false],
		["foreign identity", foreign.point, foreign.point, true],
		[
			"tagged record",
			foreign.tagged,
			{ [Symbol.toStringTag]: "Invoice" },
			false,
		],
		["class example", point, new Point(1, 2), false],
		["shared identities", [point, fn, promise], [point, fn, promise], true],
		["functions", fn, () => 1, false],
		["promises", promise, Promise.resolve(1), false],
		["iterators", [1].values(), [1].values(), false],
	]);
});

it("isEqual and isEqualWith compare cyclic and shared values by content", () => {
	const loop = (value: number) => {
		const array: unknown[] = [];
		array.push(array, value);
		return array;
	};
	const a = { id: 1 };
	const b = { id: 1 };
	const c = { id: 2 };
	const [d, e, f, g] = [{ id: 1 }, { id: 1 }, { id: 1 }, { id: 1 }];
	compare([
		["cycles of different lengths", ring(2), ring(3), true],
		["cyclic arrays", loop(1), loop(1), true],
		["after a back edge", loop(1), loop(2), false],
		["repeated pair", [a, a], [b, b], true],
		["separate copies", [a, a], [b, { id: 1 }], true],
		["shared left", [a, a], [b, c], false],
		["shared right", [a, c], [b, b], false],
		["joined groups", [a, d, f, a, d, a], [b, e, g, d, f, g], true],
		["different groups", [a, c, a], [b, { id: 2 }, c], false],
	]);
});

it("isEqualWith lets a callback decide a pair before default comparison", () => {
	const byFields: EqualityCustomizer = (a, b) =>
		a instanceof Point && b instanceof Point
			? isEqual({ ...a }, { ...b })
			: undefined;
	const ignoreTimestamp: EqualityCustomizer = (_a, _b, key) =>
		key === "timestamp" ? true : undefined;
	const near: EqualityCustomizer = (a, b) =>
		typeof a === "number" && typeof b === "number"
			? Math.abs(a - b) <= 1
			: undefined;
	const vetoSecond: EqualityCustomizer = (x, y, key) =>
		key === "y" ? false : near(x, y, key);
	const acceptSet: EqualityCustomizer = (x, y) =>
		x instanceof Set && y instanceof Set ? true : undefined;
	const [a, b, c] = [{ v: 0 }, { v: 1 }, { v: 2 }];
	const p = new Point(1, 2);
	const q = new Point(1, 2);
	const rejectMember: EqualityCustomizer = (x) => (x === p ? false : undefined);
	const rows: [string, unknown, unknown, EqualityCustomizer, boolean][] = [
		["identity veto", a, a, () => false, false],
		["fields", [p], [q], byFields, true],
		["field mismatch", { p }, { p: new Point(1, 3) }, byFields, false],
		["timestamp", { timestamp: 1 }, { timestamp: 2 }, ignoreTimestamp, true],
		["missing field", { timestamp: 1 }, {}, ignoreTimestamp, false],
		["root override", { id: 1, extra: 2 }, { id: 1 }, () => true, true],
		["Set members", new Set([p]), new Set([q]), byFields, false],
		["Map keys", new Map([[p, 1]]), new Map([[q, 1]]), byFields, false],
		["skip members", new Set([p]), new Set([p]), rejectMember, true],
		["skip keys", new Map([[p, 1]]), new Map([[p, 1]]), rejectMember, true],
		["Set override", [new Set([p])], [new Set([q])], acceptSet, true],
		["near neighbors", [a, b], [b, c], near, true],
		["nontransitive", [a, b, a], [b, c, c], near, false],
		["repeated pair veto", { x: a, y: a }, { x: b, y: b }, vetoSecond, false],
	];
	for (const [label, left, right, customizer, expected] of rows)
		expect(isEqualWith(left, right, customizer), label).toBe(expected);
});

it("isEqualWith passes ordered values, keys and present indices from both arrays", () => {
	const tag = Symbol("tag");
	const mapKey = {};
	const first = sparse(6, { 0: 1, 2: 2, 5: 5 });
	const second = sparse(6, { 0: 1, 3: 3, 4: undefined, 5: 5 });
	const left = { [tag]: new Map([[mapKey, first]]) };
	const right = { [tag]: new Map([[mapKey, second]]) };
	const keys: unknown[] = [];
	const result = isEqualWith(left, right, (a, b, key) => {
		keys.push(key);
		if (key === 2) return a === 2 && b === undefined;
		if (key === 3) return a === undefined && b === 3;
		return undefined;
	});
	expect(result).toBe(true);
	expect(keys).toEqual([undefined, tag, mapKey, 0, 2, 3, 4, 5]);
	expect(keys[2]).toBe(mapKey);
});

it("isEqualWith calls a strict customizer without a receiver at every level", () => {
	const calls: unknown[] = [];
	const record = () => ({ values: new Uint8Array([1]) });
	isEqualWith(record(), record(), function (this: unknown, _a, _b, key) {
		calls.push([key, this]);
		return undefined;
	});
	expect(calls).toEqual([
		[undefined, undefined],
		["values", undefined],
		[0, undefined],
	]);
});

it("isEqualWith lets the customizer accept typed array elements by numeric index", () => {
	const left = {
		ids: new Uint16Array([0, 257, 513]).subarray(1),
		rates: new Float32Array([1.5, -0.5, NaN, -0]),
		counts: new BigInt64Array([1n, -2n]),
	};
	const right = {
		ids: new Uint16Array([257, 514]),
		rates: new Float32Array([1.5, 0.5, NaN, 0]),
		counts: new BigInt64Array([1n, 3n]),
	};
	const elements: unknown[] = [];
	const result = isEqualWith(left, right, (a, b, key) => {
		if (typeof key === "number") elements.push([key, a, b]);
		return key === 1 ? true : undefined;
	});
	expect(result).toBe(true);
	expect(elements).toEqual([
		[0, 257, 257],
		[1, 513, 514],
		[0, 1.5, 1.5],
		[1, -0.5, 0.5],
		[2, NaN, NaN],
		[3, -0, 0],
		[0, 1n, 1n],
		[1, -2n, 3n],
	]);
});

it("isEqualWith falls through at the next typed array mismatch", () => {
	const left = new BigUint64Array([1n, 2n, 3n]);
	const right = new BigUint64Array([4n, 5n, 6n]);
	const keys: unknown[] = [];
	const result = isEqualWith(left, right, (_a, _b, key) => {
		keys.push(key);
		return key === 0 ? true : undefined;
	});
	expect(result).toBe(false);
	expect(keys).toEqual([undefined, 0, 1]);
});

it("isEqualWith stops at a veto even for equal elements in distinct views of one buffer", () => {
	const values = new Uint8Array([1, 2]);
	const keys: unknown[] = [];
	const result = isEqualWith(values, values.subarray(), (_a, _b, key) => {
		keys.push(key);
		return key === 0 ? false : undefined;
	});
	expect(result).toBe(false);
	expect(keys).toEqual([undefined, 0]);
});

it("isEqualWith skips elements for identical or incompatible views and byte storage", () => {
	const bytes = new Uint8Array([1]);
	const rows: [string, unknown, unknown, boolean][] = [
		["identity", bytes, bytes, true],
		["length", bytes, new Uint8Array([1, 2]), false],
		["kind", bytes, new Int8Array([1]), false],
		[
			"different kind, same prototype",
			bytes,
			Reflect.construct(Int8Array, [[1]], Uint8Array),
			false,
		],
		[
			"DataView",
			new DataView(bytes.buffer),
			new DataView(new ArrayBuffer(1)),
			false,
		],
		["buffer", bytes.buffer, new ArrayBuffer(1), false],
	];
	for (const [label, left, right, expected] of rows) {
		const keys: unknown[] = [];
		const result = isEqualWith(left, right, (_a, _b, key) => {
			keys.push(key);
			return undefined;
		});
		expect(result, label).toBe(expected);
		expect(keys, label).toEqual([undefined]);
	}
});

it("isEqualWith stops at the first return to the root pair", () => {
	const keys: unknown[] = [];
	const result = isEqualWith(ring(1), ring(1), (_a, _b, key) => {
		keys.push(key);
		return undefined;
	});
	expect(result).toBe(true);
	expect(keys).toEqual([undefined, "next"]);
});

it("isEqualWith offers each shared pair again but visits its children once", () => {
	const a = { id: 1 };
	const b = { id: 1 };
	const keys: unknown[] = [];
	expect(
		isEqualWith([a, a], [b, b], (_a, _b, key) => {
			keys.push(key);
			return undefined;
		}),
	).toBe(true);
	expect(keys).toEqual([undefined, 0, "id", 1]);
});

it("isEqualWith remembers each partner of a shared value", () => {
	const a = { id: 1 };
	const [b, c, d] = [{ id: 0 }, { id: 1 }, { id: 2 }];
	const visits: unknown[] = [];
	const result = isEqualWith(
		[a, a, a, a, a, a],
		[b, c, d, d, c, b],
		(left, right, key) => {
			if (key !== "id") return undefined;
			visits.push(right);
			return Math.abs(Number(left) - Number(right)) <= 1;
		},
	);
	expect(result).toBe(true);
	expect(visits).toEqual([0, 1, 2]);
});

it("isEqualWith rejects non-functions and propagates callback errors", () => {
	// @ts-expect-error A customizer is required even for equal values.
	expect(() => isEqualWith(1, 1, undefined)).toThrow(TypeError);
	const failure = new RangeError("bad value");
	expect(() =>
		isEqualWith([1], [1], (_a, _b, key) => {
			if (key === 0) throw failure;
			return undefined;
		}),
	).toThrow(failure);
});

it("keeps the equality signatures", () => {
	expectTypeOf(isEqual).toEqualTypeOf<(a: unknown, b: unknown) => boolean>();
	expectTypeOf<EqualityCustomizer>().toEqualTypeOf<
		(a: unknown, b: unknown, key: unknown) => boolean | undefined
	>();
	expectTypeOf(isEqualWith).toEqualTypeOf<
		(a: unknown, b: unknown, customizer: EqualityCustomizer) => boolean
	>();
});
