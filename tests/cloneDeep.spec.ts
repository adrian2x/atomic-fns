import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { cloneDeep, isEqual } from "../src/object/index.ts";
import { sparse } from "./sparse.ts";

const tag = Symbol("tag");

class MyArray extends Array<unknown> {}
class MyMap extends Map<unknown, unknown> {}
class MySet extends Set<unknown> {}
class MyDate extends Date {}
class MyRegExp extends RegExp {}
class MyBuffer extends ArrayBuffer {}
class MyShared extends SharedArrayBuffer {}
class MyBytes extends Uint8Array {}
class MyView extends DataView<ArrayBuffer> {}

/** A subclass instance of each copied kind. */
const SUBCLASSED: ReadonlyArray<{
	name: string;
	make: () => object;
	copiesStringKeys: boolean;
}> = [
	{ name: "Array", make: () => MyArray.from([1]), copiesStringKeys: true },
	{ name: "Map", make: () => new MyMap([[1, 1]]), copiesStringKeys: true },
	{ name: "Set", make: () => new MySet([1]), copiesStringKeys: true },
	{ name: "Date", make: () => new MyDate(1), copiesStringKeys: true },
	{
		name: "RegExp",
		make: () => new MyRegExp("a", "g"),
		copiesStringKeys: true,
	},
	{ name: "ArrayBuffer", make: () => new MyBuffer(2), copiesStringKeys: true },
	{
		name: "SharedArrayBuffer",
		make: () => new MyShared(2),
		copiesStringKeys: true,
	},
	{ name: "Uint8Array", make: () => new MyBytes(2), copiesStringKeys: false },
	{
		name: "DataView",
		make: () => new MyView(new ArrayBuffer(2)),
		copiesStringKeys: true,
	},
	{
		name: "Number",
		make: () =>
			Object.setPrototypeOf(Object(1), class extends Number {}.prototype),
		copiesStringKeys: true,
	},
	{
		name: "String",
		make: () =>
			Object.setPrototypeOf(Object("ab"), class extends String {}.prototype),
		copiesStringKeys: false,
	},
];

