import { runInNewContext } from "node:vm";
import { describe, expect, expectTypeOf, it } from "vitest";
import { FrozenSet } from "../src/collections/index.ts";
import { cloneDeep } from "../src/object/index.ts";
import { sparse } from "./sparse.ts";

const tag = Symbol("metadata");
const ignored = {
	enumerable: true,
	get(): never {
		throw new Error("read ignored metadata");
	},
};

class Index extends Map<number, string> {}
class Day extends Date {}
class Pattern extends RegExp {}
class SharedPage extends SharedArrayBuffer {}
class Bytes extends Uint8Array {}
class View extends DataView<ArrayBuffer> {}
class Amount extends Number {}
class Label extends String {}

const subclasses: [kind: string, value: object, copiesStrings: boolean][] = [
	["Map", new Index([[1, "one"]]), true],
	["Set", new FrozenSet([{ id: 1 }]), true],
	["Date", new Day(1), true],
	["RegExp", new Pattern("a", "g"), true],
	["SharedArrayBuffer", new SharedPage(2), true],
	["Uint8Array", new Bytes(2), false],
	["DataView", new View(new ArrayBuffer(2)), false],
	["Number", new Amount(1), true],
	["String", new Label("ab"), false],
];

type StorageViews = {
	storage: ArrayBuffer | SharedArrayBuffer;
	bytes: Uint8Array;
	view: DataView;
};

function expectIndependentStorage(copy: StorageViews, bytes: Uint8Array) {
	expect(copy.bytes.buffer).toBe(copy.storage);
	expect(copy.view.buffer).toBe(copy.storage);
	expect([...new Uint8Array(copy.storage)]).toEqual([1, 2, 3, 4]);
	expect([...copy.bytes]).toEqual([2, 3]);
	expect([copy.view.byteOffset, copy.view.byteLength]).toEqual([2, 2]);
	copy.view.setUint8(0, 9);
	expect(copy.bytes[1]).toBe(9);
	expect(bytes[1]).toBe(3);
}

