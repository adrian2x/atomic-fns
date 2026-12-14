import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { cloneDeep } from "../src/index.ts";

const publicEntry = new URL("../src/index.ts", import.meta.url).href;
const smallStackProbe = `
import assert from "node:assert/strict";
import { cloneDeep } from ${JSON.stringify(publicEntry)};

const layers = {
	record: [(value) => ({ next: value }), (node) => node.next],
	array: [(value) => [value], (node) => node[0]],
	map: [(value) => new Map([["next", value]]), (node) => node.get("next")],
	set: [(value) => new Set([value]), (node) => node.values().next().value],
};
function nest(path, depth, leaf) {
	for (let i = depth - 1; i >= 0; i--) leaf = path[i % path.length][0](leaf);
	return leaf;
}

for (const shape of [...Object.keys(layers), "mixed"]) {
	const path = shape === "mixed" ? Object.values(layers) : [layers[shape]];
	for (const depth of [999, 1000, 1001]) {
		let source = nest(path, depth, "leaf");
		if (depth === 1001) {
			assert.throws(() => cloneDeep(source), RangeError, shape);
			continue;
		}
		let copy = cloneDeep(source);
		for (let i = 0; i < depth; i++) {
			assert.notStrictEqual(copy, source, shape);
			assert.strictEqual(Object.getPrototypeOf(copy), Object.getPrototypeOf(source), shape);
			const [, next] = path[i % path.length];
			copy = next(copy);
			source = next(source);
		}
		assert.strictEqual(copy, "leaf", shape);
	}
}
`;

it("clones through 1000 record, array, map, set or mixed levels on a 256 KB stack", () => {
	execFileSync(process.execPath, [
		"--stack-size=256",
		"--input-type=module",
		"--eval",
		smallStackProbe,
	]);
});

it("reuses the root copy for a cycle at the depth limit", () => {
	type Link = { next: Link };
	const links = Array.from({ length: 1000 }, () => ({}) as Link);
	for (let i = 0; i < links.length; i++) {
		links[i].next = links[(i + 1) % links.length];
	}

	const copy = cloneDeep(links[0]);
	let current = copy;
	const originals = new Set(links);
	const copies = new Set<Link>();
	for (let i = 0; i < links.length; i++) {
		copies.add(current);
		current = current.next;
	}
	expect(copies.size).toBe(links.length);
	expect(copies.isDisjointFrom(originals)).toBe(true);
	expect(current === copy).toBe(true);
});

it.each([998, 999])("closes a buffer back edge inside %i records", (depth) => {
	const marker = Symbol("view");
	const buffer = new ArrayBuffer(8, { maxByteLength: 16 });
	const view = new Uint8Array(buffer);
	const direct = depth === 999;
	const child = direct ? view : { value: 1 };
	Object.defineProperty(view, marker, { enumerable: true, value: child });
	Object.defineProperty(buffer, "link", {
		enumerable: true,
		get() {
			buffer.resize(4);
			return direct ? view : { back: view };
		},
	});
	type Link = { next: Link | Uint8Array };
	let source: Link | Uint8Array = view;
	for (let i = 0; i < depth; i++) source = { next: source };

	let copy = cloneDeep(source);
	while ("next" in copy) copy = copy.next;
	const link = Reflect.get(copy.buffer, "link");
	expect(copy === view).toBe(false);
	expect(copy.buffer === buffer).toBe(false);
	expect(direct ? link : link.back).toBe(copy);
	const copiedChild = Reflect.get(copy, marker);
	if (direct) expect(copiedChild).toBe(copy);
	else {
		expect(copiedChild).not.toBe(child);
		expect(copiedChild).toEqual({ value: 1 });
	}
	expect([copy.buffer.byteLength, copy.length]).toEqual([8, 4]);
});

it.each([
	{
		kind: "record",
		make: (entry: (name: string) => object) => ({
			2: entry("second"),
			1: entry("first"),
		}),
		keys: ["1", "2"],
	},
	{
		kind: "sparse array",
		make: (entry: (name: string) => object) => {
			const items = new Array<object>(600);
			items[300] = entry("second");
			items[1] = entry("first");
			return items;
		},
		keys: ["1", "300"],
	},
	{
		kind: "map",
		make: (entry: (name: string) => object) =>
			new Map([
				["z", entry("first")],
				["a", entry("second")],
			]),
		keys: [],
	},
	{
		kind: "set",
		make: (entry: (name: string) => object) =>
			new Set([entry("first"), entry("second")]),
		keys: [],
	},
])("visits $kind entries before metadata in order", ({ make, keys }) => {
	const reads: string[] = [];
	const marker = Symbol("marker");
	const entry = (name: string) => ({
		get name() {
			reads.push(name);
			return name;
		},
	});
	const source = Object.defineProperties(make(entry), {
		z: {
			enumerable: true,
			get() {
				reads.push("z");
				return entry("z child");
			},
		},
		a: { enumerable: true, value: entry("a") },
		[marker]: { enumerable: true, value: entry("symbol") },
	});

	const copy = cloneDeep(source);

	expect(reads).toEqual(["first", "second", "z", "z child", "a", "symbol"]);
	expect(Object.keys(copy)).toEqual([...keys, "z", "a"]);
	expect(Object.getOwnPropertySymbols(copy)).toEqual([marker]);
	if (Array.isArray(copy)) expect(copy).toHaveLength(600);
	if (copy instanceof Map) expect([...copy.keys()]).toEqual(["z", "a"]);
	if (copy instanceof Set)
		expect([...copy]).toEqual([{ name: "first" }, { name: "second" }]);
});

it.each(["view", "buffer"] as const)(
	"preserves a shared view graph when the %s is reached first",
	(first) => {
		const marker = Symbol("view");
		const buffer = Object.assign(new ArrayBuffer(8), {
			back: undefined as Uint16Array | undefined,
		});
		const view = Object.assign(new Uint16Array(buffer, 2, 2), {
			[marker]: buffer,
		});
		const data = new DataView(buffer, 4, 2);
		view[1] = 45;
		buffer.back = view;
		const source =
			first === "view" ? { view, buffer, data } : { buffer, view, data };

		const copy = cloneDeep(source);

		expect(copy.buffer).not.toBe(buffer);
		expect(copy.view).not.toBe(view);
		expect(copy.data).not.toBe(data);
		expect(copy.buffer.back).toBe(copy.view);
		expect(copy.view[marker]).toBe(copy.buffer);
		expect(copy.view.buffer).toBe(copy.buffer);
		expect(copy.data.buffer).toBe(copy.buffer);
		expect([copy.view.byteOffset, copy.view.length, copy.view[1]]).toEqual([
			2, 2, 45,
		]);
		expect([copy.data.byteOffset, copy.data.byteLength]).toEqual([4, 2]);
	},
);
