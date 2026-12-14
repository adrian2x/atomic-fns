import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import { cloneDeep } from "../src/index.ts";

test("cloneDeep reaches the leaf at the depth limit even on a small engine stack", () => {
	const entry = new URL("../src/index.ts", import.meta.url).href;
	execFileSync(process.execPath, [
		"--stack-size=256",
		"--input-type=module",
		"--eval",
		`
			import assert from "node:assert/strict";
			const { cloneDeep } = await import(${JSON.stringify(entry)});
			const leaf = Symbol("leaf");
			const atLimit = (error) =>
				error instanceof RangeError &&
				error.message === "nesting deeper than 1000 levels" &&
				!Object.hasOwn(error, "cause");
			const array = [(child) => [child], (node) => node[0]];
			const record = [(child) => ({ child }), (node) => node.child];
			const native = [
				[(child) => new Map([["child", child]]), (node) => node.get("child")],
				[(child) => new Set([child]), (node) => node.values().next().value],
				[(child) => Object.assign(new Date(0), { child }), (node) => node.child],
				[(child) => Object.assign(/x/, { lastIndex: child }), (node) => node.lastIndex],
				[(child) => Object.assign(new ArrayBuffer(8), { child }), (node) => node.child],
				[
					(child) => new Uint8Array(Object.assign(new ArrayBuffer(8), { child })),
					(node) => node.buffer.child,
				],
			];
			function build(shapes, depth, tail = leaf) {
				let node = tail;
				for (let i = 0; i < depth; i++) node = shapes[i % shapes.length][0](node);
				return node;
			}
			function check(shapes, depth, input) {
				let src = input;
				let cloned = cloneDeep(input);
				for (let i = depth - 1; i >= 0; i--) {
					assert.notStrictEqual(cloned, src);
					const unwrap = shapes[i % shapes.length][1];
					if (i > 0) src = unwrap(src);
					cloned = unwrap(cloned);
				}
				assert.strictEqual(cloned, leaf);
			}
			for (const shapes of [[array], [record], [array, record], [array, record, ...native]]) {
				for (const depth of [800, 1000]) check(shapes, depth, build(shapes, depth));
				assert.throws(() => cloneDeep(build(shapes, 1001)), atLimit);
			}

			// A reentrant failure releases the depth it entered and preserves the outer depth.
			const reentrant = {
				get child() {
					assert.throws(() => cloneDeep({ child: {} }), atLimit);
					assert.deepEqual(cloneDeep({ ok: true }), { ok: true });
					return leaf;
				},
			};
			check([record], 999, build([record], 998, reentrant));
			const failure = new Error("getter failure");
			assert.throws(
				() => cloneDeep(build([record], 999, { get child() { throw failure; } })),
				(error) => error === failure,
			);
			check([record], 1000, build([record], 1000));
		`,
	]);
});

test("cloneDeep finishes the indexed walk before snapshotting array extras", () => {
	const reads: string[] = [];
	const added = Symbol("added");
	const source = [undefined, "old", "outside the walk"];
	Object.defineProperties(source, {
		0: {
			enumerable: true,
			get() {
				reads.push("index");
				return {
					get inner() {
						reads.push("inner");
						source[1] = "new";
						return 1;
					},
				};
			},
		},
		extra: {
			enumerable: true,
			get() {
				reads.push("extra");
				Object.defineProperty(source, added, {
					enumerable: true,
					get() {
						reads.push("symbol");
						return 2;
					},
				});
				return 3;
			},
		},
	});
	let lengthReads = 0;
	const proxy = new Proxy(source, {
		get(target, key, receiver) {
			if (key === "length") {
				reads.push("length");
				return ++lengthReads === 1 ? 4 : 2;
			}
			return Reflect.get(target, key, receiver);
		},
		getOwnPropertyDescriptor(target, key) {
			reads.push(`own ${String(key)}`);
			return Reflect.getOwnPropertyDescriptor(target, key);
		},
		ownKeys(target) {
			reads.push("own keys");
			return Reflect.ownKeys(target);
		},
	});
	const copy = cloneDeep(proxy);
	expect(lengthReads).toBe(2);
	expect(reads).toEqual([
		"length",
		"length",
		"own 0",
		"index",
		"inner",
		"own 1",
		"own keys",
		"own length",
		"own extra",
		"own extra",
		"extra",
	]);
	expect(copy).toHaveLength(4);
	expect(copy[0]).toEqual({ inner: 1 });
	expect(copy[1]).toBe("new");
	expect(Object.hasOwn(copy, 2)).toBe(false);
	expect(Object.hasOwn(copy, added)).toBe(false);
});

