import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import {
	digest,
	hash,
	hashString,
	stableStringify,
} from "../src/hash/index.ts";
import { cloneDeep } from "../src/object/cloneDeep.ts";
import { isEqual, isEqualWith } from "../src/object/isEqual.ts";
import { sparse } from "./sparse.ts";

/** FNV-1a over the bytes `TextEncoder` writes, as an oracle independent of `hashString`. */
const fnv1aOfUtf8 = (str: string): number =>
	new TextEncoder()
		.encode(str)
		.reduce((h, byte) => Math.imul(h ^ byte, 0x01000193), 0x811c9dc5) >>> 0;

it("recognizes native slots before reading an inherited object tag", () => {
	class TaggedMap extends Map<string, number> {
		override get [Symbol.toStringTag](): string {
			throw new Error("read inherited object tag");
		}
	}
	const first = new TaggedMap([["x", 1]]);
	const second = new TaggedMap([["x", 1]]);
	expect(isEqual(first, second)).toBe(true);
	expect(hash(first)).toBe(hash(second));
	const copy = cloneDeep(first);
	expect(copy === first).toBe(false);
	expect(isEqual(copy, first)).toBe(true);
});

it("compares, hashes and clones null-prototype Maps as empty records", () => {
	const map = (value: number) =>
		Object.setPrototypeOf(new Map([[1, value]]), null);
	const first = map(2);
	const second = map(3);
	expect(isEqual(first, second)).toBe(true);
	expect(hash(first)).toBe(hash(second));
	const copy = cloneDeep(first);
	expect(copy).not.toBe(first);
	expect(Object.getPrototypeOf(copy)).toBeNull();
	expect(() => Map.prototype.get.call(copy, 1)).toThrow(TypeError);
});

it("recognizes native errors before reading an inherited object tag", () => {
	class TaggedError extends Error {
		get [Symbol.toStringTag](): string {
			throw new Error("read inherited error tag");
		}
	}
	const first = new TaggedError("x");
	const second = new TaggedError("x");
	expect(isEqual(first, second)).toBe(true);
	expect(hash(first)).toBe(hash(second));
	expect(hash(first)).not.toBe(hash(new TaggedError("y")));
});

it("reads plain record proxies without a has trap", () => {
	const record = () =>
		new Proxy(
			{ x: 1 },
			{
				has() {
					throw new Error("unexpected has");
				},
			},
		);
	expect(isEqual(record(), record())).toBe(true);
	expect(hash(record())).toBe(hash({ x: 1 }));
});

it("omits unlisted sparse proxy indices in equality and hashing", () => {
	const array = sparse(301, { 300: 1 });
	const proxy = new Proxy(array, { ownKeys: () => ["length"] });
	const hole = Array(301);
	for (const value of [1, 2]) {
		const present = sparse(301, { 300: value });
		expect(isEqual(proxy, present)).toBe(false);
		expect(isEqual(present, proxy)).toBe(false);
	}
	expect(isEqual(proxy, hole)).toBe(true);
	expect(isEqual(hole, proxy)).toBe(true);
	expect(hash(proxy)).toBe(hash(hole));
});

it("keeps omitting unlisted proxy indices after a listed sparse key", () => {
	const array = sparse(302, { 300: 1, 301: 2 });
	const proxy = new Proxy(array, { ownKeys: () => ["length", "300"] });
	const observed = sparse(302, { 300: 1 });
	for (const [a, b] of [
		[proxy, observed],
		[observed, proxy],
	]) {
		expect(isEqual(a, b)).toBe(true);
		expect(isEqualWith(a, b, () => undefined)).toBe(true);
		expect(hash(a)).toBe(hash(b));
	}
});

it("compares a new index added by an earlier array getter", () => {
	const a = sparse(3, { 1: 1 });
	const b = Array(3);
	Object.defineProperty(b, 1, {
		enumerable: true,
		get() {
			b[2] = 9;
			return 1;
		},
	});
	expect(isEqual(a, b)).toBe(false);
	expect(hash(a)).not.toBe(hash(b));
});

