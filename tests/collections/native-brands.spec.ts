import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import {
	cloneDeep,
	entries,
	FrozenSet,
	hash,
	isEqual,
	values,
} from "../../src/index.ts";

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

it("uses native float view length for equality, hashing and traversal", () => {
	const view = Object.defineProperty(new Float32Array([5]), "length", {
		value: 0,
	});
	const same = new Float32Array([5]);
	expect(isEqual(view, new Float32Array())).toBe(false);
	expect(isEqual(view, same)).toBe(true);
	expect(hash(view)).toBe(hash(same));
	expect(values(view)).toEqual([5]);
});

it("skips failing native slot probes for ordinary records and Dates", () => {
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
		const { entries, hash } = await import(process.argv[1]);
		assert.deepEqual(entries(record), [["x", 1]]);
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