describe("cloneDeep", () => {
	it("copies plain objects and arrays all the way down", () => {
		const src = { a: [{ b: 1 }], c: { d: "x" } };
		const copy = cloneDeep(src);
		expect(copy).toEqual(src);
		expect(copy.a).not.toBe(src.a);
		expect(copy.a[0]).not.toBe(src.a[0]);
		expect(copy.c).not.toBe(src.c);
	});

	it("keeps a null prototype", () => {
		const bare = Object.create(null) as Record<string, number>;
		bare.a = 1;
		expect(Object.getPrototypeOf(cloneDeep(bare))).toBeNull();
	});

	it("copies own enumerable symbol keys and skips non-enumerable ones", () => {
		const sym = Symbol("s");
		const hidden = Symbol("h");
		const src: Record<symbol, unknown> = { [sym]: { v: 1 } };
		Object.defineProperty(src, hidden, { value: 2, enumerable: false });
		const copy = cloneDeep(src);
		expect(copy[sym]).toEqual({ v: 1 });
		expect(copy[sym]).not.toBe(src[sym]);
		expect(hidden in copy).toBe(false);
	});

	it("snapshots extras in one pass and rechecks ownership and enumerability", () => {
		const live = Symbol("live");
		const hiddenLater = Symbol("hidden later");
		const shownLater = Symbol("shown later");
		const added = Symbol("added");
		const events: string[] = [];
		const source = {
			get first() {
				Reflect.deleteProperty(source, "gone");
				Object.setPrototypeOf(source, {
					get gone() {
						events.push("inherited gone");
						return 99;
					},
				});
				Object.defineProperty(source, hiddenLater, { enumerable: false });
				Object.defineProperty(source, shownLater, { enumerable: true });
				Object.assign(source, { added: 5, [added]: 6, [live]: 7 });
				return 1;
			},
			gone: 2,
			last: 3,
			[live]: 4,
			[hiddenLater]: 8,
		};
		Object.defineProperty(source, shownLater, {
			value: 9,
			configurable: true,
		});
		const proxy = new Proxy(source, {
			ownKeys() {
				events.push("ownKeys");
				return [live, "first", "gone", hiddenLater, "last", shownLater];
			},
			get(target, key, receiver) {
				if (key !== Symbol.toStringTag) events.push(String(key));
				return Reflect.get(target, key, receiver);
			},
		});
		const copy = cloneDeep(proxy);
		expect(events).toEqual(["ownKeys", "first", "last", "Symbol(live)"]);
		expect(Reflect.ownKeys(copy)).toEqual(["first", "last", live]);
		expect(copy).toEqual({ first: 1, last: 3, [live]: 7 });
	});

	it("copies Map values and keeps Map keys by identity", () => {
		const key = { k: 1 };
		const value = { v: 1 };
		const copy = cloneDeep(new Map([[key, value]]));
		expect(copy.has(key)).toBe(true);
		expect(copy.get(key)).toEqual(value);
		expect(copy.get(key)).not.toBe(value);
	});

	it("keeps private extra-key snapshots independent of array iterators", () => {
		const iterate = Array.prototype[Symbol.iterator];
		const source = new Proxy(
			{ first: { id: 1 }, [tag]: 2 },
			{
				ownKeys() {
					Array.prototype[Symbol.iterator] = function () {
						return iterate.call(
							this.length === 1 && this[0] === "first" ? [] : this,
						);
					};
					return [tag, "first"];
				},
			},
		);
		let copy: typeof source;
		try {
			copy = cloneDeep(source);
		} finally {
			Array.prototype[Symbol.iterator] = iterate;
		}
		expect(Reflect.ownKeys(copy)).toEqual(["first", tag]);
		expect(copy.first).toEqual({ id: 1 });
		expect(copy[tag]).toBe(2);
	});

	it("keeps interleaved extra keys private from wrapped built-ins", () => {
		const filter = Array.prototype.filter;
		const defineProperty = Object.defineProperty;
		let captured: unknown[] | undefined;
		const source = new Proxy(
			{
				get first() {
					if (captured !== undefined) captured.length = 0;
					return 1;
				},
				second: 2,
				[tag]: 3,
			},
			{
				ownKeys() {
					return [tag, "first", "second"];
				},
			},
		);
		let copy: typeof source;
		Array.prototype.filter = function (
			this: unknown[],
			...args: Parameters<typeof filter>
		) {
			if (this[0] === tag && this[1] === "first" && this[2] === "second") {
				captured = this;
			}
			return Reflect.apply(filter, this, args);
		};
		Object.defineProperty = new Proxy(defineProperty, {
			apply(target, receiver, args) {
				if (Array.isArray(args[0]) && args[2].value === tag) {
					captured = args[0];
					return args[0];
				}
				return Reflect.apply(target, receiver, args);
			},
		});
		try {
			copy = cloneDeep(source);
		} finally {
			Object.defineProperty = defineProperty;
			Array.prototype.filter = filter;
		}
		expect(Reflect.ownKeys(copy)).toEqual(["first", "second", tag]);
		expect(copy).toEqual({ first: 1, second: 2, [tag]: 3 });
		expect(captured).toBeUndefined();
	});

	it("closes the native iterator when a nested property throws", () => {
		const failure = new Error("getter failure");
		const source = new Map([
			[
				"key",
				[
					{
						get leaf(): never {
							throw failure;
						},
					},
				],
			],
		]);
		const prototype = Object.getPrototypeOf(source.entries()) as object;
		let closed = 0;
		Object.defineProperty(prototype, "return", {
			configurable: true,
			value() {
				closed++;
				throw new Error("iterator close failure");
			},
		});
		let thrown: unknown;
		try {
			cloneDeep(source);
		} catch (error) {
			thrown = error;
		} finally {
			Reflect.deleteProperty(prototype, "return");
		}
		expect(thrown).toBe(failure);
		expect(closed).toBe(1);
	});

	it("copies Set members, Dates, RegExps and boxed primitives", () => {
		const member = { m: 1 };
		const [copied] = cloneDeep(new Set([member]));
		expect(copied).toEqual(member);
		expect(copied).not.toBe(member);
		const date = new Date(5);
		expect(cloneDeep(date).getTime()).toBe(5);
		expect(cloneDeep(date)).not.toBe(date);
		const re = /a/gi;
		re.exec("ba");
		const reCopy = cloneDeep(re);
		expect([reCopy.source, reCopy.flags, reCopy.lastIndex]).toStrictEqual([
			"a",
			"gi",
			2,
		]);
		expect(reCopy).not.toBe(re);
		const boxed = cloneDeep(Object("str") as string);
		expect(typeof boxed).toBe("object");
		expect(String(boxed)).toBe("str");
	});

	it("copies buffers and views, and views over one buffer share one copy", () => {
		const buffer = new Uint8Array([1, 2, 3, 4]).buffer;
		const bytes = new Uint8Array(buffer, 1, 2);
		const view = new DataView(buffer, 2, 2);
		const copy = cloneDeep({ bytes, view });
		expect(copy.bytes).not.toBe(bytes);
		expect([...copy.bytes]).toEqual([2, 3]);
		expect(copy.bytes.buffer).not.toBe(buffer);
		expect(copy.view.buffer).toBe(copy.bytes.buffer);
		expect(copy.view.getUint8(0)).toBe(3);
		copy.bytes[0] = 9;
		expect(new Uint8Array(buffer)[1]).toBe(2);
		const floats = cloneDeep(new Float64Array([0.5]));
		expect(floats).toBeInstanceOf(Float64Array);
		expect(floats[0]).toBe(0.5);
	});

	it("copies DataView extra keys as data and preserves shared values and cycles", () => {
		const view = new DataView(new ArrayBuffer(4));
		const metadata = { view };
		const source = Object.assign(view, { 0: metadata, [tag]: metadata });
		Object.defineProperty(source, "self", {
			enumerable: true,
			get: () => source,
		});
		Object.defineProperty(source, "hidden", { value: metadata });
		const copy = cloneDeep({ source, metadata });
		expect(copy.source[0]).toBe(copy.metadata);
		expect(copy.source[tag]).toBe(copy.metadata);
		expect(copy.metadata).not.toBe(metadata);
		expect(copy.metadata.view).toBe(copy.source);
		expect(Object.getOwnPropertyDescriptor(copy.source, "self")).toEqual({
			value: copy.source,
			enumerable: true,
			writable: true,
			configurable: true,
		});
		expect(Object.hasOwn(copy.source, "hidden")).toBe(false);
	});

	it("propagates a DataView string getter failure", () => {
		const view = new DataView(new ArrayBuffer(4));
		const failure = new Error("DataView getter");
		Object.defineProperty(view, "extra", {
			enumerable: true,
			get() {
				throw failure;
			},
		});
		expect(() => cloneDeep(view)).toThrow(failure);
	});

	it.each(SUBCLASSED)(
		"keeps the prototype and own keys of a $name subclass",
		({ make, copiesStringKeys }) => {
			const src = make() as Record<PropertyKey, unknown>;
			src[tag] = { t: 1 };
			src.extra = { e: 1 };
			const copy = cloneDeep(src);
			expect(copy).not.toBe(src);
			expect(Object.getPrototypeOf(copy)).toBe(Object.getPrototypeOf(src));
			expect(copy[tag]).toEqual({ t: 1 });
			expect(copy[tag]).not.toBe(src[tag]);
			expect(copy.extra).toEqual(copiesStringKeys ? { e: 1 } : undefined);
		},
	);

	it.each(SUBCLASSED)("copies a $name reached twice once", ({ make }) => {
		const src = make();
		const [first, second] = cloneDeep([src, src]);
		expect(first).not.toBe(src);
		expect(first).toBe(second);
	});

	it("copies a SharedArrayBuffer into a new SharedArrayBuffer", () => {
		const shared = new SharedArrayBuffer(2);
		new Uint8Array(shared)[1] = 7;
		const copy = cloneDeep(shared);
		expect(copy).not.toBe(shared);
		expect(copy).toBeInstanceOf(SharedArrayBuffer);
		expect([...new Uint8Array(copy)]).toEqual([0, 7]);
	});

	it("keeps a resizable buffer resizable", () => {
		const buffer = new ArrayBuffer(2, { maxByteLength: 8 });
		new Uint8Array(buffer)[0] = 3;
		const copy = cloneDeep(buffer);
		expect([copy.resizable, copy.maxByteLength, copy.byteLength]).toEqual([
			true,
			8,
			2,
		]);
		copy.resize(8);
		expect(buffer.byteLength).toBe(2);
		expect(new Uint8Array(copy)[0]).toBe(3);
	});

	it("rejects detached buffers and views nested in a record", () => {
		const buffer = new ArrayBuffer(4);
		const bytes = new Uint8Array(buffer);
		const view = new DataView(buffer, 1, 2);
		buffer.transfer();
		for (const value of [buffer, bytes, view])
			expect(() => cloneDeep({ value })).toThrow(TypeError);
	});

	it("copies a buffer whose constructor would build a different one", () => {
		class Page extends ArrayBuffer {
			constructor(options: { size: number }) {
				super(options.size);
			}
		}
		const page = new Page({ size: 8 });
		new Uint8Array(page)[7] = 1;
		const copy = cloneDeep(page);
		expect(copy).toBeInstanceOf(Page);
		expect(copy.byteLength).toBe(8);
		expect(new Uint8Array(copy)[7]).toBe(1);
	});

	it("calls no method of the values it copies", () => {
		let called = false;
		class Spy extends Map<unknown, unknown> {
			override set(key: unknown, value: unknown): this {
				called = true;
				return super.set(key, value);
			}
			override entries(): MapIterator<[unknown, unknown]> {
				called = true;
				return super.entries();
			}
		}
		const spy = new Spy([["k", 1]]);
		called = false;
		const copy = cloneDeep(spy);
		expect(called).toBe(false);
		expect(Map.prototype.get.call(copy, "k")).toBe(1);
	});

	it("copies a JSON __proto__ key as an own key, not as the prototype", () => {
		const src = JSON.parse('{"__proto__":{"isAdmin":true}}') as Record<
			string,
			unknown
		>;
		const copy = cloneDeep(src);
		expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
		expect(copy.isAdmin).toBeUndefined();
		expect(Object.getOwnPropertyDescriptor(copy, "__proto__")?.value).toEqual({
			isAdmin: true,
		});
	});

	it("copies an array or Set shared down many levels once per level", () => {
		let list: unknown[] = ["x"];
		let set: Set<unknown> = new Set(["x"]);
		for (let i = 0; i < 16; i++) {
			list = [list, list];
			set = new Set([set, [set]]);
		}
		const listCopy = cloneDeep(list);
		expect(listCopy[0]).toBe(listCopy[1]);
		const [inner, wrapped] = cloneDeep(set) as unknown as [
			Set<unknown>,
			Set<unknown>[],
		];
		expect(wrapped[0]).toBe(inner);
	});

	it("keeps holes and extra own keys of an array", () => {
		const arr = sparse(3, { 0: 1, 2: { x: 1 } });
		(arr as unknown as Record<string, unknown>).extra = "e";
		const copy = cloneDeep(arr);
		expect(copy).toHaveLength(3);
		expect(1 in copy).toBe(false);
		expect(copy[2]).toEqual({ x: 1 });
		expect((copy as unknown as Record<string, unknown>).extra).toBe("e");
	});

	it("stays linear on a huge sparse array", () => {
		const arr = sparse(2 ** 32 - 1, { 4000000000: "y" });
		const copy = cloneDeep(arr);
		expect(copy).toHaveLength(2 ** 32 - 1);
		expect(copy[4_000_000_000]).toBe("y");
	});

	it("keeps class instances, functions and errors by reference", () => {
		class Point {
			#x = 1;
			get x(): number {
				return this.#x;
			}
		}
		const point = new Point();
		const fn = (): number => 1;
		const err = new Error("e");
		const copy = cloneDeep({ point, fn, err });
		expect(copy.point).toBe(point);
		expect(copy.point.x).toBe(1);
		expect(copy.fn).toBe(fn);
		expect(copy.err).toBe(err);
	});

	it("keeps shared references shared and cycles cyclic", () => {
		const shared = { s: 1 };
		const node: Record<string, unknown> = { a: shared, b: shared };
		node.self = node;
		const copy = cloneDeep(node);
		expect(copy.a).toBe(copy.b);
		expect(copy.a).not.toBe(shared);
		expect(copy.self).toBe(copy);
		const map = new Map<string, unknown>();
		map.set("me", map);
		const mapCopy = cloneDeep(map);
		expect(mapCopy.get("me")).toBe(mapCopy);
	});

	it("copies plain data from another realm with its own prototype", () => {
		const foreign = vm.runInNewContext(
			"({ list: [1, { a: 2 }], when: new Date(0) })",
		) as {
			list: unknown[];
			when: Date;
		};
		const copy = cloneDeep(foreign);
		expect(copy.list).not.toBe(foreign.list);
		expect(Object.getPrototypeOf(copy.list)).toBe(
			Object.getPrototypeOf(foreign.list),
		);
		expect(copy.when.getTime()).toBe(0);
		expect(isEqual(copy, foreign)).toBe(true);
	});

	it("passes primitives through and stops past the nesting limit", () => {
		expect(cloneDeep(5)).toBe(5);
		expect(cloneDeep(null)).toBeNull();
		let deep: Record<string, unknown> = {};
		for (let i = 0; i < 1500; i++) deep = { a: deep };
		expect(() => cloneDeep(deep)).toThrow(RangeError);
		expect(cloneDeep({ ok: 1 })).toEqual({ ok: 1 });
	});

	it("counts nesting, not objects visited", () => {
		const wide = Array.from({ length: 2000 }, (_, i) => ({ i }));
		expect(cloneDeep(wide)).toEqual(wide);
	});

	it("propagates the caller error", () => {
		const error = new RangeError("Maximum call stack size exceeded");
		const overflowing = {
			get a(): never {
				throw error;
			},
		};
		expect(() => cloneDeep(overflowing)).toThrow(error);
	});
});