it("distinguishes RegExp patterns with and without the indices flag", () => {
	expect(isEqual(/cat/dgi, /cat/gi)).toBe(false);
	expect(hash(/cat/dgi)).not.toBe(hash(/cat/gi));
});

describe("hashString", () => {
	it("is FNV-1a over UTF-8 bytes", () => {
		expect(hashString("")).toBe(0x811c9dc5);
		expect(hashString("a")).toBe(0xe40c292c);
		expect(hashString("foobar")).toBe(0xbf9cf968);
		for (const str of [
			"\u0000",
			"\u007f",
			"\u0080",
			"\u00e9",
			"\u0100",
			"\u07ff",
			"\u0800",
			"\u20ac",
			"\ud7ff",
			"\ue000",
			"\uffff",
			"\u{10000}",
			"\u{1f600}",
			"\u{10ffff}",
			"a\u00e9\u4e2d\u{1f600}z",
			"a\ud800b",
			"\udc00",
			"x\ud83d",
		]) {
			expect(hashString(str)).toBe(fnv1aOfUtf8(str));
		}
	});

	it("needs a string", () => {
		expect(() => hashString(1 as never)).toThrow(TypeError);
	});
});

const argumentsOf = function (..._rest: unknown[]) {
	// biome-ignore lint/complexity/noArguments: the arguments object is the value under test
	return arguments;
};

