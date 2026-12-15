import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import {
	cloneDeep,
	entries,
	FrozenSet,
	hash,
	isEqual,
	size,
	toHex,
	values,
} from "../../src/index.ts";

it("traverses, compares and copies a Map subclass from another realm", () => {
	const make = runInNewContext(
		'class Registry extends Map { get [Symbol.toStringTag]() { return "Registry"; } }; (entries) => new Registry(entries)',
	) as (entries: [number, number][]) => Map<number, number>;
	const first = make([[1, 2]]);
	expect(entries(first)).toEqual([[1, 2]]);
	expect(size(first)).toBe(1);
	expect(isEqual(first, make([[1, 2]]))).toBe(true);
	expect(isEqual(first, make([[1, 3]]))).toBe(false);
	expect(hash(first)).toBe(hash(make([[1, 2]])));
	const copy = cloneDeep(first);
	expect(copy).not.toBe(first);
	expect(copy.get(1)).toBe(2);
});

it("preserves FrozenSet membership when cloning", () => {
	const frozen = new FrozenSet(["a"]);
	const cloned = cloneDeep(frozen);
	expect(cloned).not.toBe(frozen);
	expect(cloned).toBeInstanceOf(FrozenSet);
	expect(isEqual(cloned, frozen)).toBe(true);
	expect(isEqual(cloned, new FrozenSet())).toBe(false);
});

it("copies growable and resizable buffers with their bytes and limits", () => {
	const shared = new SharedArrayBuffer(1, { maxByteLength: 8 });
	new Uint8Array(shared)[0] = 5;
	const copy = cloneDeep(shared);
	expect(copy).not.toBe(shared);
	expect(copy.byteLength).toBe(1);
	expect(copy.maxByteLength).toBe(8);
	expect(copy.growable).toBe(true);
	expect(new Uint8Array(copy)[0]).toBe(5);
	const buffer = new ArrayBuffer(2, { maxByteLength: 8 });
	new Uint8Array(buffer).set([5, 6]);
	const resized = cloneDeep(buffer);
	expect(resized.byteLength).toBe(2);
	expect(resized.maxByteLength).toBe(8);
	resized.resize(3);
	expect([...new Uint8Array(resized)]).toEqual([5, 6, 0]);
});

it("keeps overlapping views on the same copied buffer", () => {
	const buffer = new Uint8Array([0, 5, 6]).buffer;
	const copy = cloneDeep({
		typed: new Uint8Array(buffer, 1, 1),
		data: new DataView(buffer, 1, 1),
	});
	expect([...copy.typed]).toEqual([5]);
	expect(copy.data.getUint8(0)).toBe(5);
	expect(copy.data.byteLength).toBe(1);
	expect(copy.typed.buffer).toBe(copy.data.buffer);
	expect(copy.typed.buffer).not.toBe(buffer);
});

it("reads foreign buffer bytes and compares floating-point views by content", () => {
	const buffer = runInNewContext("Uint8Array.of(9).buffer") as ArrayBuffer;
	expect(toHex(buffer)).toBe("09");
	const view = new Float32Array([5]);
	const same = new Float32Array([5]);
	expect(isEqual(view, new Float32Array())).toBe(false);
	expect(isEqual(view, same)).toBe(true);
	expect(hash(view)).toBe(hash(same));
	expect(values(view)).toEqual([5]);
});

it("traverses tagged records and module namespaces", () => {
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
