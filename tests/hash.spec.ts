import { runInNewContext } from "node:vm";
import { expect, expectTypeOf, it } from "vitest";
import { hash, hashString, stableStringify } from "../src/hash/index.ts";
import { isEqual } from "../src/object/isEqual.ts";

const sparse: number[] = [];
sparse[1] = 1;
const shared = { a: 1 };
const cycle: Record<string, unknown> = {};
cycle.next = cycle;

class Point {
	x = 1;
}

const foreign = runInNewContext(`({
	record: { a: [1, { b: 2 }] }, date: new Date(5), regexp: /a/g,
	map: new Map([[2, { a: 2 }], [1, { a: NaN }]]), set: new Set(["a", 1]),
	bytes: new Uint8Array([1, 2]), buffer: new ArrayBuffer(4),
	boxed: Object(1), raw: JSON.rawJSON("1e+002")
})`);

it("hash reads tagged foreign errors and reparented errors by content", () => {
	const tagged = (message: string) =>
		runInNewContext(`(() => {
			class Fault extends Error { get [Symbol.toStringTag]() { return "Fault"; } }
			return new Fault(${JSON.stringify(message)});
		})()`);
	const reparented = (message: string) =>
		Object.setPrototypeOf(new TypeError(message), Object.prototype);
	for (const make of [tagged, reparented]) {
		expect(hash(make("x"))).toBe(hash(make("x")));
		expect(hash(make("x"))).not.toBe(hash(make("y")));
	}
});

it("hashString computes FNV-1a over UTF-8 with lone surrogates replaced", () => {
	expectTypeOf(hashString).toEqualTypeOf<(str: string) => number>();
	function reference(text: string): number {
		let fnv = 0x811c9dc5;
		for (const byte of new TextEncoder().encode(text)) {
			fnv = Math.imul(fnv ^ byte, 0x01000193);
		}
		return fnv >>> 0;
	}
	const message =
		"Meet me at the café after work 😀 I'll save you a seat.".repeat(3);
	const ascii = "The quick brown fox jumps over the lazy dog 0123456789!?";
	const vectors: [string, number][] = [
		["", 2166136261],
		["a", 3826002220],
		["foobar", 0xbf9cf968],
		["é", 0x1e9de8c1],
		["Ā", 0x779015e9],
		["€", 0x298f832b],
		["😀", 0x33a29608],
		["a\ud800b", 0x763177ed],
		["\udc00", 0x03479c4a],
		["x\ud83d", 0x978ebda8],
		[message, reference(message)],
		[ascii, reference(ascii)],
	];
	for (const [text, fnv] of vectors) expect(hashString(text)).toBe(fnv);
	// @ts-expect-error JavaScript callers can pass a non-string.
	expect(() => hashString(1)).toThrow(TypeError);
});

function args(..._values: unknown[]) {
	// biome-ignore lint/complexity/noArguments: arguments is a supported input
	return arguments;
}

