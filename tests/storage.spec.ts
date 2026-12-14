import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { cloneDeep, hash, isEqual, isEqualWith } from "../src/index.ts";

it.each([
	["ArrayBuffer", (buffer: ArrayBuffer) => buffer],
	["DataView", (buffer: ArrayBuffer) => new DataView(buffer)],
	["Uint8Array", (buffer: ArrayBuffer) => new Uint8Array(buffer)],
	["Float16Array", (buffer: ArrayBuffer) => new Float16Array(buffer)],
	["Float32Array", (buffer: ArrayBuffer) => new Float32Array(buffer)],
	["Float64Array", (buffer: ArrayBuffer) => new Float64Array(buffer)],
] as const)(
	"rejects a detached %s only when reading its content",
	(_name, make) => {
		const backing = new ArrayBuffer(8);
		const detached = make(backing);
		const empty = make(new ArrayBuffer(0));
		const nonempty = make(backing.transfer());

		expect(() => cloneDeep(detached)).toThrow(TypeError);
		expect(() => isEqual(detached, empty)).toThrow(TypeError);
		expect(() => isEqual(nonempty, detached)).toThrow(TypeError);
		expect(() => isEqualWith(detached, empty, () => undefined)).toThrow(
			TypeError,
		);
		expect(isEqual(detached, detached)).toBe(true);
		expect(isEqual(detached, {})).toBe(false);
		expect(isEqualWith(detached, empty, () => true)).toBe(true);
		expect(isEqualWith(detached, detached, () => false)).toBe(false);
		expect(isEqual(cloneDeep(empty), empty)).toBe(true);
		expect(hash(detached)).toBe(hash(empty));
	},
);

it("validates a detached backing before visiting its metadata", () => {
	const backing = new ArrayBuffer(8);
	const view = new Float32Array(backing);
	const getter = new Error("backing metadata");
	Object.defineProperty(backing, "metadata", {
		enumerable: true,
		get() {
			throw getter;
		},
	});

	expect(() => cloneDeep(view)).toThrow(getter);
	backing.transfer();
	expect(() => cloneDeep(backing)).toThrow(TypeError);
	expect(() => cloneDeep(view)).toThrow(TypeError);
});

it("rejects inaccessible DataView geometry before backing metadata can repair it", () => {
	const backing = new ArrayBuffer(8, { maxByteLength: 16 });
	const data = new DataView(backing, 4, 2);
	const bytes = new Float32Array(backing, 4, 1);
	backing.resize(2);
	const empty = new DataView(new ArrayBuffer(0));
	let reads = 0;
	Object.defineProperty(backing, "metadata", {
		enumerable: true,
		get() {
			reads++;
			backing.resize(8);
			throw new Error("early metadata");
		},
	});

	expect(() => cloneDeep(data)).toThrow(TypeError);
	expect(() => isEqual(data, empty)).toThrow(TypeError);
	expect(isEqual(data, data)).toBe(true);
	expect(hash(data)).toBe(hash(empty));
	expect(reads).toBe(0);
	expect(isEqual(bytes, new Float32Array(0))).toBe(true);
	const attached = new ArrayBuffer(8, { maxByteLength: 16 });
	const narrowed = new Uint16Array(attached, 6, 1);
	attached.resize(4);
	const copy = cloneDeep(narrowed);
	expect([copy.byteOffset, copy.length]).toEqual([0, 0]);
});

it.each([
	["DataView", (buffer: ArrayBuffer) => new DataView(buffer, 2)],
	["Uint16Array", (buffer: ArrayBuffer) => new Uint16Array(buffer, 2)],
] as const)(
	"freezes %s bounds across a cyclic backing metadata getter",
	(_name, make) => {
		for (const newLength of [0, 12]) {
			const backing = new ArrayBuffer(8, { maxByteLength: 16 });
			new Uint8Array(backing).set([1, 2, 3, 4, 5, 6, 7, 8]);
			const view = make(backing);
			Object.defineProperty(backing, "owner", {
				enumerable: true,
				get() {
					backing.resize(newLength);
					return view;
				},
			});

			const copy = cloneDeep(view);
			expect([copy.byteOffset, copy.byteLength]).toEqual([2, 6]);
			expect(copy.buffer.byteLength).toBe(8);
			expect(Reflect.get(copy.buffer, "owner")).toBe(copy);
			expect([...new Uint8Array(copy.buffer, 2, 6)]).toEqual([
				3, 4, 5, 6, 7, 8,
			]);
			copy.buffer.resize(16);
			expect(copy.byteLength).toBe(6);
		}
	},
);