describe("hash", () => {
	function expectUnsignedHash(value: unknown): void {
		const h = hash(value);
		expect(Number.isInteger(h) && h >= 0 && h < 2 ** 32).toBe(true);
	}

	const pairs: [unknown, unknown][] = [
		[0, -0],
		[NaN, Number.NaN],
		["a", "a"],
		[
			{ a: 1, b: [1, 2] },
			{ b: [1, 2], a: 1 },
		],
		[Object.create(null), {}],
		[
			// biome-ignore lint/suspicious/noSparseArray: a hole is the value under test
			[, 1],
			[undefined, 1],
		],
		[new Map([[1, { a: NaN }]]), new Map([[1, { a: NaN }]])],
		[new Set([1, "a"]), new Set(["a", 1])],
		[new Date(5), runInNewContext("new Date(5)")],
		[new Date(NaN), new Date(NaN)],
		[/a/g, /a/g],
		[new Uint8Array([1, 2]), new Uint8Array([1, 2])],
		[new Float32Array([0, NaN]), new Float32Array([-0, NaN])],
		[new ArrayBuffer(4), new ArrayBuffer(4)],
		[Object(1), Object(1)],
		[{ [Symbol.for("k")]: 1 }, { [Symbol.for("k")]: 1 }],
		[runInNewContext("({ a: [1, { b: 2 }] })"), { a: [1, { b: 2 }] }],
		[new Error("x", { cause: [1] }), new Error("x", { cause: [1] })],
		[
			Object.assign(new TypeError("x"), { code: 1 }),
			Object.assign(new TypeError("x"), { code: 1 }),
		],
		[argumentsOf(1, [2]), argumentsOf(1, [2])],
	];

	it("agrees with isEqual", () => {
		for (const [a, b] of pairs) {
			expect(isEqual(a, b)).toBe(true);
			expect(hash(a)).toBe(hash(b));
		}
	});

	it.each([0, 2, 300])(
		"treats hidden indices as holes at index %i",
		(index) => {
			const length = index + 1;
			const hole = Array(length);
			const explicit = sparse(length, { [index]: undefined });
			const hidden = Object.defineProperty(Array(length), index, { value: 5 });
			const visible = sparse(length, { [index]: 5 });
			const equivalent = [hole, explicit, hidden];
			for (const a of equivalent) {
				for (const b of equivalent) {
					expect(isEqual(a, b)).toBe(true);
					expect(hash(a)).toBe(hash(b));
				}
				expect(isEqual(a, visible)).toBe(false);
				expect(isEqual(visible, a)).toBe(false);
			}
		},
	);

	it("keeps indexed values consistent when only one operand skips the gap", () => {
		for (const enumerable of [false, true]) {
			const [a, b] = [Array(257), sparse(257, { 0: undefined })];
			for (const value of [a, b])
				Object.defineProperty(value, 256, { value: 5, enumerable });
			const expected = enumerable ? sparse(257, { 256: 5 }) : Array(257);
			for (const value of [a, b]) {
				expect(isEqual(value, expected)).toBe(true);
				expect(isEqual(expected, value)).toBe(true);
				expect(hash(value)).toBe(hash(expected));
			}
		}
	});

	it("hashes arguments with a BigInt length and own enumerable indexed values", () => {
		const len = 2n ** 40n;
		const a = Object.assign(argumentsOf(), { length: len, 300: 5 });
		const b = Object.assign(argumentsOf(), { length: len });
		Object.defineProperties(b, {
			0: { value: 7 },
			300: { enumerable: true, get: () => 5 },
			301: { value: 8 },
		});
		expectUnsignedHash(a);
		expect(isEqual(a, b)).toBe(true);
		expect(isEqual(b, a)).toBe(true);
		expect(hash(a)).toBe(hash(b));
	});

	it("hashes native collection sizes without reading overrides", () => {
		const size = {
			get() {
				throw new Error("read size");
			},
		};
		for (const collection of [new Map([[1, 2]]), new Set([1])]) {
			const expected = hash(collection);
			Object.defineProperty(collection, "size", size);
			expect(hash(collection)).toBe(expected);
		}
	});

	it("hashes the intrinsic length and bytes of views", () => {
		const float = new Float64Array([1, 2]);
		const view = new DataView(new Uint8Array([5, 6]).buffer, 1, 1);
		for (const value of [float, view]) {
			const expected = hash(value);
			Object.defineProperties(value, {
				length: { value: 0 },
				byteLength: { value: 0 },
				byteOffset: { value: 0 },
				buffer: { value: new ArrayBuffer(0) },
			});
			expect(hash(value)).toBe(expected);
		}
	});

	it("hashes intrinsic RegExp source and flags", () => {
		const pattern = /cat/dgi;
		const expected = hash(pattern);
		const unreadable = {
			get() {
				throw new Error("read RegExp override");
			},
		};
		Object.defineProperties(pattern, {
			source: unreadable,
			flags: unreadable,
			global: unreadable,
		});
		expect(hash(pattern)).toBe(expected);
	});

	it("ignores enumerable error stacks without reading them", () => {
		const [a, b] = [new Error("x"), new Error("x")];
		Object.defineProperty(a, "stack", { value: "different", enumerable: true });
		Object.defineProperty(b, "stack", {
			enumerable: true,
			get() {
				throw new Error("read stack");
			},
		});
		expect(hash(a)).toBe(hash(new Error("x")));
		expect(hash(b)).toBe(hash(a));
	});

	it.each([
		{ a: new Set([1]), b: new Set([2]) },
		{ a: new Date(1), b: new Date(2) },
		{ a: /cat/g, b: /dog/i },
		{ a: new Uint8Array([1]).buffer, b: new Uint8Array([2]).buffer },
		{ a: new Uint8Array([1]), b: new Float64Array([2]) },
		{ a: Object(1), b: Object(2) },
		{ a: new (class A {})(), b: new (class A {})() },
		{ a: () => 1, b: () => 2 },
	])("uses only the kind of cutoff objects %#", ({ a, b }) => {
		const nest = (value: unknown, depth: number) => {
			for (let i = 0; i < depth; i++) value = { x: value };
			return value;
		};
		expect(hash(nest(a, 7))).not.toBe(hash(nest(b, 7)));
		expect(hash(nest(a, 8))).toBe(hash(nest(b, 8)));
	});

	it("tells common differences apart", () => {
		const key = Symbol("k");
		const differing: [unknown, unknown][] = [
			[new Set([1]), new Set([2])],
			[new Map([[1, 1]]), new Map([[1, 2]])],
			[new Map([[1, 1]]), new Map([[2, 1]])],
			[new Date(1), new Date(2)],
			[/a/, /b/],
			[/a/, /a/g],
			[new Uint8Array([1]), new Uint8Array([2])],
			[new Uint8Array([1]), new Int8Array([1])],
			[new Float64Array([1]), new Float64Array([2])],
			[new Uint8Array([1]).buffer, new Uint8Array([2]).buffer],
			[Object(1), Object(2)],
			[{ [key]: 1 }, { [key]: 2 }],
			[new Error("x"), new TypeError("x")],
			[
				Object.assign(new Error("x"), { code: 1 }),
				Object.assign(new Error("x"), { code: 2 }),
			],
			[argumentsOf(1), argumentsOf(2)],
		];
		for (const [a, b] of differing) expect(hash(a)).not.toBe(hash(b));

		const distinct = [
			1,
			2,
			"1",
			1n,
			true,
			null,
			undefined,
			[],
			{},
			[1],
			{ a: 1 },
			{ a: 2 },
			[1, 2],
			[2, 1],
		];
		const hashes = new Set(distinct.map(hash));
		expect(hashes.size).toBe(distinct.length);
		expect(hash(new Error("x"))).not.toBe(hash(new Error("y")));
		expect(hash(new Error("x", { cause: 1 }))).not.toBe(hash(new Error("x")));
	});

	it("hashes class instances by identity", () => {
		class Point {}
		const point = new Point();
		expect(hash(point)).toBe(hash(point));
		expect(hash(new Point())).not.toBe(hash(new Point()));
	});

	it("hashes Map keys or Set members that are objects by identity", () => {
		const key = {};
		expect(hash(new Map([[key, 1]]))).toBe(hash(new Map([[key, 1]])));
		expect(hash(new Set([key]))).toBe(hash(new Set([key])));
		expect(hash(new Map([[{}, 1]]))).not.toBe(hash(new Map([[{}, 1]])));
		expect(hash(new Set([{}]))).not.toBe(hash(new Set([{}])));
	});

	it("hashes unregistered symbols by identity", () => {
		const unregistered = Symbol("s");
		expect(hash(unregistered)).toBe(hash(unregistered));
		expect(hash(Symbol("s"))).not.toBe(hash(Symbol("s")));
	});

	it("agrees with isEqual on cycles of different lengths", () => {
		const ring = (length: number) => {
			const first: { next?: unknown } = {};
			let node = first;
			for (let i = 1; i < length; i++)
				node = node.next = {} as { next?: unknown };
			node.next = first;
			return first;
		};
		expect(isEqual(ring(31), ring(37))).toBe(true);
		expect(hash(ring(31))).toBe(hash(ring(37)));
	});

	it("never throws on deep, shared or huge sparse input", () => {
		let deep: unknown[] = [];
		for (let i = 0; i < 5000; i++) deep = [deep];
		expectUnsignedHash(deep);
		let wide: unknown = { leaf: 1 };
		for (let i = 0; i < 200; i++) wide = Array(64).fill(wide);
		expectUnsignedHash(wide);
		expectUnsignedHash(sparse(4_294_967_294, { 4e9: 1 }));
	});

	it("never throws on cyclic Maps, errors or arguments", () => {
		const map = new Map<number, unknown>();
		map.set(1, map);
		expectUnsignedHash(map);
		const error = new Error("x");
		error.cause = error;
		expectUnsignedHash(error);
		const args = argumentsOf(0);
		args[0] = args;
		expectUnsignedHash(args);
	});

	it("never throws on a view over a detached buffer", () => {
		const floats = new Float64Array([1, 2]);
		structuredClone(floats.buffer, { transfer: [floats.buffer] });
		expect(() => isEqual(floats, new Float64Array(0))).toThrow(TypeError);
		expect(hash(floats)).toBe(hash(new Float64Array(0)));
	});

	it("leaves out the location keys JavaScriptCore puts on errors, as isEqual does", () => {
		const [a, b] = [new Error("x"), new Error("x")];
		Object.assign(a, { line: 1, column: 2, sourceURL: "a.js" });
		Object.assign(b, { line: 3, column: 4, sourceURL: "b.js" });
		expect(isEqual(a, b)).toBe(true);
		expect(hash(a)).toBe(hash(b));
	});

	it("returns an unsigned 32-bit integer", () => {
		for (const value of [1, "a", { a: 1 }, [1, 2], new Map([[1, 2]])]) {
			expectUnsignedHash(value);
		}
	});

	it("calls no method of the value", () => {
		const spy = vi.fn();
		const value = { toJSON: spy, valueOf: spy, equals: spy };
		hash(value);
		const floats = new Float64Array([1]);
		floats[Symbol.iterator] = spy as never;
		hash(floats);
		expect(spy).not.toHaveBeenCalled();
	});
});