describe("cloneDeep native state", () => {
	it("bounds typed array and DataView snapshots when a buffer getter grows it", () => {
		for (const createView of [
			(buffer: SharedArrayBuffer) => new Uint16Array(buffer),
			(buffer: SharedArrayBuffer) => new DataView(buffer),
		]) {
			const buffer = new SharedArrayBuffer(4, { maxByteLength: 8 });
			Object.defineProperty(buffer, "growDuringCopy", {
				enumerable: true,
				get() {
					buffer.grow(8);
				},
			});
			const copy = cloneDeep(createView(buffer));
			expect(copy.buffer.byteLength).toBe(4);
			expect(copy.byteLength).toBe(4);
		}
	});

	it("bounds view offsets and lengths by a buffer copied earlier", () => {
		for (const growable of [false, true]) {
			const b = growable
				? new SharedArrayBuffer(4, { maxByteLength: 8 })
				: new ArrayBuffer(4, { maxByteLength: 8 });
			const view = new Uint8Array(b);
			const copy = cloneDeep({
				b,
				get view() {
					if (b instanceof ArrayBuffer) b.resize(8);
					else b.grow(8);
					return view;
				},
				get offsetView() {
					return new DataView(b, 6);
				},
			});
			expect(copy.view.buffer).toBe(copy.b);
			expect(copy.view.byteLength).toBe(4);
			expect(copy.offsetView.buffer).toBe(copy.b);
			expect(copy.offsetView.byteOffset).toBe(0);
			expect(copy.offsetView.byteLength).toBe(0);
		}
	});

	it("copies an untagged backing buffer as a record in either property order", () => {
		const buffer = Object.setPrototypeOf(
			new ArrayBuffer(4),
			null,
		) as ArrayBuffer;
		const view = new Uint8Array(buffer);
		view.set([1, 2, 3, 4]);
		for (const source of [
			{ buffer, view, other: new DataView(buffer) },
			{ view, other: new DataView(buffer), buffer },
		]) {
			const copy = cloneDeep(source);
			// views over one buffer still share one copied buffer
			expect(copy.other.buffer).toBe(copy.view.buffer);
			expect(Array.from(copy.view)).toEqual([1, 2, 3, 4]);
			// the direct reference is a record copy, as for any untagged object
			expect(copy.buffer).not.toBe(copy.view.buffer);
			expect(Object.getPrototypeOf(copy.buffer)).toBeNull();
			expect(() => ArrayBuffer.prototype.slice.call(copy.buffer, 0)).toThrow(
				TypeError,
			);
		}
	});

	it("keeps an untagged class-prototype buffer by reference in either property order", () => {
		class Foo {}
		const buffer = Object.setPrototypeOf(
			Uint8Array.of(9).buffer,
			Foo.prototype,
		) as ArrayBuffer;
		const copy = cloneDeep({
			first: buffer,
			view: new Uint8Array(buffer),
			last: buffer,
		});
		expect(copy.first).toBe(buffer);
		expect(copy.last).toBe(buffer);
		expect(copy.view.buffer).not.toBe(buffer);
		expect(copy.view[0]).toBe(9);
	});

	it("reads typed array geometry from native slots", () => {
		const buffer = Uint8Array.of(1, 2, 3, 4).buffer;
		const view = new Uint16Array(buffer, 2, 1);
		Object.defineProperties(view, {
			buffer: { value: new ArrayBuffer(16) },
			byteOffset: { value: 0 },
			byteLength: { value: 0 },
			length: { value: 0 },
		});
		const copy = cloneDeep({ buffer, view });
		expect(copy.view.buffer).toBe(copy.buffer);
		expect([
			copy.view.byteOffset,
			copy.view.byteLength,
			copy.view.length,
		]).toEqual([2, 2, 1]);
		expect([...new Uint8Array(copy.view.buffer)]).toEqual([1, 2, 3, 4]);
	});

	it("reads DataView and resizable buffer geometry from native slots", () => {
		const buffer = new ArrayBuffer(8, { maxByteLength: 16 });
		Object.defineProperties(buffer, {
			resizable: { value: false },
			maxByteLength: { value: 8 },
			[Symbol.toStringTag]: { value: "SharedArrayBuffer" },
		});
		const view = new DataView(buffer, 3, 2);
		view.setUint16(0, 1234);
		Object.defineProperties(view, {
			buffer: { value: new ArrayBuffer(8) },
			byteOffset: { value: 0 },
			byteLength: { value: 8 },
		});
		const copy = cloneDeep({ buffer, view });
		expect([copy.buffer.resizable, copy.buffer.maxByteLength]).toEqual([
			true,
			16,
		]);
		expect(copy.view.buffer).toBe(copy.buffer);
		expect([
			copy.view.byteOffset,
			copy.view.byteLength,
			copy.view.getUint16(0),
		]).toEqual([3, 2, 1234]);
	});

	it("snapshots tracking views over growable shared buffers at fixed lengths", () => {
		const buffer = new SharedArrayBuffer(4, { maxByteLength: 12 });
		Object.defineProperties(buffer, {
			[Symbol.toStringTag]: { value: "ArrayBuffer" },
			growable: { value: false },
			maxByteLength: { value: 4 },
		});
		const copy = cloneDeep({
			bytes: new Uint16Array(buffer, 2),
			view: new DataView(buffer, 1),
		});
		expect(copy.bytes.buffer).toBe(copy.view.buffer);
		expect(copy.bytes.buffer.growable).toBe(true);
		expect(copy.bytes.buffer.maxByteLength).toBe(12);
		copy.bytes.buffer.grow(12);
		expect([copy.bytes.byteOffset, copy.bytes.length]).toEqual([2, 1]);
		expect([copy.view.byteOffset, copy.view.byteLength]).toEqual([1, 3]);
		expect(buffer.byteLength).toBe(4);
	});

	it("snapshots readable bounds and rejects inaccessible DataView offsets", () => {
		const buffer = new ArrayBuffer(8, { maxByteLength: 16 });
		const tracking = new Uint16Array(buffer, 2);
		const fixed = new DataView(buffer, 2, 2);
		const empty = new DataView(buffer, 4, 0);
		const outOfBoundsBytes = new Uint16Array(buffer, 6, 1);
		const outOfBoundsView = new DataView(buffer, 6, 1);
		buffer.resize(4);
		expect(() => cloneDeep({ buffer, outOfBoundsView })).toThrow(TypeError);
		const copy = cloneDeep({
			buffer,
			tracking,
			fixed,
			empty,
			outOfBoundsBytes,
		});
		copy.buffer.resize(16);
		for (const view of [
			copy.tracking,
			copy.fixed,
			copy.empty,
			copy.outOfBoundsBytes,
		]) {
			expect(view.buffer).toBe(copy.buffer);
		}
		expect([copy.tracking.byteOffset, copy.tracking.length]).toEqual([2, 1]);
		expect([copy.fixed.byteOffset, copy.fixed.byteLength]).toEqual([2, 2]);
		expect([copy.empty.byteOffset, copy.empty.byteLength]).toEqual([4, 0]);
		expect([
			copy.outOfBoundsBytes.byteOffset,
			copy.outOfBoundsBytes.length,
		]).toEqual([0, 0]);
		expect(buffer.byteLength).toBe(4);
	});

	it("clones a FrozenSet with its native entries and prototype", async () => {
		const { FrozenSet } = await import("../src/collections/index.ts");
		const value = { n: 1 };
		const source = new FrozenSet([value]);
		const copy = cloneDeep(source);
		expect(copy).not.toBe(source);
		expect(copy).toBeInstanceOf(FrozenSet);
		expect([...copy]).toEqual([value]);
		expect([...copy][0]).not.toBe(value);
	});

	it("defines array indices without invoking subclass prototype accessors", () => {
		class Rows extends Array<number> {}
		Object.defineProperty(Rows.prototype, "0", {
			get() {
				throw new Error("read inherited index");
			},
		});
		const rows = new Rows();
		Object.defineProperty(rows, "0", { value: 5, enumerable: true });
		const copy = cloneDeep(rows);
		expect(copy).toBeInstanceOf(Rows);
		expect(Object.getOwnPropertyDescriptor(copy, "0")).toEqual({
			value: 5,
			enumerable: true,
			writable: true,
			configurable: true,
		});
	});

	it("uses intrinsic RegExp source and flags", () => {
		const expression = /cat/gi;
		Object.defineProperties(expression, {
			source: { value: "dog" },
			flags: { value: "y" },
			global: { value: false },
		});
		const copy = cloneDeep(expression);
		expect([copy.source, copy.flags, copy.test("CAT")]).toEqual([
			"cat",
			"gi",
			true,
		]);
	});

	it("clones object-valued RegExp lastIndex with cycles and aliases intact", () => {
		const expression = /cat/g;
		const cursor = { owner: expression };
		(expression as { lastIndex: unknown }).lastIndex = cursor;
		const copy = cloneDeep({ expression, cursor });
		expect(copy.cursor).not.toBe(cursor);
		expect(copy.cursor.owner).toBe(copy.expression);
		expect(copy.expression.lastIndex).toBe(copy.cursor);
	});
});