it("uses native storage geometry across realms and ignores hidden overrides", () => {
	const { backing, data, floats } = runInNewContext(`
		const backing = new ArrayBuffer(12, { maxByteLength: 24 });
		const floats = new Float32Array(backing, 4, 2);
		floats.set([NaN, -0]);
		({ backing, data: new DataView(backing, 4, 8), floats })
	`) as {
		backing: ArrayBuffer;
		data: DataView<ArrayBuffer>;
		floats: Float32Array<ArrayBuffer>;
	};
	const hidden = {
		get() {
			throw new Error("read hidden override");
		},
	};
	Object.defineProperties(backing, { byteLength: hidden, resizable: hidden });
	Object.defineProperties(data, {
		buffer: hidden,
		byteOffset: hidden,
		byteLength: hidden,
	});
	Object.defineProperties(floats, {
		buffer: hidden,
		byteOffset: hidden,
		byteLength: hidden,
		length: hidden,
	});

	const copy = cloneDeep({ data, floats, backing });
	expect(copy.data.buffer).toBe(copy.backing);
	expect(copy.floats.buffer).toBe(copy.backing);
	expect(copy.backing.byteLength).toBe(12);
	expect([copy.data.byteOffset, copy.data.byteLength]).toEqual([4, 8]);
	expect(isEqual(floats, Float32Array.of(NaN, 0))).toBe(true);
	expect(isEqual(copy.data, data)).toBe(true);
	backing.transfer();
	expect(() => cloneDeep(data)).toThrow(TypeError);
	expect(() => isEqual(floats, copy.floats)).toThrow(TypeError);
});

it("keeps backing aliases and byte bounds when a getter changes typed array accessors", () => {
	const prototype = Object.getPrototypeOf(Uint8Array.prototype) as object;
	const descriptors = Object.getOwnPropertyDescriptors(prototype);
	const backing = new Uint8Array(8).fill(7).buffer;
	const view = new DataView(backing, 4, 2);
	const source = {
		get prepare() {
			for (const key of ["buffer", "byteOffset", "byteLength", "length"]) {
				Object.defineProperty(prototype, key, {
					configurable: true,
					get: () => (key === "buffer" ? new ArrayBuffer(8) : 0),
				});
			}
			return isEqual(Uint8Array.of(1), Uint8Array.of(2));
		},
		backing,
		view,
	};
	let copy: typeof source;
	try {
		copy = cloneDeep(source);
	} finally {
		Object.defineProperties(prototype, descriptors);
	}
	expect(copy.prepare).toBe(false);
	expect(copy.view.buffer).toBe(copy.backing);
	expect([copy.view.byteOffset, copy.view.byteLength]).toEqual([4, 2]);
	expect(copy.view.getUint8(0)).toBe(7);
});

it("defers nested storage reads and recovers after traversal failures", () => {
	const backing = new ArrayBuffer(4);
	const bad = new Uint8Array(backing);
	backing.transfer();
	const left = new Map([["bytes", { first: 1, bad }]]);
	const right = new Map([["bytes", { first: 1, bad: new Uint8Array(0) }]]);

	expect(
		isEqual(left, new Map([["bytes", { first: 2, bad: new Uint8Array(0) }]])),
	).toBe(false);
	expect(
		isEqualWith(left, right, (_a, _b, key) =>
			key === "bad" ? true : undefined,
		),
	).toBe(true);
	expect(() => isEqualWith(left, right, () => undefined)).toThrow(TypeError);
	expect(() => cloneDeep(left)).toThrow(TypeError);

	let nested = {};
	for (let depth = 1; depth < 1000; depth++) nested = { nested };
	expect(isEqual(nested, cloneDeep(nested))).toBe(true);
});