describe("cloneDeep", () => {
	it("passes primitives through and retains opaque values by identity", () => {
		class Point {
			x = 1;
		}
		const numbers = [5, -0, NaN, Infinity, 1n];
		const primitives = [
			undefined,
			null,
			false,
			true,
			"",
			"😀",
			tag,
			...numbers,
		];
		for (const value of primitives) {
			expect(cloneDeep(value)).toBe(value);
		}
		const opaque = [
			new Point(),
			new Error("e"),
			Promise.resolve(1),
			new WeakMap(),
			new WeakSet(),
			[1].values(),
		];
		const copy = cloneDeep(opaque);
		for (const [index, value] of opaque.entries()) {
			expect(cloneDeep(value)).toBe(value);
			expect(copy[index]).toBe(value);
		}
	});

	it("keeps a callback's identity and signature without calling it", () => {
		let calls = 0;
		const onChange = (id: number) => {
			calls++;
			return String(id);
		};
		const copy = cloneDeep({ onChange });
		expectTypeOf(copy.onChange).toEqualTypeOf<typeof onChange>();
		expect(copy.onChange).toBe(onChange);
		expect(cloneDeep(onChange)).toBe(onChange);
		expect(calls).toBe(0);
	});

	it("copies nested data once and keeps distinct equal records separate", () => {
		const row = { id: 1 };
		const tags = new Set<unknown>(["billing", row]);
		tags.add(tags);
		const src = {
			when: new Date(0),
			tags,
			list: [row, { id: 1 }],
		} as const;
		const copy = cloneDeep(src);
		expectTypeOf(copy).toEqualTypeOf<typeof src>();
		expect(copy).not.toBe(src);
		expect(copy.list).not.toBe(src.list);
		expect(copy.list).toStrictEqual([{ id: 1 }, { id: 1 }]);
		expect(copy.list[0]).not.toBe(row);
		expect(copy.list[0]).not.toBe(copy.list[1]);
		expect(copy.when).not.toBe(src.when);
		expect(copy.when.getTime()).toBe(0);
		expect(copy.tags).not.toBe(src.tags);
		expect(copy.tags.size).toBe(3);
		const [label, item, self] = copy.tags;
		expect(label).toBe("billing");
		expect(item).toBe(copy.list[0]);
		expect(self).toBe(copy.tags);
	});

	it("keeps sibling aliases and a child pointing back to its parent", () => {
		const child: { parent?: object } = {};
		const src = { left: child, right: child };
		child.parent = src;
		const copy = cloneDeep(src);
		expect(copy.left).not.toBe(child);
		expect(copy.right).toBe(copy.left);
		expect(copy.left.parent).toBe(copy);
	});

	it("retains Map keys and preserves cycles and order across containers", () => {
		const key = { id: 1 };
		const list: unknown[] = [key];
		const members = new FrozenSet([key, list]);
		const map = new Map<object | string, unknown>([
			[key, key],
			[list, members],
		]);
		map.set("self", map);
		list.push(map, list);
		const copy = cloneDeep({ map, key, list, members });
		expect(copy.key).not.toBe(key);
		expect(copy.key).toEqual({ id: 1 });
		expect(copy.list).not.toBe(list);
		expect(copy.list[0]).toBe(copy.key);
		expect(copy.list[1]).toBe(copy.map);
		expect(copy.list[2]).toBe(copy.list);
		expect(copy.map).not.toBe(map);
		expect(copy.map.size).toBe(3);
		const keys = [...copy.map.keys()];
		expect(keys[0]).toBe(key);
		expect(keys[1]).toBe(list);
		expect(keys[2]).toBe("self");
		expect(copy.map.get(key)).toBe(copy.key);
		expect(copy.map.get(list)).toBe(copy.members);
		expect(copy.map.get("self")).toBe(copy.map);
		expect(copy.members).not.toBe(members);
		expect(copy.members).toBeInstanceOf(FrozenSet);
		expect(copy.members.size).toBe(2);
		const [first, second] = copy.members;
		expect(first).toBe(copy.key);
		expect(second).toBe(copy.list);
	});

	it("keeps special names as own data on ordinary and null-prototype records", () => {
		const data = JSON.parse(
			'{"__proto__":{"id":1},"constructor":{"id":2},"prototype":{"id":3}}',
		) as Record<string, object>;
		const bare = Object.assign(Object.create(null) as typeof data, data);
		for (const src of [data, bare]) {
			src.self = src;
			const copy = cloneDeep(src);
			expect(Object.getPrototypeOf(copy)).toBe(Object.getPrototypeOf(src));
			expect(copy.self).toBe(copy);
			for (const key of ["__proto__", "constructor", "prototype"]) {
				const field = Object.getOwnPropertyDescriptor(copy, key);
				expect(field?.value).toEqual(src[key]);
				expect(field?.value).not.toBe(src[key]);
				expect(field?.enumerable).toBe(true);
			}
		}
	});

	it("copies only enumerable own string keys from plain records", () => {
		const foreign = runInNewContext("({})") as object;
		for (const record of [{}, Object.create(null) as object, foreign]) {
			const src = Object.assign(record, { id: 1, [tag]: 2 });
			Object.defineProperty(src, "hidden", { value: 3 });
			Object.defineProperty(src, Symbol("ignored"), ignored);
			const copy = cloneDeep(src);
			expect(Reflect.ownKeys(copy)).toEqual(["id"]);
			expect(copy.id).toBe(1);
		}

		const tagged = Object.defineProperty({}, Symbol.toStringTag, ignored);
		expect(cloneDeep(tagged)).toBe(tagged);
	});

	it("copies only array indices and keeps a hole", () => {
		const item = { id: 1 };
		const src = Object.assign(sparse(3, { 0: item, 2: item }), {
			"01": item,
			[tag]: item,
		});
		Object.defineProperty(src, "extra", ignored);
		Object.defineProperty(src, Symbol("ignored"), ignored);
		const copy = cloneDeep(src);
		expect(Reflect.ownKeys(copy)).toEqual(["0", "2", "length"]);
		expect(copy[0]).toEqual(item);
		expect(copy[0]).not.toBe(item);
		expect(copy[2]).toBe(copy[0]);
		const empty: number[] = [];
		const result = cloneDeep(empty);
		expect(result).not.toBe(empty);
		expect(result).toStrictEqual([]);
	});

	it("copies a long sparse array without filling its holes", () => {
		const last = 2 ** 20 - 1;
		const src = sparse(2 ** 20, { 0: { id: 0 }, [last]: { id: 1 } });
		const copy = cloneDeep(src);
		expect(copy).toHaveLength(2 ** 20);
		expect(Object.keys(copy).length).toBe(2);
		expect(copy[last]).toEqual({ id: 1 });
	});

	it("copies every index of a sparse proxy whatever its key order", () => {
		const last = 2 ** 20 + 1;
		const target = sparse(last + 1, { [last]: { id: 1 } });
		const src = new Proxy(target, {
			ownKeys: (array) => Reflect.ownKeys(array).reverse(),
		});
		target[0] = src;
		const copy = cloneDeep(src);
		expect(copy).toHaveLength(last + 1);
		expect(copy[0]).toBe(copy);
		expect(copy[last]).toEqual({ id: 1 });
		expect(Object.keys(copy).length).toBe(2);
	});

	it("copies inherited and own non-enumerable array indices as own aliases", () => {
		class Rows extends Array<{ id: number }> {}
		const row = { id: 1 };
		Object.defineProperty(Rows.prototype, 0, { value: row });
		const src = new Rows(2);
		Object.defineProperty(src, 1, { value: row });

		const copy = cloneDeep(src);
		expect(Object.hasOwn(copy, 0)).toBe(true);
		expect(Object.hasOwn(copy, 1)).toBe(true);
		expect(copy[0]).toEqual(row);
		expect(copy[0]).not.toBe(row);
		expect(copy[1]).toBe(copy[0]);

		const error = new Error("inherited getter");
		Object.defineProperty(Rows.prototype, 2, {
			get() {
				throw error;
			},
		});
		expect(() => cloneDeep(new Rows(3))).toThrow(error);
	});

	it("copies packed aliases and cycles without reading species or calling setters", () => {
		class Packed extends Array<{ parent?: object }> {
			static override get [Symbol.species](): ArrayConstructor {
				throw new Error("read species");
			}
		}
		Object.defineProperty(Packed.prototype, 0, {
			set() {
				throw new Error("wrote through the prototype");
			},
		});
		const child: { parent?: object } = {};
		const src = new Packed(child, child);
		child.parent = src;

		const copy = cloneDeep(src);
		expect(copy).not.toBe(src);
		expect(Object.getPrototypeOf(copy)).toBe(Packed.prototype);
		expect(Object.hasOwn(copy, 0)).toBe(true);
		expect(copy[0]).not.toBe(child);
		expect(copy[1]).toBe(copy[0]);
		expect(copy[0].parent).toBe(copy);
		expect(child.parent).toBe(src);
	});

	it.each(subclasses)(
		"preserves %s subclasses and their supported own keys",
		(_, value, copiesStrings) => {
			const child = { id: 1 };
			const src = Object.assign(value, { extra: child, [tag]: child });
			const [copy, alias] = cloneDeep([src, src]);
			expect(alias).toBe(copy);
			expect(copy).not.toBe(src);
			expect(Object.getPrototypeOf(copy)).toBe(Object.getPrototypeOf(src));
			expect(copy[tag]).toEqual({ id: 1 });
			expect(copy[tag]).not.toBe(child);
			expect(Object.getOwnPropertyDescriptor(copy, tag)?.enumerable).toBe(true);
			expect(Object.hasOwn(copy, "extra")).toBe(copiesStrings);
			if (copiesStrings) expect(copy.extra).toBe(copy[tag]);
		},
	);

	it("copies native state without running subclass constructors", () => {
		class Page extends ArrayBuffer {
			#size: number;
			constructor(options: { size: number }) {
				super(options.size);
				this.#size = options.size;
			}
			get size() {
				return this.#size;
			}
		}
		const page = new Page({ size: 2 });
		new Uint8Array(page)[1] = 7;
		const metadata = { id: 1 };
		const src = Object.assign(page, { extra: metadata, [tag]: metadata });
		const [copy, alias] = cloneDeep([src, src]);
		expect(alias).toBe(copy);
		expect(copy).not.toBe(src);
		expect(copy).toBeInstanceOf(Page);
		expect([...new Uint8Array(copy)]).toEqual([0, 7]);
		expect(copy[tag]).toEqual({ id: 1 });
		expect(copy[tag]).not.toBe(src[tag]);
		expect(copy.extra).toBe(copy[tag]);
		expect(() => copy.size).toThrow(TypeError);
	});

	it("preserves RegExp matching state and boxed primitive values", () => {
		const pattern = /a/dgi;
		pattern.lastIndex = 2;
		const copy = cloneDeep(pattern);
		expect(copy).not.toBe(pattern);
		expect([copy.source, copy.flags, copy.lastIndex]).toEqual(["a", "dgi", 2]);
		for (const value of [false, -0, "ab", 1n, tag]) {
			const boxed = Object(value) as object;
			const result = cloneDeep(boxed);
			expect(result).not.toBe(boxed);
			expect(typeof result).toBe("object");
			expect(result.valueOf()).toBe(value);
		}
	});

	it("keeps foreign prototypes and retains tagged records and class instances", () => {
		const src = runInNewContext(`
			const storage = new Uint8Array([1, 2, 3, 4]).buffer;
			({
				storage,
				bytes: new Uint8Array(storage, 1, 2),
				view: new DataView(storage, 2, 2),
				list: [{ id: 1 }], when: new Date(5),
				tagged: { [Symbol.toStringTag]: "Receipt" }, point: new (class Point {})(),
				args: (function () { return arguments; })(1)
			})`) as StorageViews & {
			list: { id: number }[];
			when: Date;
			tagged: object;
			point: object;
			args: IArguments;
		};
		const copy = cloneDeep(src);
		for (const key of ["list", "when", "storage", "bytes", "view"] as const) {
			expect(copy[key]).not.toBe(src[key]);
			expect(Object.getPrototypeOf(copy[key])).toBe(
				Object.getPrototypeOf(src[key]),
			);
		}
		expect(Object.getPrototypeOf(copy)).toBe(Object.getPrototypeOf(src));
		expect(copy.list[0].id).toBe(1);
		expect(copy.list[0]).not.toBe(src.list[0]);
		expect(copy.when.getTime()).toBe(5);
		expectIndependentStorage(copy, src.bytes);
		for (const key of ["tagged", "point", "args"] as const) {
			expect(copy[key]).toBe(src[key]);
		}
	});

	it("copies foreign views onto one independent shared buffer", () => {
		const src = runInNewContext(`
			const buffer = new SharedArrayBuffer(8);
			const words = new Uint16Array(buffer, 2, 2);
			words[1] = 0x1111;
			({ words, view: new DataView(buffer, 4, 2), buffer })`) as {
			words: Uint16Array;
			view: DataView;
			buffer: SharedArrayBuffer;
		};
		const copy = cloneDeep(src);
		for (const key of ["words", "view", "buffer"] as const) {
			expect(copy[key]).not.toBe(src[key]);
			expect(Object.getPrototypeOf(copy[key])).toBe(
				Object.getPrototypeOf(src[key]),
			);
		}
		expect(copy.buffer.byteLength).toBe(8);
		expect(copy.words.buffer).toBe(copy.buffer);
		expect(copy.view.buffer).toBe(copy.buffer);
		expect([copy.words.byteOffset, copy.words.length]).toEqual([2, 2]);
		expect([copy.view.byteOffset, copy.view.byteLength]).toEqual([4, 2]);
		expect(copy.view.getUint16(0)).toBe(0x1111);
		copy.view.setUint16(0, 0x2222);
		expect(copy.words[1]).toBe(0x2222);
		expect(src.words[1]).toBe(0x1111);
	});

	it("shares one independent buffer across overlapping views and a back-reference", () => {
		for (const buffer of [new ArrayBuffer(4), new SharedArrayBuffer(4)]) {
			new Uint8Array(buffer).set([1, 2, 3, 4]);
			const bytes = new Uint8Array(buffer, 1, 2);
			const view = new DataView(buffer, 2, 2);
			const storage = Object.assign(buffer, { bytes });
			const copy = cloneDeep({ bytes, view, storage });
			expect(copy.storage).not.toBe(buffer);
			expect(copy.storage.constructor).toBe(buffer.constructor);
			expect(copy.storage.bytes).toBe(copy.bytes);
			expectIndependentStorage(copy, bytes);
		}
	});

	it("preserves typed array kinds and element values", () => {
		for (const src of [
			new Int8Array([-1]),
			new Uint8ClampedArray([255]),
			new Int16Array([-2]),
			new Int32Array([-3]),
			new Uint32Array([4]),
			new Float16Array([0.5]),
			new Float32Array([1.5]),
			new Float64Array([2.5]),
			new BigInt64Array([-1n]),
			new BigUint64Array([2n]),
		]) {
			const copy = cloneDeep(src);
			expect(copy.buffer).not.toBe(src.buffer);
			expect(copy.constructor).toBe(src.constructor);
			expect(copy[0]).toBe(src[0]);
		}
	});

	it("fixes tracking and empty view lengths while preserving buffer growth", () => {
		for (const buffer of [
			new ArrayBuffer(4, { maxByteLength: 12 }),
			new SharedArrayBuffer(4, { maxByteLength: 12 }),
		]) {
			const words = new Uint16Array(buffer, 2);
			words[0] = 513;
			const copy = cloneDeep({
				buffer,
				words,
				view: new DataView(buffer, 1),
				fixed: new DataView(buffer, 1, 2),
				empty: new DataView(buffer, 4, 0),
			});
			expect(copy.buffer.constructor).toBe(buffer.constructor);
			expect(copy.buffer.maxByteLength).toBe(12);
			if (copy.buffer instanceof ArrayBuffer) copy.buffer.resize(12);
			else copy.buffer.grow(12);
			expect(buffer.byteLength).toBe(4);
			expect(copy.words).toBeInstanceOf(Uint16Array);
			expect(copy.words[0]).toBe(513);
			for (const view of [copy.words, copy.view, copy.fixed, copy.empty]) {
				expect(view.buffer).toBe(copy.buffer);
			}
			expect([copy.words.byteOffset, copy.words.length]).toEqual([2, 1]);
			expect([copy.view.byteOffset, copy.view.byteLength]).toEqual([1, 3]);
			expect([copy.fixed.byteOffset, copy.fixed.byteLength]).toEqual([1, 2]);
			expect([copy.empty.byteOffset, copy.empty.byteLength]).toEqual([4, 0]);
		}
	});
});
