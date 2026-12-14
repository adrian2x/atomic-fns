import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { hash } from "../src/hash/hash.ts";
import { isEqual, isEqualWith, omit } from "../src/object/index.ts";
import { sparse } from "./sparse.ts";

const overflow = () => new RangeError("Maximum call stack size exceeded");

class Point {
	x: number;
	y: number;
	constructor(x: number, y: number) {
		this.x = x;
		this.y = y;
	}
}

function ring(length: number): object {
	const first: { next?: unknown } = {};
	let node = first;
	for (let i = 1; i < length; i++) node = node.next = {} as { next?: unknown };
	node.next = first;
	return first;
}

function diamond(levels: number): object {
	let value: object = { leaf: true };
	for (let i = 0; i < levels; i++) value = { a: value, b: value };
	return value;
}

function nest(depth: number): unknown[] {
	let value: unknown[] = [];
	for (let i = 1; i < depth; i++) value = [value];
	return value;
}

describe("isEqual", () => {
	it("compares primitives by SameValueZero", () => {
		expect(isEqual(NaN, NaN)).toBe(true);
		expect(isEqual(0, -0)).toBe(true);
		expect(isEqual("a", "a")).toBe(true);
		expect(isEqual(1, 1n)).toBe(false);
		expect(isEqual(1, "1")).toBe(false);
		expect(isEqual(null, undefined)).toBe(false);
		expect(isEqual(Symbol.for("a"), Symbol.for("a"))).toBe(true);
	});

	it("compares plain objects by own enumerable keys, symbols included", () => {
		const tag = Symbol("tag");
		expect(isEqual({ a: 1, b: { c: [2] } }, { b: { c: [2] }, a: 1 })).toBe(
			true,
		);
		expect(isEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
		expect(isEqual({ a: undefined }, { b: undefined })).toBe(false);
		expect(isEqual({ [tag]: 1 }, { [tag]: 1 })).toBe(true);
		expect(isEqual({ [tag]: 1 }, { [tag]: 2 })).toBe(false);
		const hidden = Object.defineProperty({ a: 1 }, "b", {
			value: 2,
			enumerable: false,
		});
		expect(isEqual(hidden, { a: 1 })).toBe(true);
		const hiddenSymbol = Object.defineProperty({ a: 1 }, tag, {
			value: 2,
			enumerable: false,
		});
		expect(isEqual(hiddenSymbol, { a: 1 })).toBe(true);
		expect(isEqual(Object.create(null), {})).toBe(true);
		expect(isEqual(runInNewContext("({ a: [1] })"), { a: [1] })).toBe(true);
	});

	it("compares arrays by index, a hole equal to undefined", () => {
		expect(isEqual([1, [2, 3]], [1, [2, 3]])).toBe(true);
		expect(isEqual([1, 2], [1, 2, 3])).toBe(false);
		// biome-ignore lint/suspicious/noSparseArray: a hole is the value under test
		expect(isEqual([, 1], [undefined, 1])).toBe(true);
		// biome-ignore lint/suspicious/noSparseArray: a hole is the value under test
		expect(isEqual([, 1], [2, 1])).toBe(false);
		// biome-ignore lint/suspicious/noSparseArray: a hole is the value under test
		expect(isEqual([2, 1], [, 1])).toBe(false);
		// biome-ignore lint/suspicious/noSparseArray: a hole is the value under test
		expect(isEqual([1, , 3], [1, 2, 3])).toBe(false);
		expect(isEqual(Object.assign([1], { extra: true }), [1])).toBe(true);
		expect(isEqual([], {})).toBe(false);
		expect(isEqual([1], { 0: 1, length: 1 })).toBe(false);
	});

	it("stops at a leading mismatch without scanning the dense operand", () => {
		const dense = new Proxy([1, 2, 3], {
			getOwnPropertyDescriptor(target, key) {
				if (key === "1") throw new Error("read past mismatch");
				return Reflect.getOwnPropertyDescriptor(target, key);
			},
		});
		expect(isEqual(Array(3), dense)).toBe(false);
	});

	it("stops at a mismatch after a shared hole", () => {
		const a = sparse(3, { 1: 1 });
		const b = new Proxy(sparse(3, { 1: 2, 2: 3 }), {
			getOwnPropertyDescriptor(target, key) {
				if (key === "2") throw new Error("late index");
				return Reflect.getOwnPropertyDescriptor(target, key);
			},
		});
		expect(isEqual(a, b)).toBe(false);
	});

	it("walks huge sparse arrays by their own elements", () => {
		const make = (last: string) => sparse(4_294_967_294, { 0: "x", 4e9: last });
		expect(isEqual(make("y"), make("y"))).toBe(true);
		expect(isEqual(make("y"), make("z"))).toBe(false);
	});

	it.each([0, 300])(
		"skips masked getters and reads own enumerable getters at index %i",
		(index) => {
			class Items extends Array<number> {}
			const unreadable = {
				get: () => {
					throw new Error("read a masked index");
				},
			};
			Object.defineProperty(Items.prototype, index, unreadable);
			const inherited = new Items(index + 1);
			const hidden = Object.defineProperty(
				new Items(index + 1),
				index,
				unreadable,
			);
			const visible = Object.defineProperty(new Items(index + 1), index, {
				enumerable: true,
				get: () => 5,
			});
			const five = Object.defineProperty(new Items(index + 1), index, {
				enumerable: true,
				value: 5,
			});
			const explicit = Object.defineProperty(new Items(index + 1), index, {
				enumerable: true,
				value: undefined,
			});

			for (const masked of [inherited, hidden]) {
				expect(isEqual(masked, explicit)).toBe(true);
				expect(isEqual(explicit, masked)).toBe(true);
				expect(isEqualWith(masked, explicit, () => undefined)).toBe(true);
				expect(hash(masked)).toBe(hash(explicit));
			}
			expect(isEqual(visible, five)).toBe(true);
			expect(hash(visible)).toBe(hash(five));
			expect(isEqual(visible, sparse(index + 1, { [index]: 5 }))).toBe(false);
		},
	);

	it.each([0, 300])(
		"rechecks the right index after reading the left getter at index %i",
		(index) => {
			const right = sparse(index + 1, { [index]: 5 });
			const left = Object.defineProperty(Array(index + 1), index, {
				enumerable: true,
				get() {
					Object.defineProperty(right, index, {
						enumerable: false,
						get() {
							throw new Error("read a newly hidden index");
						},
					});
					return undefined;
				},
			});
			expect(isEqual(left, right)).toBe(true);
		},
	);

	it("selects a missing index once before reading the pair", () => {
		const right = new Proxy(Array(1), {
			getOwnPropertyDescriptor(target, key) {
				const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
				if (key === "0") target[0] = 7;
				return descriptor;
			},
		});
		expect(isEqual([undefined], right)).toBe(true);
		expect(right[0]).toBe(7);
		expect(isEqual([undefined], right)).toBe(false);
	});

	it("rechecks the left index after probing the right descriptor", () => {
		const prototype = Object.create(Array.prototype, {
			0: {
				get() {
					throw new Error("read a newly inherited index");
				},
			},
		});
		const left = Object.setPrototypeOf([undefined], prototype);
		const right = new Proxy(Object.setPrototypeOf([undefined], prototype), {
			getOwnPropertyDescriptor(target, key) {
				if (key === "0") Reflect.deleteProperty(left, key);
				return Reflect.getOwnPropertyDescriptor(target, key);
			},
		});
		expect(isEqual(left, right)).toBe(true);
		expect(Object.hasOwn(left, 0)).toBe(false);
	});

	it("compares Maps by key membership, then value", () => {
		const key = {};
		expect(isEqual(new Map([[1, { a: 1 }]]), new Map([[1, { a: 1 }]]))).toBe(
			true,
		);
		expect(isEqual(new Map([[NaN, 1]]), new Map([[NaN, 1]]))).toBe(true);
		expect(isEqual(new Map([[key, 1]]), new Map([[key, 1]]))).toBe(true);
		expect(isEqual(new Map([[{}, 1]]), new Map([[{}, 1]]))).toBe(false);
		expect(isEqual(new Map([[1, 1]]), new Map([[1, 2]]))).toBe(false);
		expect(isEqual(new Map([[1, 1]]), new Map([[2, 1]]))).toBe(false);
		const pair = new Map([
			[1, 1],
			[2, 2],
		]);
		expect(isEqual(new Map([[1, 1]]), pair)).toBe(false);
		expect(
			isEqual(
				new Map([
					[1, 1],
					[2, 2],
				]),
				new Map([
					[2, 2],
					[1, 1],
				]),
			),
		).toBe(true);
	});

	it("compares Sets by membership", () => {
		const member = {};
		expect(isEqual(new Set([1, 2]), new Set([2, 1]))).toBe(true);
		expect(isEqual(new Set([member]), new Set([member]))).toBe(true);
		expect(isEqual(new Set([{}]), new Set([{}]))).toBe(false);
		expect(isEqual(new Set([1]), new Set([1, 2]))).toBe(false);
		expect(isEqual(new Set([0]), new Set([-0]))).toBe(true);
	});

	it("compares Dates, RegExps, buffers, views and boxes by content", () => {
		expect(isEqual(new Date(1), new Date(1))).toBe(true);
		expect(isEqual(new Date(1), new Date(2))).toBe(false);
		expect(isEqual(new Date(NaN), new Date(NaN))).toBe(true);
		expect(isEqual(/a/g, /a/i)).toBe(false);
		expect(isEqual(/a/, /b/)).toBe(false);
		expect(isEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
		expect(isEqual(new Uint8Array([1]), new Int8Array([1]))).toBe(false);
		expect(isEqual(new Uint8Array([1]), new Uint8Array([1, 0]))).toBe(false);
		expect(
			isEqual(new Float64Array([0, NaN]), new Float64Array([-0, NaN])),
		).toBe(true);
		expect(isEqual(new Float64Array([1]), new Float64Array([1, 2]))).toBe(
			false,
		);
		const [left, right] = [new Float64Array([1, 2]), new Float64Array([9, 9])];
		expect(isEqual(left, right)).toBe(false);
		expect(isEqual(new ArrayBuffer(2), new ArrayBuffer(2))).toBe(true);
		expect(isEqual(new Uint8Array([1]).buffer, new ArrayBuffer(1))).toBe(false);
		expect(
			isEqual(
				new DataView(new Uint8Array([1]).buffer),
				new DataView(new ArrayBuffer(1)),
			),
		).toBe(false);
		expect(isEqual(Object(1), Object(1))).toBe(true);
		expect(isEqual(Object(1), Object(2))).toBe(false);
		expect(isEqual(Object("a"), "a")).toBe(false);
		expect(isEqual(runInNewContext("new Date(5)"), new Date(5))).toBe(true);
	});

	describe.each(["g", "y", ""])('RegExp flags "%s"', (flags) => {
		it.each([
			{ left: 1000, right: 0, equal: false },
			{ left: 1000, right: 1000, equal: true },
			{ left: NaN, right: NaN, equal: true },
			{ left: NaN, right: 0, equal: false },
			{ left: 0, right: -0, equal: true },
		])(
			"isEqual compares RegExp lastIndex: $left vs $right",
			({ left, right, equal }) => {
				const a = new RegExp("foo", flags);
				const b = new RegExp("foo", flags);
				a.lastIndex = left;
				b.lastIndex = right;

				expect(isEqual(a, b)).toBe(equal);
			},
		);
	});

	it("compares every other object by identity", () => {
		const fn = () => {};
		expect(isEqual(new Point(1, 2), new Point(1, 2))).toBe(false);
		const point = new Point(1, 2);
		expect(isEqual(point, point)).toBe(true);
		expect(isEqual(fn, fn)).toBe(true);
		expect(
			isEqual(
				() => {},
				() => {},
			),
		).toBe(false);
		expect(
			isEqual({ [Symbol.toStringTag]: "X" }, { [Symbol.toStringTag]: "X" }),
		).toBe(false);
	});

	it("compares errors by name, message, cause, errors and own enumerable properties", () => {
		expect(isEqual(new Error("x"), new Error("x"))).toBe(true);
		expect(isEqual(new Error("x"), new Error("y"))).toBe(false);
		expect(isEqual(new TypeError("x"), new Error("x"))).toBe(false);
		expect(
			isEqual(new Error("x", { cause: [1] }), new Error("x", { cause: [1] })),
		).toBe(true);
		expect(
			isEqual(new Error("x", { cause: 1 }), new Error("x", { cause: 2 })),
		).toBe(false);
		expect(isEqual(new Error("x", { cause: undefined }), new Error("x"))).toBe(
			false,
		);
		expect(
			isEqual(
				Object.assign(new Error("x"), { code: 1 }),
				Object.assign(new Error("x"), { code: 1 }),
			),
		).toBe(true);
		expect(
			isEqual(Object.assign(new Error("x"), { code: 1 }), new Error("x")),
		).toBe(false);
		expect(
			isEqual(new AggregateError([1], "x"), new AggregateError([1], "x")),
		).toBe(true);
		expect(
			isEqual(new AggregateError([1], "x"), new AggregateError([2], "x")),
		).toBe(false);
		expect(
			isEqual(
				Object.assign(new Error("x"), {
					line: 1,
					column: 2,
					sourceURL: "a.js",
				}),
				Object.assign(new Error("x"), {
					line: 3,
					column: 4,
					sourceURL: "b.js",
				}),
			),
		).toBe(true);
		expect(
			isEqual(runInNewContext('new RangeError("x")'), new RangeError("x")),
		).toBe(true);
		const renamed = new Error("x");
		renamed.name = "Custom";
		expect(isEqual(renamed, new Error("x"))).toBe(false);
		const cyclic = new Error("x");
		const twin = new Error("x");
		Object.assign(cyclic, { cause: cyclic });
		Object.assign(twin, { cause: twin });
		expect(isEqual(cyclic, twin)).toBe(true);
	});

	it("compares arguments objects like arrays", () => {
		const args = function (..._rest: unknown[]) {
			// biome-ignore lint/complexity/noArguments: the arguments object is the value under test
			return arguments;
		};
		expect(isEqual(args(1, [2]), args(1, [2]))).toBe(true);
		expect(isEqual(args(1), args(1, 2))).toBe(false);
		expect(isEqual(args(1), [1])).toBe(false);
		expect(isEqual(args(1), { 0: 1 })).toBe(false);
	});

	it.each([0, 300])(
		"ignores hidden and inherited arguments accessors at index %i",
		(index) => {
			function args() {
				// biome-ignore lint/complexity/noArguments: the arguments object is the value under test
				return arguments;
			}
			const unreadable = {
				get: () => {
					throw new Error("read a masked arguments index");
				},
			};
			const prototype = Object.create(Object.prototype, {
				[index]: unreadable,
			});
			const make = () =>
				Object.setPrototypeOf(
					Object.assign(args(), { length: index + 1 }),
					prototype,
				);
			const inherited = make();
			const hidden = Object.defineProperty(make(), index, unreadable);
			const explicit = Object.defineProperty(make(), index, {
				value: undefined,
				enumerable: true,
			});
			for (const masked of [hidden, inherited]) {
				expect(isEqual(masked, explicit)).toBe(true);
				expect(isEqual(explicit, masked)).toBe(true);
				expect(hash(masked)).toBe(hash(explicit));
			}
		},
	);

	it("compares sparse arguments objects whose length is a BigInt", () => {
		const args = function () {
			// biome-ignore lint/complexity/noArguments: the arguments object is the value under test
			return arguments;
		};
		const [left, right] = [args(), args()];
		Object.assign(left, { length: 300n });
		Object.assign(right, { length: 300n });
		expect(isEqual(left, right)).toBe(true);
	});

	it.each([undefined, 1, "Arguments"])(
		"compares and hashes genuine arguments with tag %s",
		(tag) => {
			const args = function (..._rest: unknown[]) {
				// biome-ignore lint/complexity/noArguments: the arguments object is the value under test
				return arguments;
			};
			const tagged = (entry: number) =>
				Object.defineProperty(args(entry), Symbol.toStringTag, { value: tag });
			expect(isEqual(tagged(1), tagged(1))).toBe(true);
			expect(isEqual(tagged(1), args(1))).toBe(true);
			expect(hash(tagged(1))).toBe(hash(args(1)));
			expect(isEqual(tagged(1), tagged(2))).toBe(false);
		},
	);

	it("needs one class on both sides", () => {
		class MyMap<K, V> extends Map<K, V> {}
		class MyArray<T> extends Array<T> {}
		expect(isEqual(new MyMap([[1, 1]]), new MyMap([[1, 1]]))).toBe(true);
		expect(isEqual(new MyMap(), new Map())).toBe(false);
		expect(isEqual(MyArray.from([1]), [1])).toBe(false);
	});

	it("compares intrinsic Map and Set sizes symmetrically", () => {
		for (const [full, empty] of [
			[new Map([[1, 2]]), new Map()],
			[new Set([1]), new Set()],
		]) {
			for (const value of [full, empty])
				Object.defineProperty(value, "size", { value: 0 });
			expect(isEqual(full, empty)).toBe(false);
			expect(isEqual(empty, full)).toBe(false);
		}
	});

	it("compares intrinsic view contents despite shadowed lengths", () => {
		const float = new Float64Array([1]);
		Object.defineProperty(float, "length", { value: 0 });
		expect(isEqual(float, new Float64Array([1]))).toBe(true);
		expect(isEqual(float, new Float64Array())).toBe(false);
		const byte = new Uint8Array([5]);
		Object.defineProperty(byte, "byteLength", { value: 0 });
		expect(isEqual(byte, new Uint8Array([5]))).toBe(true);
		expect(isEqual(byte, new Uint8Array())).toBe(false);
	});

	it("distinguishes typed-array element types even with the same prototype", () => {
		expect(
			isEqual(
				new Uint8Array([5]),
				Object.setPrototypeOf(new Int8Array([5]), Uint8Array.prototype),
			),
		).toBe(false);
	});

	it("compares RegExp content through intrinsic accessors", () => {
		const pattern = /cat/dgi;
		const unreadable = {
			get() {
				throw new Error("read RegExp override");
			},
		};
		Object.defineProperties(pattern, {
			source: unreadable,
			flags: unreadable,
			ignoreCase: unreadable,
			[Symbol.toStringTag]: { value: "Map" },
		});
		expect(isEqual(pattern, /cat/dgi)).toBe(true);
		expect(isEqual(pattern, /cat/dg)).toBe(false);
		expect(isEqual(pattern, /dog/dgi)).toBe(false);
	});

	it("classifies records tagged Arguments by their indexed contents", () => {
		const first = { 0: 1, length: 1, x: 1, [Symbol.toStringTag]: "Arguments" };
		const second = { ...first, x: 2 };
		expect(isEqual(first, second)).toBe(true);
		expect(hash(first)).toBe(hash(second));
	});

	it("ignores enumerable stack values on otherwise equal errors", () => {
		const [a, b] = [new Error("x"), new Error("x")];
		Object.defineProperty(a, "stack", { value: "left", enumerable: true });
		Object.defineProperty(b, "stack", {
			value: "right",
			enumerable: true,
			configurable: true,
		});
		expect(isEqual(a, b)).toBe(true);
		Object.defineProperty(b, "stack", {
			get() {
				throw new Error("read stack");
			},
		});
		expect(isEqual(a, b)).toBe(true);
	});

	it("calls no method of the values it compares", () => {
		const spy = vi.fn(() => true);
		const odd = {
			equals: spy,
			valueOf: spy,
			toJSON: spy,
			[Symbol.iterator]: spy,
		};
		expect(isEqual(odd, { ...odd })).toBe(true);
		class Weird<K, V> extends Map<K, V> {
			override has(_key: K): boolean {
				return spy();
			}
			override entries(): MapIterator<[K, V]> {
				spy();
				return super.entries();
			}
		}
		expect(isEqual(new Weird([[1, 1]]), new Weird([[1, 2]]))).toBe(false);
		class WeirdSet<T> extends Set<T> {
			override has(_value: T): boolean {
				return spy();
			}
			override values(): SetIterator<T> {
				spy();
				return super.values();
			}
			override [Symbol.iterator](): SetIterator<T> {
				spy();
				return super[Symbol.iterator]();
			}
		}
		expect(isEqual(new WeirdSet([1]), new WeirdSet([2]))).toBe(false);
		class WeirdDate extends Date {
			override getTime(): number {
				spy();
				return 0;
			}
		}
		expect(isEqual(new WeirdDate(1), new WeirdDate(2))).toBe(false);
		class WeirdRegExp extends RegExp {}
		expect(isEqual(new WeirdRegExp("a", "g"), new WeirdRegExp("a", "g"))).toBe(
			true,
		);
		expect(isEqual(new WeirdRegExp("a", "g"), new WeirdRegExp("b", "g"))).toBe(
			false,
		);
		class WeirdFloats extends Float64Array {}
		expect(isEqual(new WeirdFloats([1, 2]), new WeirdFloats([9, 9]))).toBe(
			false,
		);
		expect(spy).not.toHaveBeenCalled();
	});

	it("compares shared and cyclic structures once each", () => {
		const a: unknown[] = [1];
		a.push(a);
		const b: unknown[] = [1];
		b.push(b);
		expect(isEqual(a, b)).toBe(true);
		expect(isEqual(ring(31), ring(37))).toBe(true);
		expect(isEqual(diamond(60), diamond(60))).toBe(true);
	});

	it("stops at 1000 levels of nesting", () => {
		expect(isEqual(nest(1000), nest(1000))).toBe(true);
		expect(() => isEqual(nest(1001), nest(1001))).toThrow(
			new RangeError("nesting deeper than 1000 levels"),
		);
		expect(isEqual(nest(5), nest(5))).toBe(true);
	});

	it("propagates the caller error", () => {
		const error = overflow();
		const deep = {
			get a(): never {
				throw error;
			},
		};
		expect(() => isEqual([deep], [{ a: 1 }])).toThrow(error);
		expect(isEqual(nest(1000), nest(1000))).toBe(true);
	});
});

describe("isEqualWith", () => {
	const byFields = (a: unknown, b: unknown) =>
		a instanceof Point && b instanceof Point
			? a.x === b.x && a.y === b.y
			: undefined;

	it("lets a customizer decide pairs and fall through with undefined", () => {
		expect(isEqualWith([new Point(1, 2)], [new Point(1, 2)], byFields)).toBe(
			true,
		);
		expect(
			isEqualWith({ p: new Point(1, 2) }, { p: new Point(1, 3) }, byFields),
		).toBe(false);
		expect(isEqualWith(1, 2, () => true)).toBe(true);
	});

	it("calls the strict root customizer with three arguments and no receiver", () => {
		expect(
			isEqualWith(1, 2, function (this: unknown, ...args) {
				expect(args).toEqual([1, 2, undefined]);
				return this === undefined;
			}),
		).toBe(true);
	});

	it("keeps the original customizer when a callback tries to replace it", () => {
		const keys: unknown[] = [];
		expect(
			isEqualWith(
				[1, 2],
				[1, 3],
				function (this: { customizer?: () => boolean } | undefined, ...args) {
					const key = args[2];
					keys.push(key);
					if (key === 0 && this !== undefined) this.customizer = () => true;
					return undefined;
				},
			),
		).toBe(false);
		expect(keys).toEqual([undefined, 0, 1]);
	});

	it("honors explicit binding for root, plain keys and typed elements", () => {
		const receiver = { customizer: () => false };
		const key = Symbol("key");
		const keys: unknown[] = [];
		function customize(
			this: typeof receiver,
			...args: [unknown, unknown, unknown]
		) {
			expect(this).toBe(receiver);
			expect(args).toHaveLength(3);
			keys.push(args[2]);
			this.customizer = () => true;
			return undefined;
		}
		const bound = customize.bind(receiver);
		const unreadable = {
			get() {
				throw new Error("read a customizer method");
			},
		};
		Object.defineProperties(bound, { call: unreadable, apply: unreadable });
		expect(
			isEqualWith(
				{ 1: 1, [key]: Uint8Array.of(1, 2) },
				{ 1: 1, [key]: Uint8Array.of(1, 3) },
				bound,
			),
		).toBe(false);
		expect(keys).toEqual([undefined, "1", key, 0, 1]);
	});

	it("lets typed elements override mismatches and reject equal values", () => {
		const a = Uint8Array.of(1, 2);
		const b = Uint8Array.of(3, 2);
		const pass = vi.fn((left, _right, key) =>
			typeof left === "number" && key === 0 ? true : undefined,
		);
		expect(isEqualWith([a, a], [b, b], pass)).toBe(true);
		expect(pass.mock.calls).toEqual([
			[[a, a], [b, b], undefined],
			[a, b, 0],
			[1, 3, 0],
			[2, 2, 1],
			[a, b, 1],
		]);
		const fail = vi.fn((_a, _b, key) => (key === 0 ? false : undefined));
		expect(isEqualWith(a, Uint8Array.of(1, 2), fail)).toBe(false);
		expect(fail).toHaveBeenCalledTimes(2);
		expect(isEqualWith(a, b, () => undefined)).toBe(false);
	});

	it.each([Float16Array, Float32Array, Float64Array])(
		"defers to SameValueZero for $name elements",
		(FloatArray) => {
			const a = new FloatArray([NaN, -0]);
			const b = new FloatArray([NaN, 0]);
			const defer = vi.fn(() => undefined);
			expect(isEqualWith(a, b, defer)).toBe(true);
			expect(defer.mock.calls).toEqual([
				[a, b, undefined],
				[NaN, NaN, 0],
				[-0, 0, 1],
			]);
		},
	);

	it("checks identity, custom decisions, kind and intrinsic length before visiting elements", () => {
		const a = Object.defineProperty(Uint8Array.of(1), "length", { value: 2 });
		const differentKind = Object.setPrototypeOf(
			Int8Array.of(1),
			Uint8Array.prototype,
		);
		const longer = Uint8Array.of(1, 2);
		const defer = vi.fn(() => undefined);
		expect(isEqualWith(a, a, defer)).toBe(true);
		expect(isEqualWith(a, differentKind, defer)).toBe(false);
		expect(isEqualWith(a, longer, defer)).toBe(false);
		expect(defer.mock.calls).toEqual([
			[a, a, undefined],
			[a, differentKind, undefined],
			[a, longer, undefined],
		]);
		expect(isEqualWith(a, a, () => false)).toBe(false);
		expect(isEqualWith(a, differentKind, () => true)).toBe(true);
		expect(isEqualWith(a, longer, () => true)).toBe(true);
	});

	it("customizes buffer and DataView pairs without visiting their bytes", () => {
		const a = Uint8Array.of(1).buffer;
		const b = Uint8Array.of(2).buffer;
		const allowElement = vi.fn((_a, _b, key) =>
			typeof key === "number" ? true : undefined,
		);
		expect(isEqualWith(a, b, allowElement)).toBe(false);
		const left = new DataView(a);
		const right = new DataView(b);
		expect(isEqualWith(left, right, allowElement)).toBe(false);
		expect(allowElement.mock.calls).toEqual([
			[a, b, undefined],
			[left, right, undefined],
		]);
		expect(isEqualWith(a, b, () => true)).toBe(true);
		expect(isEqualWith(left, right, () => true)).toBe(true);
	});

	it("reads live typed elements up to the initial length after a view grows", () => {
		const buffer = new ArrayBuffer(2, { maxByteLength: 3 });
		const a = new Uint8Array(buffer);
		const keys: unknown[] = [];
		expect(
			isEqualWith(a, Uint8Array.of(0, 1), (_a, _b, key) => {
				keys.push(key);
				if (key === 0) {
					buffer.resize(3);
					a[1] = 1;
				}
				return undefined;
			}),
		).toBe(true);
		expect(keys).toEqual([undefined, 0, 1]);
	});

	it("stops when shrinkage removes a needed typed index from both views", () => {
		const buffer = new ArrayBuffer(4, { maxByteLength: 4 });
		const a = new Uint8Array(buffer, 0, 2);
		const b = new Uint8Array(buffer, 2, 2);
		const keys: unknown[] = [];
		expect(
			isEqualWith(a, b, (_a, _b, key) => {
				keys.push(key);
				if (key === 0) buffer.resize(0);
				return undefined;
			}),
		).toBe(false);
		expect(keys).toEqual([undefined, 0]);
	});

	it.each([0, 1])(
		"throws on a needed typed element after operand %i detaches",
		(side) => {
			const a = Uint8Array.of(1, 2);
			const b = Uint8Array.of(1, 2);
			const buffer = side === 0 ? a.buffer : b.buffer;
			const keys: unknown[] = [];
			expect(() =>
				isEqualWith({ a }, { a: b }, (_a, _b, key) => {
					keys.push(key);
					if (key === 0) buffer.transfer();
					return undefined;
				}),
			).toThrow(TypeError);
			expect(keys).toEqual([undefined, "a", 0]);
			expect(isEqualWith(nest(1000), nest(1000), () => undefined)).toBe(true);
		},
	);

	it("keeps a completed element decision when the hook detaches its view", () => {
		const a = Uint8Array.of(1);
		expect(
			isEqualWith(a, Uint8Array.of(2), (_a, _b, key) => {
				if (key === undefined) return undefined;
				a.buffer.transfer();
				return true;
			}),
		).toBe(true);
		expect(isEqualWith(a, a, () => undefined)).toBe(true);
		expect(() => isEqualWith(a, new Uint8Array(), () => undefined)).toThrow(
			TypeError,
		);
	});

	it.each([
		{ value: 1, equal: true },
		{ value: 2, equal: false },
	])(
		"can omit a missing key by deciding the parent pair: $value",
		({ value, equal }) => {
			const a = { value: 1, creation: 100 };
			const b = { value };

			const result = isEqualWith(a, b, (left, right, key) =>
				key === undefined &&
				typeof left === "object" &&
				left !== null &&
				typeof right === "object" &&
				right !== null
					? isEqual(omit(left, ["creation"]), omit(right, ["creation"]))
					: undefined,
			);

			expect(result).toBe(equal);
		},
	);

	it("leaves Set members and Map keys to SameValueZero", () => {
		const points = (...xs: number[]) => new Set(xs.map((x) => new Point(x, 0)));
		expect(isEqualWith(points(1), points(1), byFields)).toBe(false);
		const bySetFields = (a: unknown, b: unknown) =>
			a instanceof Set && b instanceof Set
				? a.size === b.size &&
					[...a].every((p) => [...b].some((q) => byFields(p, q) === true))
				: undefined;
		expect(isEqualWith(points(1, 2), points(2, 1), bySetFields)).toBe(true);
		expect(isEqualWith(points(1), points(2), bySetFields)).toBe(false);
	});

	it("does not take a customizer to be transitive", () => {
		const near = (a: unknown, b: unknown) =>
			typeof a === "number" && typeof b === "number"
				? Math.abs(a - b) <= 1
				: undefined;
		const [a, b, c] = [{ v: 0 }, { v: 1 }, { v: 2 }];
		expect(isEqualWith(a, b, near)).toBe(true);
		expect(isEqualWith(a, c, near)).toBe(false);
		expect(isEqualWith([a, b, a], [b, c, c], near)).toBe(false);
		const [p, q, r, s] = [{ v: 1 }, { v: 3 }, { v: 2 }, { v: 4 }];
		expect(isEqualWith([p, q, q, p], [r, r, s, s], near)).toBe(false);
	});

	it("compares shared and cyclic structures once per pair", () => {
		const fallThrough = () => undefined;
		const a: unknown[] = [1];
		a.push(a);
		const b: unknown[] = [1];
		b.push(b);
		expect(isEqualWith(a, b, fallThrough)).toBe(true);
		expect(isEqualWith(ring(2), ring(3), fallThrough)).toBe(true);
		expect(isEqualWith(diamond(60), diamond(60), fallThrough)).toBe(true);
	});

	it("passes the key each pair was found under", () => {
		const seen: unknown[] = [];
		isEqualWith({ a: [1] }, { a: [1] }, (_a, _b, key) => {
			seen.push(key);
			return undefined;
		});
		expect(seen).toEqual([undefined, "a", 0]);
		const mapKeys: unknown[] = [];
		isEqualWith(new Map([["k", 1]]), new Map([["k", 1]]), (_a, _b, key) => {
			mapKeys.push(key);
			return undefined;
		});
		expect(mapKeys).toEqual([undefined, "k"]);
	});

	it("ignores added sparse indices, skips deleted indices and reads current values", () => {
		const a = sparse(4_000_000_001, { 300: 1, 301: 2, 4e9: 3 });
		const b = sparse(4_000_000_001, { 300: 1, 301: 2, 4e9: 4 });
		const seen: unknown[] = [];
		expect(
			isEqualWith(a, b, (_a, _b, key) => {
				seen.push(key);
				if (key === 300) {
					Reflect.deleteProperty(a, "301");
					Reflect.deleteProperty(b, "301");
					a[2e9] = 2;
					b[4e9] = 3;
				}
				return undefined;
			}),
		).toBe(true);
		expect(seen).toEqual([undefined, 300, 4e9]);
	});

	it("ignores indices appended past the original sparse array length", () => {
		const a = sparse(301, { 300: 1 });
		const b = sparse(301, { 300: 1 });
		expect(
			isEqualWith(a, b, (_a, _b, key) => {
				if (key === 300) {
					a.push(2);
					b.push(2);
				}
				return undefined;
			}),
		).toBe(true);
	});

	it("visits right-only sparse indices before reading later keys on the left", () => {
		const a = sparse(302, { 301: 0 });
		const b = sparse(302, { 300: undefined, 301: 2 });
		const seen: unknown[] = [];
		expect(
			isEqualWith(a, b, (_a, _b, key) => {
				seen.push(key);
				if (key === 300) a[301] = 2;
				return undefined;
			}),
		).toBe(true);
		expect(seen).toEqual([undefined, 300, 301]);
	});

	it("enumerates widely spaced indices once with a no-op customizer", () => {
		const a: number[] = [];
		for (let i = 1; i <= 1000; i++) a[i * 1500] = i;
		let scans = 0;
		const b = new Proxy(a, {
			ownKeys(target) {
				scans++;
				return Reflect.ownKeys(target);
			},
		});
		expect(isEqualWith(a, b, () => undefined)).toBe(true);
		expect(scans).toBe(1);
	});

	it("can call isEqual from the customizer", () => {
		const nested = (a: unknown, b: unknown) =>
			a instanceof Point && b instanceof Point
				? isEqual({ ...a }, { ...b })
				: undefined;
		expect(isEqualWith([new Point(1, 2)], [new Point(1, 2)], nested)).toBe(
			true,
		);
	});

	it("propagates the caller error", () => {
		const error = overflow();
		const customizer = (a: unknown) => {
			if (a === "deep") throw error;
			return undefined;
		};
		expect(() => isEqualWith([["deep"]], [["deep"]], customizer)).toThrow(
			error,
		);
		expect(isEqualWith(nest(1000), nest(1000), () => undefined)).toBe(true);
	});

	it("needs a function", () => {
		expect(() => isEqualWith(1, 1, undefined as never)).toThrow(
			new TypeError("customizer must be a function"),
		);
	});
});