test("cloneDeep reuses a view first copied through its backing metadata", () => {
	const reads: string[] = [];
	const backing = new ArrayBuffer(8, { maxByteLength: 16 });
	const view = new Uint8Array(backing, 1, 2);
	const data = new DataView(backing, 2);
	const viewMetadata = Symbol("view metadata");
	const key = {};
	const members = new Set([view, data]);
	Object.defineProperty(members, "extra", {
		enumerable: true,
		get() {
			reads.push("set extra");
			return "set extra";
		},
	});
	const map = new Map([[key, members]]);
	Object.defineProperty(map, "extra", {
		enumerable: true,
		get() {
			reads.push("map extra");
			return map;
		},
	});
	Object.defineProperty(view, viewMetadata, {
		enumerable: true,
		get() {
			reads.push("view metadata");
			return map;
		},
	});
	Object.defineProperty(data, viewMetadata, {
		enumerable: true,
		get() {
			reads.push("data metadata");
			return view;
		},
	});
	Object.defineProperty(backing, "owner", {
		enumerable: true,
		get() {
			reads.push("backing owner");
			return { view, data, map };
		},
	});

	const copy = cloneDeep(view);
	const owner = Reflect.get(copy.buffer, "owner") as {
		view: typeof view;
		data: typeof data;
		map: typeof map;
	};
	expect(reads).toEqual([
		"backing owner",
		"view metadata",
		"data metadata",
		"set extra",
		"map extra",
	]);
	expect(copy).not.toBe(view);
	expect(owner.view).toBe(copy);
	expect(owner.data.buffer).toBe(copy.buffer);
	expect(copy.buffer).not.toBe(backing);
	expect(Reflect.get(copy, viewMetadata)).toBe(owner.map);
	expect(Reflect.get(owner.data, viewMetadata)).toBe(copy);
	expect(Reflect.get(owner.map, "extra")).toBe(owner.map);
	const clonedMembers = owner.map.get(key);
	expect(clonedMembers).toBeDefined();
	expect(clonedMembers?.size).toBe(2);
	expect(clonedMembers?.has(copy)).toBe(true);
	expect(clonedMembers?.has(owner.data)).toBe(true);
	expect(Reflect.get(clonedMembers as Set<unknown>, "extra")).toBe("set extra");
	(copy.buffer as ArrayBuffer).resize(16);
	expect(copy.byteLength).toBe(2);
	expect(owner.data.byteLength).toBe(6);
});

test("cloneDeep keeps work frames out of array setters and writes dangerous keys as own properties", () => {
	const input = [JSON.parse('{"__proto__":{"leaf":1}}') as object];
	let inheritedWrites = 0;
	const push = Array.prototype.push;
	Object.defineProperty(Array.prototype, "0", {
		configurable: true,
		set() {
			inheritedWrites++;
		},
	});
	Array.prototype.push = () => {
		throw new Error("unexpected push");
	};
	let copy: typeof input;
	try {
		copy = cloneDeep(input);
	} finally {
		Array.prototype.push = push;
		Reflect.deleteProperty(Array.prototype, "0");
	}
	expect(inheritedWrites).toBe(0);
	expect(Object.getPrototypeOf(copy[0])).toBe(Object.prototype);
	expect(Object.hasOwn(copy[0], "__proto__")).toBe(true);
	expect(Reflect.get(copy[0], "__proto__")).toEqual({ leaf: 1 });
});
