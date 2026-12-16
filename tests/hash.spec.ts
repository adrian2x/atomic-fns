import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import {
	digest,
	hash,
	hashString,
	stableStringify,
} from "../src/hash/index.ts";
import { isEqual } from "../src/object/isEqual.ts";

// biome-ignore lint/suspicious/noSparseArray: a hole is the value under test
const sparseArray = [, 1];

/** FNV-1a over the bytes `TextEncoder` writes, as an oracle independent of `hashString`. */
const fnv1aOfUtf8 = (str: string): number =>
	new TextEncoder()
		.encode(str)
		.reduce((h, byte) => Math.imul(h ^ byte, 0x01000193), 0x811c9dc5) >>> 0;

describe("hashString", () => {
	it("is FNV-1a over UTF-8 bytes", () => {
		expect(hashString("")).toBe(0x811c9dc5);
		expect(hashString("a")).toBe(0xe40c292c);
		expect(hashString("foobar")).toBe(0xbf9cf968);
		for (const str of [
			"\u00e9",
			"\u0100",
			"\u20ac",
			"\u{1f600}",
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

	const shared = { a: 1 };
	const pairs: [unknown, unknown][] = [
		[0, -0],
		[NaN, Number.NaN],
		["a", "a"],
		[
			{ a: 1, b: [1, 2] },
			{ b: [1, 2], a: 1 },
		],
		[Object.create(null), {}],
		[sparseArray, [undefined, 1]],
		[
			[shared, shared],
			[{ a: 1 }, { a: 1 }],
		],
		[
			new Map([
				[1, { a: NaN }],
				[2, { a: 2 }],
			]),
			new Map([
				[2, { a: 2 }],
				[1, { a: NaN }],
			]),
		],
		[new Set([1, "a"]), new Set(["a", 1])],
		[new Date(5), runInNewContext("new Date(5)")],
		[new Date(NaN), new Date(NaN)],
		[/a/g, /a/g],
		[new Uint8Array([1, 2]), new Uint8Array([1, 2])],
		[new Float32Array([0, NaN]), new Float32Array([-0, NaN])],
		[new ArrayBuffer(4), new ArrayBuffer(4)],
		[
			new DataView(new Uint8Array([5, 6]).buffer, 1),
			new DataView(new Uint8Array([6]).buffer),
		],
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

	it("ignores error stacks and runtime location metadata", () => {
		const error = Object.assign(new Error("x"), {
			line: 1,
			column: 2,
			sourceURL: "a.js",
		});
		Object.defineProperty(error, "stack", {
			value: "different",
			enumerable: true,
		});
		const plain = new Error("x");
		expect(isEqual(error, plain)).toBe(true);
		expect(hash(error)).toBe(hash(plain));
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
			[/cat/dgi, /cat/gi],
			[new Uint8Array([1]), new Uint8Array([2])],
			[new Uint8Array([1]), new Int8Array([1])],
			[new Float64Array([1]), new Float64Array([2])],
			[new Uint8Array([1]).buffer, new Uint8Array([2]).buffer],
			[
				new DataView(new Uint8Array([1]).buffer),
				new DataView(new Uint8Array([2]).buffer),
			],
			[Object(1), Object(2)],
			[{ [key]: 1 }, { [key]: 2 }],
			[new Error("x"), new TypeError("x")],
			[new Error("x"), new Error("y")],
			[new Error("x", { cause: 1 }), new Error("x")],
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
		];
		const hashes = new Set(distinct.map(hash));
		expect(hashes.size).toBe(distinct.length);
	});

	it("hashes class instances, functions and local symbols by identity", () => {
		class Point {}
		for (const make of [() => new Point(), () => () => 1, () => Symbol("s")]) {
			const value = make();
			expect(hash(value)).toBe(hash(value));
			expect(hash(value)).not.toBe(hash(make()));
		}
	});

	it("hashes Map keys or Set members that are objects by identity", () => {
		const key = {};
		expect(hash(new Map([[key, 1]]))).toBe(hash(new Map([[key, 1]])));
		expect(hash(new Set([key]))).toBe(hash(new Set([key])));
		expect(hash(new Map([[{}, 1]]))).not.toBe(hash(new Map([[{}, 1]])));
		expect(hash(new Set([{}]))).not.toBe(hash(new Set([{}])));
	});

	it("agrees with isEqual on cycles of different lengths", () => {
		const self: { next?: unknown } = {};
		self.next = self;
		const pair: { next?: unknown } = {};
		pair.next = { next: pair };
		expect(isEqual(self, pair)).toBe(true);
		expect(hash(self)).toBe(hash(pair));
	});

	it("returns an unsigned 32-bit integer even for cycles", () => {
		const map = new Map<number, unknown>();
		map.set(1, map);
		const error = new Error("x");
		error.cause = error;
		const args = argumentsOf(0);
		args[0] = args;
		for (const value of [1, "a", { a: 1 }, [1, 2], map, error, args]) {
			expectUnsignedHash(value);
		}
	});

	it("does not call user methods", () => {
		const method = vi.fn();
		hash({ toJSON: method, valueOf: method, equals: method });
		expect(method).not.toHaveBeenCalled();
	});
});

describe("stableStringify", () => {
	it("sorts keys at every level", () => {
		expect(stableStringify({ b: 1, a: [true, { d: 2, c: 3 }] })).toBe(
			'{"a":[true,{"c":3,"d":2}],"b":1}',
		);
	});

	it("uses JSON values, omissions and array placeholders", () => {
		const cases: [unknown, string | undefined][] = [
			[undefined, undefined],
			[() => {}, undefined],
			[Symbol("s"), undefined],
			['é"\n', '"é\\"\\n"'],
			[new Date(0), '"1970-01-01T00:00:00.000Z"'],
			[
				[Object("s"), Object(1), Object(false), Object(Symbol("s"))],
				'["s",1,false,{}]',
			],
			[
				{ skip: undefined, fn: () => {}, nil: null, inf: Infinity },
				'{"inf":null,"nil":null}',
			],
			[[undefined, () => {}, Symbol("x"), NaN], "[null,null,null,null]"],
			[sparseArray, "[null,1]"],
			[new Map([[1, 2]]), "{}"],
			[Object.assign(() => {}, { toJSON: () => "f" }), '"f"'],
			[
				{ nested: { toJSON: () => ({ z: 1, y: 2 }) } },
				'{"nested":{"y":2,"z":1}}',
			],
		];
		for (const [value, expected] of cases) {
			expect(stableStringify(value)).toBe(expected);
		}
	});

	it("calls toJSON on the value with its root, property or array key", () => {
		const value = {
			n: 1,
			toJSON(key: string) {
				return `${key}:${this.n}`;
			},
		};
		expect(stableStringify(value)).toBe('":1"');
		expect(stableStringify({ a: value, b: [value] })).toBe(
			'{"a":"a:1","b":["0:1"]}',
		);
	});

	it("preserves raw JSON at the root and after toJSON", () => {
		const raw = runInNewContext('JSON.rawJSON("1e+002")');
		expect(stableStringify(raw)).toBe("1e+002");
		expect(stableStringify({ z: raw, a: [{ toJSON: () => raw }] })).toBe(
			'{"a":[1e+002],"z":1e+002}',
		);
		expect(stableStringify({ rawJSON: "1e+002" })).toBe('{"rawJSON":"1e+002"}');
	});

	it("throws TypeError on cycles and bigints", () => {
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		for (const value of [cyclic, { n: 1n }, Object(1n)]) {
			expect(() => stableStringify(value)).toThrow(TypeError);
		}
	});

	it("writes an object shared by two branches twice", () => {
		const shared = { a: 1 };
		expect(stableStringify([shared, shared])).toBe('[{"a":1},{"a":1}]');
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
