import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import {
	cloneDeep,
	entries,
	FrozenSet,
	hash,
	includes,
	isEmpty,
	isEqual,
	size,
	stableStringify,
	toHex,
	values,
} from "../../src/index.ts";

it.each(["has", "getPrototypeOf"] as const)(
	"traverses a record proxy with a throwing %s trap",
	(trap) => {
		const proxy = new Proxy(
			{ x: 1 },
			{
				[trap]() {
					throw new Error(`unexpected ${trap} trap`);
				},
			},
		);
		expect(entries(proxy)).toEqual([["x", 1]]);
	},
);

it("treats a null-prototype Set as an empty record", () => {
	const set = Object.setPrototypeOf(new Set(["x"]), null);
	expect(includes(set, "x")).toBe(false);
	expect(entries(set)).toEqual([]);
	expect(isEmpty(set)).toBe(true);
	expect(size(set)).toBe(0);
});

it("traverses and clones a null-prototype Map as an empty record", () => {
	const map = Object.setPrototypeOf(new Map([["k", 1]]), null);
	expect(entries(map)).toEqual([]);
	const copy = cloneDeep(map);
	expect(Object.getPrototypeOf(copy)).toBeNull();
	expect(copy).not.toBe(map);
	expect(() => Map.prototype.get.call(copy, "k")).toThrow(TypeError);
});

it("clones a null-prototype ArrayBuffer as an empty record", () => {
	const buffer = Object.setPrototypeOf(new Uint8Array([5]).buffer, null);
	const copy = cloneDeep(buffer);
	expect(Object.getPrototypeOf(copy)).toBeNull();
	expect(copy).not.toBe(buffer);
	expect([...new Uint8Array(copy)]).toEqual([]);
	expect(() => ArrayBuffer.prototype.slice.call(copy, 0)).toThrow(TypeError);
});

it.each([
	["cloneDeep", cloneDeep],
	["hash", hash],
] as const)(
	"%s walks a record proxy with a throwing has trap",
	(_name, walk) => {
		const record = { x: 1 };
		const proxy = new Proxy(record, {
			has() {
				throw new Error("unexpected has trap");
			},
		});
		expect(walk(proxy)).toEqual(walk(record));
	},
);

it("recognizes native maps and sets by their slots across realms and tags", () => {
	const map = runInNewContext('new Map([["key", 1]])') as Map<string, number>;
	Object.defineProperty(map, Symbol.toStringTag, { value: "different" });
	expect(entries(map)).toEqual([["key", 1]]);
	expect(entries({ [Symbol.toStringTag]: "Map", key: 1 })).toEqual([
		["key", 1],
	]);
	const frozen = new FrozenSet(["a"]);
	expect(entries(frozen)).toEqual([["a", "a"]]);
	const cloned = cloneDeep(frozen);
	expect(cloned).not.toBe(frozen);
	expect(cloned).toBeInstanceOf(FrozenSet);
	expect(isEqual(cloned, new FrozenSet(["a"]))).toBe(true);
});

it("classifies a native Map without reading its throwing tag", () => {
	const map = Object.defineProperty(new Map([["k", 1]]), Symbol.toStringTag, {
		get(): never {
			throw new Error("tag read");
		},
	});
	expect(entries(map)).toEqual([["k", 1]]);
	expect(cloneDeep(map).get("k")).toBe(1);
});

it("clones a tagged growable SharedArrayBuffer with its native geometry", () => {
	const shared = new SharedArrayBuffer(1, { maxByteLength: 8 });
	new Uint8Array(shared)[0] = 5;
	Object.defineProperties(shared, {
		[Symbol.toStringTag]: { value: "custom" },
		growable: { value: false },
		maxByteLength: { value: 1 },
	});
	const copy = cloneDeep(shared);
	expect(copy).not.toBe(shared);
	expect(copy.byteLength).toBe(1);
	expect(copy.maxByteLength).toBe(8);
	expect(copy.growable).toBe(true);
	expect(new Uint8Array(copy)[0]).toBe(5);
});

it("clones resizable ArrayBuffer geometry from native slots", () => {
	const buffer = new ArrayBuffer(2, { maxByteLength: 8 });
	new Uint8Array(buffer).set([5, 6]);
	Object.defineProperties(buffer, {
		resizable: { value: false },
		maxByteLength: { value: 2 },
	});
	const copy = cloneDeep(buffer);
	expect(copy.byteLength).toBe(2);
	copy.resize(8);
	expect([...new Uint8Array(copy)]).toEqual([5, 6, 0, 0, 0, 0, 0, 0]);
});

it("clones typed array and DataView geometry from native slots", () => {
	const buffer = new Uint8Array([0, 5, 6]).buffer;
	const typed = Object.defineProperties(new Uint8Array(buffer, 1, 1), {
		buffer: { value: { length: 1, 0: 8 } },
		byteOffset: { value: 0 },
	});
	const data = Object.defineProperties(new DataView(buffer, 1, 1), {
		byteOffset: { value: 0 },
		byteLength: { value: 2 },
	});
	const copy = cloneDeep({ typed, data });
	expect([...copy.typed]).toEqual([5]);
	expect(copy.data.getUint8(0)).toBe(5);
	expect(copy.data.byteLength).toBe(1);
	expect(copy.typed.buffer).toBe(copy.data.buffer);
});

