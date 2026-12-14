import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { cloneDeep, entries, hash, stableStringify } from "../src/index.ts";
import { nativeTag } from "../src/internal/intrinsics.ts";

it("skips Map slot probes for tagged records in either realm", () => {
	const script = `
		import assert from "node:assert/strict";
		import { runInNewContext } from "node:vm";
		const local = { a: 1, [Symbol.toStringTag]: "Rec" };
		const foreign = runInNewContext('({ a: 1, [Symbol.toStringTag]: "Rec" })');
		const { get } = Object.getOwnPropertyDescriptor(Map.prototype, "size");
		const probes = [];
		Object.defineProperty(Map.prototype, "size", {
			get() {
				if (this === local || this === foreign) probes.push(this === local ? "local" : "foreign");
				return Reflect.apply(get, this, []);
			},
		});
		const { cloneDeep, hash, stableStringify } = await import(process.argv[1]);
		for (const record of [local, foreign]) {
			assert.equal(cloneDeep(record), record);
			assert.equal(typeof hash(record), "number");
			assert.equal(stableStringify(record), '{"a":1}');
		}
		assert.deepEqual(probes, []);
	`;
	execFileSync(
		process.execPath,
		[
			"--input-type=module",
			"-e",
			script,
			new URL("../src/index.ts", import.meta.url).href,
		],
		{ stdio: "pipe" },
	);
});

it.each(["local", "foreign"])(
	"uses the record path for a stripped %s Map until a matching hint verifies its slot",
	(realm) => {
		const [MapCtor, prototype] =
			realm === "local"
				? ([Map, Object.prototype] as const)
				: (runInNewContext("[Map, Object.prototype]") as [
						MapConstructor,
						object,
					]);
		const map = new MapCtor([["slot", 2]]);
		Object.setPrototypeOf(map, prototype);
		const record = Object.assign(map, { a: 1, [Symbol.toStringTag]: "Rec" });

		expect(nativeTag(record)).toBeNull();
		expect(entries(record)).toEqual([["a", 1]]);
		expect(cloneDeep(record)).toBe(record);

		Object.defineProperty(record, Symbol.toStringTag, { value: "Map" });
		expect(nativeTag(record)).toBe("[object Map]");
		expect(Map.prototype.get.call(cloneDeep(record), "slot")).toBe(2);
	},
);

it("uses native slots for an intact foreign Map with its own Rec tag", () => {
	const map = runInNewContext(
		'Object.defineProperty(new Map([["slot", 2]]), Symbol.toStringTag, { value: "Rec" })',
	) as Map<string, number>;
	const copy = cloneDeep(map);

	expect(entries(map)).toEqual([["slot", 2]]);
	expect(copy).not.toBe(map);
	expect(Map.prototype.get.call(copy, "slot")).toBe(2);
	expect(hash(map)).toBe(hash(new Map([["slot", 2]])));
});

it("uses the record path for a stripped Map with a custom null-root prototype", () => {
	const map = new Map([["slot", 2]]);
	Object.setPrototypeOf(map, Object.create(null));
	const record = Object.assign(map, { a: 1, [Symbol.toStringTag]: "Rec" });

	expect(entries(record)).toEqual([["a", 1]]);

	Object.defineProperty(record, Symbol.toStringTag, { value: "Map" });
	expect(entries(record)).toEqual([["slot", 2]]);
});

it.each(["own", "direct", "ancestor"])(
	"enumerates a record with its tag on the %s object after one parent lookup",
	(placement) => {
		const record = { a: 1 };
		const root = Object.create(null) as object;
		const target =
			placement === "ancestor" ? (Object.create(root) as object) : root;
		Object.defineProperty(
			placement === "own" ? record : root,
			Symbol.toStringTag,
			{
				value: "Rec",
			},
		);
		let parentReads = 0;
		let constructorReads = 0;
		Object.setPrototypeOf(
			record,
			new Proxy(target, {
				getPrototypeOf(target) {
					parentReads++;
					return Reflect.getPrototypeOf(target);
				},
				getOwnPropertyDescriptor(target, key) {
					if (key === "constructor") {
						constructorReads++;
						record.a = 2;
					}
					return Reflect.getOwnPropertyDescriptor(target, key);
				},
			}),
		);

		expect({ pairs: entries(record), parentReads, constructorReads }).toEqual({
			pairs: [["a", 1]],
			parentReads: 1,
			constructorReads: 0,
		});
	},
);

it("rejects foreign record tags that spoof native slots", () => {
	const record = runInNewContext(
		'({ a: 1, [Symbol.toStringTag]: "Map" })',
	) as object;
	const number = runInNewContext(
		'({ a: 1, [Symbol.toStringTag]: "Number" })',
	) as object;

	expect(nativeTag(record)).toBeNull();
	expect(entries(record)).toEqual([["a", 1]]);
	expect(stableStringify(number)).toBe('{"a":1}');
});

it("classifies tagged foreign records and wrappers without calling tag getters", () => {
	const [record, number] = runInNewContext(`
		const tag = { get() { throw new Error("tag getter"); } };
		[{ a: 1 }, new Number(5)].map(value =>
			Object.defineProperty(value, Symbol.toStringTag, tag)
		);
	`) as [object, object];

	expect(nativeTag(record)).toBeNull();
	expect(stableStringify(record)).toBe('{"a":1}');
	expect(nativeTag(number)).toBe("[object Number]");
	expect(stableStringify(number)).toBe("5");
});

it("walks a local native chain once without inspecting arbitrary constructors", () => {
	let parentReads = 0;
	let constructorReads = 0;
	const proto = new Proxy(Object.create(Map.prototype) as object, {
		getPrototypeOf(target) {
			parentReads++;
			return Reflect.getPrototypeOf(target);
		},
		getOwnPropertyDescriptor(target, key) {
			if (key === "constructor") constructorReads++;
			return Reflect.getOwnPropertyDescriptor(target, key);
		},
	});
	const map = Object.defineProperty(new Map(), Symbol.toStringTag, {
		value: "Rec",
	});
	Object.setPrototypeOf(map, proto);

	expect(nativeTag(map)).toBe("[object Map]");
	expect(parentReads).toBe(1);
	expect(constructorReads).toBe(0);
});

it("preserves fallback for an opaque proxy and a long foreign subclass chain", () => {
	const opaque = new Proxy(
		{ a: 1, [Symbol.toStringTag]: "Rec" },
		{
			getPrototypeOf(): never {
				throw new Error("opaque prototype");
			},
		},
	);
	const map = runInNewContext(`
		const map = new (class extends Map {})([["slot", 2]]);
		let proto = Object.getPrototypeOf(map);
		for (let i = 0; i < 1000; i++) proto = Object.create(proto);
		Object.defineProperty(Object.setPrototypeOf(map, proto), Symbol.toStringTag, { value: "Rec" });
	`) as Map<string, number>;

	expect(nativeTag(opaque)).toBeNull();
	expect(entries(opaque)).toEqual([["a", 1]]);
	expect(nativeTag(map)).toBe("[object Map]");
	expect(Map.prototype.get.call(cloneDeep(map), "slot")).toBe(2);
});