it("hash gives equivalent values the same uint32 and respects identity", () => {
	expectTypeOf(hash).toEqualTypeOf<(value: unknown) => number>();
	const seven = (value: unknown) => [[[[[[[value]]]]]]];
	const cutoff = [shared, seven(shared)];
	// Identity-independent outputs from atomic-fns 2.1.0.
	const vectors: [unknown, number][] = [
		[{ a: [1, 2], b: "x" }, 0x298e27c4],
		[new Map([["a", 42]]), 0xa411d418],
		[new Set(["a", 1]), 0x1e392748],
		[new Uint8Array([0, 127, 255]), 0x66e3fb99],
		[[shared, shared], 0x7e69c2e9],
		[[shared, [shared]], 0xcfce552d],
		[cutoff, 0xff4d55de],
		[cycle, 0x14178d4d],
	];
	for (const [value, expected] of vectors) expect(hash(value)).toBe(expected);

	const key = Symbol("k");
	const pair: Record<string, unknown> = {};
	pair.next = { next: pair };
	const map = new Map<number, unknown>();
	map.set(1, map);
	const error = new Error("x");
	error.cause = error;
	const recursive = args(0);
	recursive[0] = recursive;
	const located = new Error("x");
	Object.assign(located, { line: 1, column: 2, sourceURL: "a.js" });
	Object.defineProperty(located, "stack", { value: "other", enumerable: true });
	let called = false;
	const method = () => {
		called = true;
	};
	const methods = { toJSON: method, valueOf: method, equals: method };
	const one = new Uint8Array([1]);
	const two = new Uint8Array([2]);
	const coded = (code: number) => Object.assign(new TypeError("x"), { code });
	class List extends Array<number> {}
	List.prototype[0] = 1;
	const equivalent: [unknown, unknown][] = [
		[0, -0],
		[NaN, Number.NaN],
		["a", "a"],
		[
			{ a: [1, 2], b: "x" },
			{ b: "x", a: [1, 2] },
		],
		[foreign.record, { a: [1, { b: 2 }] }],
		[Object.assign(Object.create(null), shared), shared],
		[{ [Symbol.for("k")]: 1 }, { [Symbol.for("k")]: 1 }],
		[methods, { ...methods }],
		[sparse, [undefined, 1]],
		[Object.defineProperty([], 0, { value: 1 }), [1]],
		[new List(1), List.of(1)],
		[
			[shared, shared],
			[{ a: 1 }, { a: 1 }],
		],
		[cutoff, [{ a: 1 }, seven({ a: 1 })]],
		[new Map([[1, NaN]]), new Map([[1, NaN]])],
		[
			new Map([
				[1, { a: NaN }],
				[2, { a: 2 }],
			]),
			foreign.map,
		],
		[new Map([[shared, 1]]), new Map([[shared, 1]])],
		[new Set([1, "a"]), foreign.set],
		[new Set([shared]), new Set([shared])],
		[new Date(5), foreign.date],
		[new Date(NaN), new Date(NaN)],
		[/a/g, foreign.regexp],
		[new Uint8Array([1, 2]), foreign.bytes],
		[new Float32Array([0, NaN]), new Float32Array([-0, NaN])],
		[new ArrayBuffer(4), foreign.buffer],
		[new DataView(foreign.bytes.buffer, 1), new DataView(two.buffer)],
		[Object(1), foreign.boxed],
		[Object("a"), Object("a")],
		[Object(false), Object(false)],
		[Object(1n), Object(1n)],
		[Object(key), Object(key)],
		[located, new Error("x")],
		[new Error("x", { cause: [1] }), new Error("x", { cause: [1] })],
		[coded(1), coded(1)],
		[args(1, [2]), args(1, [2])],
		[cycle, pair],
		[map, map],
		[error, error],
		[recursive, recursive],
	];
	function unsignedHash(value: unknown): number {
		const result = hash(value);
		expect(result).toBe(result >>> 0);
		return result;
	}
	for (const [a, b] of equivalent) {
		expect(isEqual(a, b)).toBe(true);
		expect(hash(b)).toBe(unsignedHash(a));
	}
	expect(called).toBe(false);

	// At level eight, primitives still count but objects contribute only their kind.
	const atLimit = (value: unknown) => [seven(value)];
	expect(hash(atLimit({ n: 1 }))).toBe(hash(atLimit({ n: 2 })));

	const distinct: unknown[][] = [
		[
			1,
			2,
			"1",
			"",
			"😀",
			1n,
			true,
			false,
			Infinity,
			NaN,
			null,
			undefined,
			[],
			{},
			[1],
			{ a: 1 },
			{ a: 2 },
			[1, 2],
			[2, 1],
		],
		[atLimit(1), atLimit(2), atLimit([]), atLimit({})],
		[{ [key]: 1 }, { [key]: 2 }],
		[new Set([1]), new Set([2])],
		[new Map([[1, 1]]), new Map([[1, 2]])],
		[new Map([[1, 1]]), new Map([[2, 1]])],
		[new Date(1), new Date(2)],
		[/a/, /b/, /a/g, /cat/dgi, /cat/gi],
		[one, two, new Int8Array([1])],
		[new Float64Array([1]), new Float64Array([2])],
		[one.buffer, two.buffer],
		[new DataView(one.buffer), new DataView(two.buffer)],
		[Object(1), Object(2)],
		[Object("a"), Object("b")],
		[Object(false), Object(true)],
		[Object(1n), Object(2n)],
		[Object(key), Object(Symbol("k"))],
		[new Error("x"), new TypeError("x"), new Error("y")],
		[new Error("x"), new Error("x", { cause: 1 })],
		[coded(1), coded(2)],
		[args(1), args(2)],
	];
	for (const group of distinct) {
		expect(new Set(group.map(unsignedHash)).size).toBe(group.length);
	}
	for (const make of [
		() => new Point(),
		() => () => 1,
		() => Symbol("s"),
		() => Promise.resolve(1),
		() => [1].values(),
		() => new Map([[{}, 1]]),
		() => new Set([{}]),
	]) {
		const value = make();
		expect(hash(value)).toBe(hash(value));
		expect(hash(value)).not.toBe(hash(make()));
	}
});