it("uses native set size for equality and hashing", () => {
	const full = Object.defineProperty(new FrozenSet([1]), "size", { value: 0 });
	const empty = new FrozenSet();
	const same = new FrozenSet([1]);
	expect(isEqual(empty, full)).toBe(false);
	expect(isEqual(full, empty)).toBe(false);
	expect(isEqual(full, same)).toBe(true);
	expect(hash(full)).toBe(hash(same));
});

it("uses native Map size for equality and hashing despite a custom tag", () => {
	const full = Object.defineProperties(new Map([["x", 1]]), {
		[Symbol.toStringTag]: { value: "custom" },
		size: { value: 0 },
	});
	const empty = new Map<string, number>();
	const same = new Map([["x", 1]]);
	expect.soft(size(full)).toBe(1);
	expect.soft(isEqual(empty, full)).toBe(false);
	expect.soft(isEqual(full, empty)).toBe(false);
	expect.soft(isEqual(full, same)).toBe(true);
	expect.soft(isEqual(same, full)).toBe(true);
	expect(hash(full)).toBe(hash(same));
});

it("uses native float view length for equality, hashing and traversal", () => {
	const view = Object.defineProperty(new Float32Array([5]), "length", {
		value: 0,
	});
	const same = new Float32Array([5]);
	const empty = new Float32Array();
	expect(isEqual(view, empty)).toBe(false);
	expect(isEqual(empty, view)).toBe(false);
	expect(isEqual(view, same)).toBe(true);
	expect(isEqual(same, view)).toBe(true);
	expect(hash(view)).toBe(hash(same));
	expect(values(view)).toEqual([5]);
});

it("hashing skips failing native slot probes for ordinary records and Dates", () => {
	const script = `
		import assert from "node:assert/strict";
		const record = { x: 1 };
		const date = new Date(1);
		let probes = 0;
		for (const [prototype, key] of [[Map.prototype, "size"], [Set.prototype, "size"], [ArrayBuffer.prototype, "byteLength"], [SharedArrayBuffer.prototype, "byteLength"]]) {
			const { get } = Object.getOwnPropertyDescriptor(prototype, key);
			Object.defineProperty(prototype, key, {
				get() {
					if (this === record || this === date) probes++;
					return Reflect.apply(get, this, []);
				},
			});
		}
		const { hash } = await import(process.argv[1]);
		assert.equal(hash(record), hash({ x: 1 }));
		assert.equal(hash(date), hash(new Date(1)));
		assert.equal(probes, 0);
	`;
	execFileSync(
		process.execPath,
		[
			"--input-type=module",
			"-e",
			script,
			new URL("../../src/index.ts", import.meta.url).href,
		],
		{ stdio: "pipe" },
	);
});

it("uses native Map, Set and Date contents when a different native tag shadows the original", () => {
	const map = Object.defineProperty(new Map([["k", 1]]), Symbol.toStringTag, {
		value: "Set",
	});
	const set = Object.defineProperty(new Set(["x"]), Symbol.toStringTag, {
		value: "Date",
	});
	const date = Object.defineProperty(new Date(42), Symbol.toStringTag, {
		value: "Map",
	});
	expect(entries(map)).toEqual([["k", 1]]);
	expect(entries(set)).toEqual([["x", "x"]]);
	expect(cloneDeep(map).get("k")).toBe(1);
	expect(cloneDeep(set).has("x")).toBe(true);
	expect(cloneDeep(date).getTime()).toBe(42);
	for (const [value, expected] of [
		[map, new Map([["k", 1]])],
		[set, new Set(["x"])],
		[date, new Date(42)],
	] as const) {
		expect(isEqual(value, expected)).toBe(true);
		expect(hash(value)).toBe(hash(expected));
	}
});

it("rejects a Map tag supplied only by a proxy get trap", () => {
	const proxy = new Proxy(
		{ key: 1 },
		{
			get(target, key, receiver) {
				return key === Symbol.toStringTag
					? "Map"
					: Reflect.get(target, key, receiver);
			},
		},
	);
	expect(entries(proxy)).toEqual([["key", 1]]);
	expect(size(proxy)).toBe(1);
});

it("copies a tagless buffer met before its view as a record and keeps the view bytes", () => {
	const buffer = Object.setPrototypeOf(
		new SharedArrayBuffer(1),
		null,
	) as SharedArrayBuffer;
	const view = new Uint8Array(buffer);
	view[0] = 9;
	Object.assign(buffer, { self: buffer });
	const copy = cloneDeep({
		map: new Map([["key", buffer]]),
		set: new Set([1, buffer, 2]),
		view,
	});
	const record = copy.map.get("key") as object;
	// earlier references share one record copy, as for any untagged object
	expect(Array.from(copy.set)[1]).toBe(record);
	expect(Reflect.get(record, "self")).toBe(record);
	// the view copies its bytes into a real shared buffer
	expect(copy.view[0]).toBe(9);
	expect(copy.view.buffer).not.toBe(record);
	expect(() =>
		SharedArrayBuffer.prototype.slice.call(copy.view.buffer, 0),
	).not.toThrow();
});