describe("stableStringify", () => {
	it("sorts keys at every level", () => {
		expect(stableStringify({ b: 1, a: [true, { d: 2, c: 3 }] })).toBe(
			'{"a":[true,{"c":3,"d":2}],"b":1}',
		);
	});

	it("follows JSON.stringify for everything else", () => {
		const sample = {
			date: new Date(0),
			text: 'é"\n',
			inf: Infinity,
			nil: null,
			box: Object("s"),
			symbolBox: Object(Symbol("x")),
			fnWithToJSON: Object.assign(() => {}, { toJSON: () => "f" }),
			list: [undefined, () => {}, Symbol("x"), NaN],
			skip: undefined,
			fn: () => {},
			nested: { toJSON: () => ({ z: 1, y: 2 }) },
		};
		expect(stableStringify(sample)).toBe(
			JSON.stringify({
				box: "s",
				date: new Date(0),
				fnWithToJSON: "f",
				inf: null,
				list: [null, null, null, null],
				nested: { y: 2, z: 1 },
				nil: null,
				symbolBox: {},
				text: 'é"\n',
			}),
		);
		expect(stableStringify(undefined)).toBeUndefined();
		expect(stableStringify(() => {})).toBeUndefined();
		expect(stableStringify("a")).toBe('"a"');
		expect(stableStringify(new Map([[1, 2]]))).toBe("{}");
		// biome-ignore lint/suspicious/noSparseArray: a hole is the value under test
		expect(stableStringify([, 1])).toBe("[null,1]");
		expect(stableStringify([Object(Symbol("x"))])).toBe("[{}]");
	});

	it("calls toJSON with the key it is written under", () => {
		const echoKey = { toJSON: (key: string) => key };
		expect(stableStringify({ a: echoKey, b: [echoKey] })).toBe(
			'{"a":"a","b":["0"]}',
		);
		expect(stableStringify(echoKey)).toBe('""');
	});

	it("calls toJSON with its original receiver despite a shadowed call", () => {
		const inherited = {
			toJSON: Object.assign(
				function (this: { n: number }, key: string) {
					return `${key}:${this.n}`;
				},
				{ call: 0 },
			),
		};
		const value = Object.assign(Object.create(inherited), { n: 1 });
		expect(stableStringify({ v: value })).toBe('{"v":"v:1"}');
	});

	it("uses JSON coercion for intrinsic wrappers regardless of their tags", () => {
		const number = Object.assign(Object(1), { valueOf: () => 2 });
		const string = Object.assign(Object("s"), {
			[Symbol.toPrimitive]: (hint: string) => hint,
			[Symbol.toStringTag]: "not a String",
		});
		const bool = Object.assign(Object(false), { valueOf: () => true });
		const impostor = { x: 1, [Symbol.toStringTag]: "Number" };
		const noTagRead = {
			x: 1,
			get [Symbol.toStringTag](): string {
				throw new Error("read tag");
			},
		};
		const values = [
			number,
			string,
			bool,
			impostor,
			noTagRead,
			Object(Symbol("s")),
		];
		for (const value of values)
			expect(stableStringify(value)).toBe(JSON.stringify(value));
		// an untagged BigInt wrapper with a replaced prototype reads as a record, as in 2.0
		expect(stableStringify(Object.setPrototypeOf(Object(1n), null))).toBe("{}");
		expect(() =>
			stableStringify(Object.assign(Object(1), { valueOf: () => 2n })),
		).toThrow(TypeError);
	});

	it("preserves raw JSON at the root and after toJSON", () => {
		const raw = runInNewContext('JSON.rawJSON("1e+002")');
		expect(stableStringify(raw)).toBe("1e+002");
		expect(stableStringify({ z: raw, a: [{ toJSON: () => raw }] })).toBe(
			'{"a":[1e+002],"z":1e+002}',
		);
		expect(stableStringify({ rawJSON: "1e+002" })).toBe('{"rawJSON":"1e+002"}');
	});

	it("writes a bigint through BigInt.prototype.toJSON when one is installed", () => {
		const prototype = BigInt.prototype as { toJSON?: () => string };
		prototype.toJSON = function (this: bigint) {
			return this.toString();
		};
		try {
			expect(stableStringify({ n: 1n })).toBe('{"n":"1"}');
		} finally {
			delete prototype.toJSON;
		}
	});

	it("reads an array length once, as JSON does", () => {
		const grows: unknown[] = [];
		grows.push({
			toJSON() {
				grows.push(0);
				return 1;
			},
		});
		expect(stableStringify(grows)).toBe("[1]");
		const huge: unknown[] = [];
		huge.push({
			toJSON() {
				huge.length = 2 ** 25;
				return 0;
			},
		});
		expect(stableStringify(huge)).toBe("[0]");
	});

	it("reads and coerces proxy lengths once per visit, as JSON does", () => {
		const trace: string[] = [];
		let coercions = 0;
		const length = {
			valueOf() {
				trace.push("valueOf");
				return ++coercions === 1 ? 1.9 : 0;
			},
		};
		const proxy = new Proxy([3, 5], {
			get(target, key, receiver) {
				if (key === "length") {
					trace.push(key);
					return length;
				}
				if (key === "0" || key === "1") trace.push(key);
				return Reflect.get(target, key, receiver);
			},
		});
		const input = [proxy, proxy];
		const expected = JSON.stringify(input);
		const expectedTrace = trace.splice(0);
		coercions = 0;
		expect(stableStringify(input)).toBe(expected);
		expect(coercions).toBe(2);
		expect(trace).toEqual(expectedTrace);
	});

	it("keeps the original length conversion when coercion changes Math", () => {
		const { floor, min } = Math;
		const length = {
			valueOf() {
				Math.floor = Math.min = () => 0;
				return 1.9;
			},
		};
		const proxy = new Proxy([3, 5], {
			get: (target, key, receiver) =>
				key === "length" ? length : Reflect.get(target, key, receiver),
		});
		let result: string | undefined;
		try {
			result = stableStringify(proxy);
		} finally {
			Math.floor = floor;
			Math.min = min;
		}
		expect(result).toBe("[3]");
	});

	it.each([1n, Symbol("length")])(
		"rejects proxy lengths of %s on the first visit, as JSON does",
		(length) => {
			const proxy = new Proxy([7], {
				get: (target, key, receiver) =>
					key === "length" ? length : Reflect.get(target, key, receiver),
			});
			expect(() => JSON.stringify(proxy)).toThrow(TypeError);
			expect(() => stableStringify(proxy)).toThrow(TypeError);
		},
	);

	it("throws TypeError on cycles and bigints, and RangeError past 1000 levels", () => {
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		expect(() => stableStringify(cyclic)).toThrow(TypeError);
		expect(() => stableStringify({ n: 1n })).toThrow(TypeError);
		let deep: unknown[] = [];
		for (let i = 0; i < 1001; i++) deep = [deep];
		expect(() => stableStringify(deep)).toThrow(
			new RangeError("nesting deeper than 1000 levels"),
		);
	});

	it("writes an object shared by two branches twice", () => {
		const shared = { a: 1 };
		expect(stableStringify([shared, shared])).toBe('[{"a":1},{"a":1}]');
	});

	it.each(["push", "pop"] as const)(
		"keeps private frame %s calls out of getters' reach",
		(method) => {
			const intrinsic = Array.prototype[method];
			const input = {
				get a() {
					Object.defineProperty(intrinsic, "call", {
						configurable: true,
						value() {
							throw new Error("frame operation intercepted");
						},
					});
					return [1];
				},
			};
			let result: string | undefined;
			try {
				result = stableStringify(input);
			} finally {
				Reflect.deleteProperty(intrinsic, "call");
			}
			expect(result).toBe('{"a":[1]}');
		},
	);

	it("keeps the original WeakMap for reentrant serialization", () => {
		const original = globalThis.WeakMap;
		const input = {
			get a() {
				globalThis.WeakMap = new Proxy(original, {
					construct() {
						throw new Error("replacement constructor");
					},
				});
				try {
					return stableStringify([]);
				} finally {
					globalThis.WeakMap = original;
				}
			},
		};
		expect(stableStringify(input)).toBe('{"a":"[]"}');
	});

	it("detects cycles when a getter replaces WeakMap.prototype.get", () => {
		const get = WeakMap.prototype.get;
		const cyclic = {
			get self() {
				WeakMap.prototype.get = () => undefined;
				return cyclic;
			},
		};
		expect(() => {
			try {
				stableStringify(cyclic);
			} finally {
				WeakMap.prototype.get = get;
			}
		}).toThrow(
			new TypeError("stableStringify cannot serialize a cyclic structure"),
		);
	});

	it("caps shared expansion when toJSON replaces WeakMap.prototype.set", () => {
		const set = WeakMap.prototype.set;
		const input: unknown[] = Array(250_003).fill([]);
		input[0] = {
			toJSON() {
				WeakMap.prototype.set = function (this: WeakMap<object, number>) {
					return this;
				};
				return 0;
			},
		};
		expect(() => {
			try {
				stableStringify(input);
			} finally {
				WeakMap.prototype.set = set;
			}
		}).toThrow(
			new RangeError("stableStringify shared expansion budget exceeded"),
		);
	});

	it("caps a shared binary DAG and restores traversal state after failure", () => {
		const leaf: unknown[] = [];
		let dag = leaf;
		for (let i = 0; i < 18; i++) dag = [dag, dag];
		expect(() => stableStringify(dag)).toThrow(
			new RangeError("stableStringify shared expansion budget exceeded"),
		);
		expect(stableStringify([leaf, leaf])).toBe("[[],[]]");

		let deep = leaf;
		for (let i = 0; i < 999; i++) deep = [deep];
		expect(stableStringify(deep)).toBe(
			`${"[".repeat(1000)}${"]".repeat(1000)}`,
		);
	});

	it("detects a cycle when a previously shared object is active at a new depth", () => {
		let visits = 0;
		const shared = {
			get next(): unknown {
				return ++visits === 3 ? shared : visits;
			},
		};

		expect(() =>
			stableStringify([shared, { first: shared, second: shared }]),
		).toThrow(
			new TypeError("stableStringify cannot serialize a cyclic structure"),
		);
		expect(visits).toBe(3);
	});

	it.each([
		{ kind: "object", proxyLength: undefined },
		{ kind: "array", proxyLength: NaN },
	])(
		"charges wide $kind repeats despite $proxyLength proxy lengths",
		({ kind, proxyLength }) => {
			const wide =
				kind === "array"
					? Array(17)
					: Object.fromEntries(
							Array.from({ length: 16 }, (_, i) => [`k${i}`, undefined]),
						);
			const readChild = vi.fn(() => undefined);
			Object.defineProperty(wide, "0", { enumerable: true, get: readChild });

			const shared: unknown[] = [];
			const proxy = new Proxy([], {
				get: (target, key, receiver) =>
					key === "length" ? proxyLength : Reflect.get(target, key, receiver),
			});
			const input: unknown[] = Array(250_000).fill(shared);
			input[0] = proxy;
			input[1] = proxy;
			const reenter = vi.fn(() => {
				expect(stableStringify([shared, shared])).toBe("[[],[]]");
				return wide;
			});
			input.push(
				{ toJSON: () => wide },
				{ toJSON: () => wide },
				{ toJSON: reenter },
			);

			expect(() => stableStringify(input)).toThrow(
				new RangeError("stableStringify shared expansion budget exceeded"),
			);
			expect(readChild).toHaveBeenCalledTimes(2);
			expect(reenter).toHaveReturnedWith(wide);
		},
	);

	it("propagates the caller error and keeps working after it", () => {
		const error = new RangeError("Maximum call stack size exceeded");
		const overflow = {
			toJSON() {
				throw error;
			},
		};
		expect(() => stableStringify([[overflow]])).toThrow(error);
		let deep: unknown[] = [];
		for (let i = 0; i < 999; i++) deep = [deep];
		expect(stableStringify(deep)).toBe(
			`${"[".repeat(1000)}${"]".repeat(1000)}`,
		);
	});

	it("refuses a huge sparse array instead of writing its holes", () => {
		expect(() => stableStringify(sparse(4_294_967_294, {}))).toThrow(
			new RangeError("sparse array too large"),
		);
	});

	it("rejects an infinite sparse proxy length after one read", () => {
		let lengthReads = 0;
		const proxy = new Proxy([], {
			get(target, key, receiver) {
				if (key !== "length") return Reflect.get(target, key, receiver);
				lengthReads++;
				return Infinity;
			},
		});
		expect(() => stableStringify(proxy)).toThrow(
			new RangeError("sparse array too large"),
		);
		expect(lengthReads).toBe(1);
	});
});