it("hash reads arguments objects whose length is a BigInt", () => {
	function withLength(length: unknown, ...values: unknown[]) {
		const list = args(...values);
		(list as { length: unknown }).length = length;
		return list;
	}
	const boxedLength = Object(1n);
	const boxedSparseLength = Object(2n ** 25n);
	const pairs: [IArguments, IArguments][] = [
		[withLength(1n, 7), withLength(1n, 7)],
		[withLength(3n, 7, [8]), withLength(3n, 7, [8], undefined)],
		[withLength(2n ** 25n, 7), withLength(2n ** 25n, 7)],
		[withLength(boxedLength, 7), withLength(boxedLength, 7)],
		[withLength(boxedSparseLength, 7), withLength(boxedSparseLength, 7)],
	];
	for (const [a, b] of pairs) {
		expect(isEqual(a, b)).toBe(true);
		expect(hash(a)).toBe(hash(b));
	}
});

it("stableStringify sorts keys recursively and follows JSON semantics", () => {
	expectTypeOf(stableStringify).toEqualTypeOf<
		(value: unknown) => string | undefined
	>();
	const hook = {
		n: 1,
		toJSON(key: string) {
			return [key, this.n];
		},
	};
	const { raw } = foreign;
	const cases: [unknown, string | undefined][] = [
		[{ b: 1, a: [true, { d: 2, c: 3 }] }, '{"a":[true,{"c":3,"d":2}],"b":1}'],
		[Object.assign(Object.create(null), { 2: 1, 10: 2 }), '{"10":2,"2":1}'],
		[undefined, undefined],
		[() => {}, undefined],
		[Symbol("s"), undefined],
		['é😀"\n', '"é😀\\"\\n"'],
		[{ "\ud800": "\udc00" }, '{"\\ud800":"\\udc00"}'],
		[[false, "", -0, NaN, Infinity, null], '[false,"",0,null,null,null]'],
		[
			{ a: undefined, b: null, c: Symbol(), d: Infinity, e: () => {} },
			'{"b":null,"d":null}',
		],
		[[undefined, () => {}, Symbol()], "[null,null,null]"],
		[sparse, "[null,1]"],
		[[shared, shared], '[{"a":1},{"a":1}]'],
		[
			[Object("s"), Object(1), Object(false), Object(Symbol())],
			'["s",1,false,{}]',
		],
		[new Date(0), '"1970-01-01T00:00:00.000Z"'],
		[[foreign.map, foreign.set, /a/, new Point()], '[{},{},{},{"x":1}]'],
		[foreign.bytes, '{"0":1,"1":2}'],
		[hook, '["",1]'],
		[{ a: hook, b: [hook] }, '{"a":["a",1],"b":[["0",1]]}'],
		[Object.assign(() => {}, { toJSON: () => "f" }), '"f"'],
		[{ a: { toJSON: () => ({ z: 1, y: 2 }) } }, '{"a":{"y":2,"z":1}}'],
		[raw, "1e+002"],
		[{ z: raw, a: [{ toJSON: () => raw }] }, '{"a":[1e+002],"z":1e+002}'],
		[{ rawJSON: "1e+002" }, '{"rawJSON":"1e+002"}'],
	];
	for (const [value, text] of cases) expect(stableStringify(value)).toBe(text);
	const original = new Error("boom");
	let caught: unknown;
	try {
		stableStringify({
			nested: {
				toJSON: () => {
					throw original;
				},
			},
		});
	} catch (error) {
		caught = error;
	}
	expect(caught).toBe(original);
	expect(stableStringify({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
	for (const value of [cycle, 1n, { n: 1n }, Object(1n)]) {
		expect(() => stableStringify(value)).toThrow(TypeError);
	}
});