it("stops walking a proxy chain that returns a fresh prototype on every lookup", () => {
	const make = (): object =>
		new Proxy({ x: 1 }, { has: () => true, getPrototypeOf: () => make() });
	expect(entries(make())).toEqual([["x", 1]]);
});

it("propagates an error thrown while reading an untagged object's tag", () => {
	const record = new Proxy(
		{ x: 1 },
		{
			get(target, key, receiver) {
				if (key === Symbol.toStringTag) throw new Error("tag");
				return Reflect.get(target, key, receiver);
			},
		},
	);
	expect(() => stableStringify(record)).toThrow("tag");
});

it("reads the bytes of an untagged buffer passed straight to toHex", () => {
	expect(toHex(Object.setPrototypeOf(Uint8Array.of(9).buffer, null))).toBe(
		"09",
	);
});

it("defines cloned array elements past a proxy prototype without its traps", () => {
	const source = Object.setPrototypeOf(
		[1],
		new Proxy([], { has: () => false, set: () => true }),
	) as number[];
	const copy = cloneDeep(source);
	expect(Object.getOwnPropertyDescriptor(copy, 0)).toEqual({
		value: 1,
		writable: true,
		enumerable: true,
		configurable: true,
	});
});

it("recognizes a Map subclass whose class defines its own tag", () => {
	class Registry extends Map<string, number> {
		override get [Symbol.toStringTag](): string {
			return "Registry";
		}
	}
	const registry = new Registry([["k", 1]]);
	expect(entries(registry)).toEqual([["k", 1]]);
	expect(size(registry)).toBe(1);
	expect(isEqual(registry, new Registry([["k", 2]]))).toBe(false);
	expect(cloneDeep(registry).get("k")).toBe(1);
});

it("reads a Map moved onto an unrelated tagged class as that class, as in 2.0", () => {
	class Tagged {
		get [Symbol.toStringTag](): string {
			return "Tagged";
		}
	}
	const moved = Object.setPrototypeOf(new Map([["k", 1]]), Tagged.prototype);
	expect(size(moved)).toBe(0);
	expect(cloneDeep(moved)).toBe(moved);
});

it("reads bytes from a foreign buffer subclass with its own tag", () => {
	const buffer = runInNewContext(
		'new (class extends ArrayBuffer { get [Symbol.toStringTag]() { return "Custom"; } })(1)',
	) as ArrayBuffer;
	expect(toHex(buffer)).toBe("00");
	const shared = runInNewContext(
		'const b = new (class extends SharedArrayBuffer { get [Symbol.toStringTag]() { return "Custom"; } })(1); new Uint8Array(b)[0] = 7; b',
	) as SharedArrayBuffer;
	const copy = cloneDeep(new Uint8Array(shared));
	expect(copy[0]).toBe(7);
	expect(copy.buffer).not.toBe(shared);
});

it("recognizes a foreign Map subclass whose class defines its own tag", () => {
	const make = runInNewContext(
		'class R extends Map { get [Symbol.toStringTag]() { return "R"; } }; (entries) => new R(entries)',
	) as (entries: [number, number][]) => Map<number, number>;
	const first = make([[1, 2]]);
	expect(isEqual(first, make([[1, 2]]))).toBe(true);
	expect(isEqual(first, make([[1, 3]]))).toBe(false);
	expect(hash(first)).toBe(hash(make([[1, 2]])));
	const copy = cloneDeep(first);
	expect(copy).not.toBe(first);
	expect(Map.prototype.get.call(copy, 1)).toBe(2);
});

it("finds a native slot behind a long same-realm prototype chain", () => {
	let proto: object = Map.prototype;
	for (let i = 0; i < 1000; i++) proto = Object.create(proto) as object;
	const map = Object.setPrototypeOf(new Map([[1, 2]]), proto) as Map<
		number,
		number
	>;
	const copy = cloneDeep(map);
	expect(copy).not.toBe(map);
	expect(Map.prototype.get.call(copy, 1)).toBe(2);
});

it("treats records and module namespaces with their own tag as records", () => {
	const record = { a: 1, [Symbol.toStringTag]: "Record" };
	expect(entries(record)).toEqual([["a", 1]]);
	expect(cloneDeep(record)).toBe(record);
	const namespace = Object.freeze(
		Object.create(null, {
			x: { value: 1, enumerable: true },
			[Symbol.toStringTag]: { value: "Module" },
		}),
	) as object;
	expect(entries(namespace)).toEqual([["x", 1]]);
	expect(size(namespace)).toBe(1);
});
