import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { defaultsDeep, merge } from "../src/index.ts";

const publicEntry = new URL("../src/index.ts", import.meta.url).href;

const smallStackProbe = `
import assert from "node:assert/strict";

const api = await import(${JSON.stringify(publicEntry)});
const name = process.argv[1];
const combine = api[name];
const reenter = name === "merge" ? api.defaultsDeep : api.merge;
const limit = { name: "RangeError", message: "nesting deeper than 1000 levels" };

function keyAt(shape, level) {
	return shape === "record" || (shape === "mixed" && level % 2 === 0)
		? "child"
		: 0;
}

function nest(shape, depth, leaf) {
	let value = leaf;
	for (let level = depth - 1; level >= 0; level--)
		value = keyAt(shape, level) === 0 ? [value] : { child: value };
	return value;
}

function reach(shape, depth, value) {
	for (let level = 0; level < depth; level++) {
		const key = keyAt(shape, level);
		assert.equal(Array.isArray(value), key === 0);
		value = value[key];
	}
	return value;
}

function exceedsLimit(run) {
	assert.throws(run, (error) => {
		assert.ok(error instanceof RangeError);
		assert.equal(error.message, limit.message);
		assert.equal("cause" in error, false);
		return true;
	});
}

for (const shape of ["array", "record", "mixed"]) {
	for (const existing of [false, true]) {
		for (const depth of [800, 1000, 1001]) {
			const source = nest(shape, depth, 7);
			const target = existing
				? nest(shape, depth, undefined)
				: keyAt(shape, 0) === 0 ? [] : {};
			if (depth === 1001) {
				exceedsLimit(() => combine(target, source));
				continue;
			}
			const bottom = existing ? reach(shape, depth - 1, target) : undefined;
			assert.equal(combine(target, source), target);
			assert.equal(reach(shape, depth, target), 7);
			const filled = reach(shape, depth - 1, target);
			assert.notEqual(filled, reach(shape, depth - 1, source));
			if (existing) assert.equal(filled, bottom);
		}
	}
}

const back = {};
const cyclic = nest("mixed", 999, back);
back.root = cyclic;
back.self = back;
for (const target of [{}, nest("mixed", 999, {})]) {
	combine(target, cyclic);
	const copied = reach("mixed", 999, target);
	assert.notEqual(copied, back);
	assert.equal(copied.self, copied);
	assert.equal(copied.root, target);
}

if (name === "defaultsDeep") {
	const repeated = {};
	repeated.child = repeated;
	repeated.back = repeated;
	exceedsLimit(() => combine(nest("record", 1000, {}), repeated));
	const bottom = {};
	const target = nest("record", 999, bottom);
	assert.equal(combine(target, repeated), target);
	assert.equal(reach("record", 999, target), bottom);
	assert.equal(bottom.child, bottom);
	assert.equal(bottom.back, bottom);
	assert.equal(target.back, target);
}

function checkReentry() {
	exceedsLimit(() => reenter({}, nest("record", 101, 7)));
	const result = reenter({}, nest("record", 100, 7));
	assert.equal(reach("record", 100, result), 7);
}

const outer = nest("record", 899, {
	get child() {
		checkReentry();
		const marker = new Error("reentrant write");
		const array = new Proxy([], { set() { throw marker; } });
		const existing = nest("record", 99, array);
		assert.throws(
			() => reenter(existing, nest("record", 99, [7])),
			(error) => error === marker,
		);
		checkReentry();
		const reject = {
			set child(value) {
				assert.equal(value.leaf, 7);
				throw marker;
			},
		};
		assert.throws(
			() => reenter(
				nest("record", 98, reject),
				nest("record", 98, { child: { leaf: 7 } }),
			),
			(error) => error === marker,
		);
		checkReentry();
		return 7;
	},
});
assert.equal(reach("record", 900, combine({}, outer)), 7);
`;