describe("digest", () => {
	it("hashes strings as UTF-8 and bytes as given", async () => {
		expect(await digest("SHA-256", "abc")).toBe(
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
		);
		expect(await digest("SHA-1", new Uint8Array([0x61, 0x62, 0x63]))).toBe(
			"a9993e364706816aba3e25717850c26c9cd0d89d",
		);
		expect(
			await digest(
				"SHA-256",
				new Uint8Array([0, 0x61, 0x62, 0x63]).subarray(1),
			),
		).toBe(await digest("SHA-256", "abc"));
	});

	it("hashes an ArrayBuffer from any realm, and bytes on shared memory", async () => {
		const abc =
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
		expect(
			await digest("SHA-256", new TextEncoder().encode("abc").buffer),
		).toBe(abc);
		expect(
			await digest(
				"SHA-256",
				runInNewContext("new Uint8Array([0x61, 0x62, 0x63]).buffer"),
			),
		).toBe(abc);
		const shared = new Uint8Array(new SharedArrayBuffer(4));
		shared.set([0, 0x61, 0x62, 0x63]);
		expect(await digest("SHA-256", shared.subarray(1))).toBe(abc);
		expect(await digest("SHA-256", shared.buffer)).toBe(
			await digest("SHA-256", shared),
		);
	});

	it("reads the actual view geometry", async () => {
		const view = new DataView(new Uint8Array([0, 0x61, 0x62, 0x63]).buffer, 1);
		Object.defineProperties(view, {
			buffer: { value: new ArrayBuffer(0) },
			byteLength: { value: 0 },
			byteOffset: { value: 0 },
		});
		expect(await digest("SHA-256", view)).toBe(await digest("SHA-256", "abc"));
	});

	it("rejects with TypeError where crypto.subtle is missing", async () => {
		vi.stubGlobal("crypto", undefined);
		try {
			await expect(digest("SHA-256", "abc")).rejects.toThrow(
				new TypeError("crypto.subtle is not available"),
			);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("rejects data that is not bytes or a string", async () => {
		const notBytes = new TypeError(
			"expected a string, an ArrayBuffer or a typed array",
		);
		await expect(digest("SHA-256", 1 as never)).rejects.toThrow(notBytes);
		const arrayLike = JSON.parse('{"length":2147483648,"0":97}') as never;
		await expect(digest("SHA-256", arrayLike)).rejects.toThrow(notBytes);
	});

	it("rejects a large array-like object with a forged ArrayBuffer tag", async () => {
		const forged = {
			length: 2147483648,
			0: 97,
			[Symbol.toStringTag]: "ArrayBuffer",
		};
		await expect(digest("SHA-256", forged as never)).rejects.toThrow(
			new TypeError("expected a string, an ArrayBuffer or a typed array"),
		);
	});
});
