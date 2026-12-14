import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { omit } from "../src/index.ts";

it.each(["array", "record", "mixed"])(
	"omits the leaf of deep %s paths on a small Node stack",
	(shape) => {
		const entry = new URL("../src/index.ts", import.meta.url).href;
		execFileSync(process.execPath, [
			"--stack-size=256",
			"--input-type=module",
			"--eval",
			`
import assert from "node:assert/strict";
import { omit } from ${JSON.stringify(entry)};

const shape = ${JSON.stringify(shape)};
for (const depth of [800, 1001, 1000]) {
	const leaf = shape === "array" ? [1, 2] : { drop: 1, keep: 2 };
	let source = leaf;
	const path = [shape === "array" ? 0 : "drop"];
	for (let layer = 1; layer < depth; layer++) {
		const array = shape === "array" || (shape === "mixed" && layer % 2 === 1);
		source = array ? [source] : { next: source };
		path.push(array ? 0 : "next");
	}
	path.reverse();

	if (depth === 1001) {
		assert.throws(() => omit(source, [path]), (error) =>
			error instanceof RangeError &&
			error.message === "nesting deeper than 1000 levels" &&
			!("cause" in error),
		);
		continue;
	}
	let copy = omit(source, [path]);
	let original = source;
	for (const key of path.slice(0, -1)) {
		assert.notEqual(copy, original);
		assert.equal(Array.isArray(copy), typeof key === "number");
		copy = copy[key];
		original = original[key];
	}
	assert.equal(original, leaf);
	assert.notEqual(copy, leaf);
	assert.equal(leaf[path.at(-1)], 1);
	assert.deepEqual(copy, shape === "array" ? [, 2] : { keep: 2 });
}
`,
		]);
	},
);

it("stops at the end of the own key list", () => {
	const entry = new URL("../src/index.ts", import.meta.url).href;
	execFileSync(process.execPath, [
		"--input-type=module",
		"--eval",
		`
		import assert from "node:assert/strict";
		import { omit } from ${JSON.stringify(entry)};
		const source = Object.defineProperty({}, "hidden", { value: 42 });
		let result;
		Array.prototype[0] = "hidden";
		try {
			result = omit(source, []);
		} finally {
			delete Array.prototype[0];
		}
		assert.deepEqual(result, {});
		`,
	]);
});

it("reads descendants before siblings and skips terminal getters", () => {
	const order: string[] = [];
	const tag = Symbol("tag");
	const leaf = {
		get drop(): never {
			throw new Error("terminal getter");
		},
		get keep() {
			order.push("leaf");
			return 2;
		},
	};
	const inner = {
		get [tag]() {
			order.push("symbol");
			return leaf;
		},
	};
	const row = [
		{
			get child() {
				order.push("record");
				return inner;
			},
		},
	];
	const source = {
		get row() {
			order.push("row");
			return row;
		},
		get sibling() {
			order.push("sibling");
			return 3;
		},
	};
	expect(omit(source, [["row", 0, "child", tag, "drop"]])).toEqual({
		row: [{ child: { [tag]: { keep: 2 } } }],
		sibling: 3,
	});
	expect(order).toEqual(["row", "record", "symbol", "leaf", "sibling"]);
});

it("resumes array index snapshots after nested getters", () => {
	const tag = Symbol("late symbol");
	const reads: number[] = [];
	const source = new Array<unknown>(1_000_000);
	source[0] = {
		get visit() {
			source[1] = "before snapshot";
			return true;
		},
	};
	source[300] = {
		get visit() {
			source[301] = "after snapshot";
			Reflect.deleteProperty(source, 302);
			Object.defineProperty(source, 303, { enumerable: false });
			source[304] = "updated";
			Object.defineProperty(source, tag, { enumerable: true, value: 42 });
			return true;
		},
	};
	source[302] = "deleted";
	source[303] = "hidden";
	source[304] = "old";
	Object.defineProperty(source, 305, {
		enumerable: true,
		get() {
			throw new Error("terminal index getter");
		},
	});
	const proxy = new Proxy(source, {
		ownKeys: (target) => Reflect.ownKeys(target).reverse(),
		get(target, key, receiver) {
			if (typeof key === "string" && /^\d+$/.test(key)) reads.push(Number(key));
			return Reflect.get(target, key, receiver);
		},
	});

	const copy = omit(proxy, [[0, "drop"], [300, "drop"], [305]]);
	expect(reads).toEqual([0, 1, 300, 304]);
	expect(copy.length).toBe(source.length);
	expect(Object.keys(copy)).toEqual(["0", "1", "300", "304"]);
	expect(copy[1]).toBe("before snapshot");
	expect(copy[304]).toBe("updated");
	expect(Object.getOwnPropertyDescriptor(copy, tag)?.value).toBe(42);
});

it("retains the original array length and rechecks sparse gap boundaries", () => {
	const source = new Array<unknown>(600);
	source[300] = "first";
	source[400] = "disappears on second presence check";
	source[550] = "outside walk length";
	let lengthReads = 0;
	let probes = 0;
	const proxy = new Proxy(source, {
		get(target, key, receiver) {
			if (key === "length") return ++lengthReads === 1 ? 600 : 500;
			return Reflect.get(target, key, receiver);
		},
		getOwnPropertyDescriptor(target, key) {
			if (key === "400" && ++probes === 3) return undefined;
			return Reflect.getOwnPropertyDescriptor(target, key);
		},
	});

	const copy = omit(proxy, []);
	expect(copy.length).toBe(600);
	expect(Object.keys(copy)).toEqual(["300"]);
	expect(probes).toBe(3);
	expect(lengthReads).toBe(2);
});

it("shares depth with reentrant callers and unwinds after a caught exception", () => {
	const failure = new Error("key discovery failed");
	const bad = new Proxy(
		{},
		{
			ownKeys() {
				throw failure;
			},
		},
	);
	const leaf = {
		get keep() {
			expect(() => omit({ bad }, "bad.drop")).toThrow(failure);
			const atLimit = () => omit({ next: { drop: 1, keep: 2 } }, "next.drop");
			expect(atLimit()).toEqual({ next: { keep: 2 } });
			const tooDeep = () =>
				omit({ next: { next: { drop: 1 } } }, "next.next.drop");
			expect(tooDeep).toThrow(
				new RangeError("nesting deeper than 1000 levels"),
			);
			expect(atLimit()).toEqual({ next: { keep: 2 } });
			return 3;
		},
		drop: 4,
	};
	let source: object = leaf;
	const links = 997;
	for (let i = 0; i < links; i++) source = { next: source };
	let copy = omit(source, [
		[...new Array<string>(links).fill("next"), "drop"],
	]) as Record<string, unknown>;
	for (let i = 0; i < links; i++) copy = copy.next as Record<string, unknown>;
	expect(copy).toEqual({ keep: 3 });
});

it("bounds cycle expansion by the requested path and validates copied containers", () => {
	const cycle: { next?: object; drop?: number } = { drop: 1 };
	cycle.next = cycle;
	const copy = omit(cycle, "next.next.drop");
	const middle = copy.next as typeof cycle;
	const last = middle.next as typeof cycle;
	expect(middle).not.toBe(cycle);
	expect(last).not.toBe(cycle);
	expect(last).toEqual({ next: cycle });

	const date = new Date();
	expect(() => omit({ date }, "date.drop")).toThrow(
		new TypeError("omit cannot copy a non-plain object"),
	);
	expect(omit({ date }, [])).toEqual({ date });
});