describe.each([
	{ name: "merge", combine: merge, defaults: false },
	{ name: "defaultsDeep", combine: defaultsDeep, defaults: true },
])("$name depth-first traversal", ({ name, combine, defaults }) => {
	it("reaches the depth limit on a small Node stack", () => {
		execFileSync(process.execPath, [
			"--stack-size=256",
			"--input-type=module",
			"--eval",
			smallStackProbe,
			name,
		]);
	});

	it("finishes each child before moving to the next key", () => {
		const events: string[] = [];
		class Rows extends Array<number> {}
		Object.defineProperty(Rows.prototype, "0", {
			set() {
				throw new Error("wrote through the source array prototype");
			},
		});
		const rows = new Rows(3);
		Object.defineProperty(rows, "0", {
			enumerable: true,
			get() {
				events.push("array index");
				return 17;
			},
		});
		const existing: { leaf?: number } = {};
		const target = {
			get existing() {
				events.push("target existing");
				return existing;
			},
			get copy(): Rows | undefined {
				events.push("target copy");
				return undefined;
			},
			set copy(value: Rows | undefined) {
				events.push("publish copy");
				expect(value).toBeInstanceOf(Rows);
				expect(value?.length).toBe(3);
				expect(value?.[0]).toBe(17);
				expect(Object.keys(value ?? {})).toEqual(["0"]);
			},
		};
		combine(target, {
			get existing() {
				events.push("source existing");
				return {
					get leaf() {
						events.push("leaf");
						return 23;
					},
				};
			},
			get copy() {
				events.push("source copy");
				expect(existing.leaf).toBe(23);
				return rows;
			},
			get later() {
				events.push("later");
				return true;
			},
		});
		expect(events).toEqual([
			"source existing",
			"target existing",
			"leaf",
			...(defaults
				? ["target copy", "source copy"]
				: ["source copy", "target copy"]),
			"array index",
			"publish copy",
			"later",
		]);
	});

	it("visits a shared existing pair once per source argument", () => {
		let reads = 0;
		let enumerations = 0;
		const child = new Proxy(
			{
				get leaf() {
					reads++;
					return undefined;
				},
			},
			{
				ownKeys(target) {
					enumerations++;
					return Reflect.ownKeys(target);
				},
			},
		);
		const source = { a: child, b: child };
		const existing = {};
		const target = { a: existing, b: existing };
		combine(target, source, source);
		expect(target.a).toBe(existing);
		expect(target.b).toBe(existing);
		expect(reads).toBe(2);
		expect(enumerations).toBe(2);
	});

	it("snapshots a shared source again for a different destination", () => {
		let enumerations = 0;
		const source = new Proxy(
			{
				get first() {
					Object.assign(this, { later: 2 });
					return 1;
				},
			},
			{
				ownKeys(target) {
					enumerations++;
					return Reflect.ownKeys(target);
				},
			},
		);
		const target = { a: {}, b: {} };
		combine(target, { a: source, b: source });
		expect(enumerations).toBe(2);
		expect(target).toEqual({ a: { first: 1 }, b: { first: 1, later: 2 } });
	});

	it("checks huge sparse sources without a second enumeration", () => {
		let enumerations = 0;
		const source = new Proxy(new Array<unknown>(2 ** 25), {
			ownKeys(target) {
				enumerations++;
				return Reflect.ownKeys(target);
			},
		});
		expect(() => combine([], source)).toThrow("sparse array too large");
		expect(enumerations).toBe(1);
	});

	it.each([
		{ kind: "existing", existing: true },
		{ kind: "fresh", existing: false },
	])(
		"uses one source length for an array with a $kind target",
		({ existing }) => {
			let reads = 0;
			let enumerations = 0;
			const source = new Proxy([], {
				get(array, key, receiver) {
					if (key === "length") return ++reads === 1 ? 0 : 2 ** 25;
					return Reflect.get(array, key, receiver);
				},
				ownKeys(array) {
					enumerations++;
					return Reflect.ownKeys(array);
				},
			});
			const array: unknown[] = [];
			const target: { items?: unknown[] } = existing ? { items: array } : {};
			combine(target, { items: source });
			expect(target.items?.length).toBe(0);
			expect(reads).toBe(1);
			expect(enumerations).toBe(1);
			if (existing) expect(target.items).toBe(array);
		},
	);

	it.each([
		{ length: -1, error: RangeError },
		{ length: 0.5, error: RangeError },
		{ length: Number.NaN, error: RangeError },
		{ length: Number.POSITIVE_INFINITY, error: RangeError },
		{ length: 2 ** 32, error: RangeError },
		{ length: "0", error: TypeError },
	])("rejects malformed source array length $length", ({ length, error }) => {
		const source = new Proxy([7], {
			get(array, key, receiver) {
				return key === "length" ? length : Reflect.get(array, key, receiver);
			},
		});
		const array: unknown[] = [];
		const target = {};
		expect(() => combine(array, source)).toThrow(error);
		expect(array).toEqual([]);
		expect(() => combine(target, { items: source })).toThrow(error);
		expect(target).toEqual({});
	});

	it("rejects an object source array length without coercing it", () => {
		let coercions = 0;
		const length = {
			valueOf() {
				coercions++;
				return 0;
			},
		};
		const source = new Proxy([], {
			get(array, key, receiver) {
				return key === "length" ? length : Reflect.get(array, key, receiver);
			},
		});
		expect(() => combine([], source)).toThrow(TypeError);
		expect(coercions).toBe(0);
	});

	it("extends an existing sparse target before writing indices", () => {
		const events: PropertyKey[] = [];
		const target = new Proxy<unknown[]>([], {
			set(array, key, value) {
				events.push(key);
				return Reflect.set(array, key, value);
			},
			defineProperty(array, key, descriptor) {
				events.push(key);
				return Reflect.defineProperty(array, key, descriptor);
			},
			deleteProperty(array, key) {
				events.push(key);
				return Reflect.deleteProperty(array, key);
			},
		});
		const length = 2048;
		const source = new Array<unknown>(length);
		source[0] = 1;
		combine(target, source);
		expect(events).toEqual(["length", "0"]);
		expect(target).toHaveLength(length);
		expect(Object.keys(target)).toEqual(["0"]);
	});
});
