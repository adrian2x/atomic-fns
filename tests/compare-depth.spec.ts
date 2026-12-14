import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { isEqualWith } from "../src/index.ts";

function runOnSmallStack(checks: string): void {
	const entry = new URL("../src/index.ts", import.meta.url).href;
	execFileSync(process.execPath, [
		"--stack-size=256",
		"--input-type=module",
		"--eval",
		`
		import assert from "node:assert/strict";
		const { isEqual, isEqualWith, isMatch } = await import(${JSON.stringify(entry)});
		const comparisons = [
			["isEqual", isEqual],
			["isEqualWith", (left, right) => isEqualWith(left, right, () => undefined)],
		];
		const wrap = {
			array: (value) => [value],
			record: (value) => ({ next: value }),
			map: (value) => new Map([["next", value]]),
			error: (value) => new Error("outer", { cause: value }),
		};
		const mixed = Object.values(wrap);
		function nest(shape, depth, leaf) {
			for (let i = 0; i < depth; i++) {
				const step = shape === "mixed" ? mixed[i % mixed.length] : wrap[shape];
				leaf = step(leaf);
			}
			return leaf;
		}
		const depthError = (error) =>
			error instanceof RangeError &&
			error.message === "nesting deeper than 1000 levels" &&
			!Object.hasOwn(error, "cause");
		${checks}
		`,
	]);
}

it("keeps comparison frames private during traversal and cleanup", () => {
	runOnSmallStack(`
		const proto = Object.getPrototypeOf(function* () {}.prototype);
		const { next, return: close } = proto;
		function unexpected() { throw new Error("intercepted frame"); }
		try {
			Object.defineProperty(Object.prototype, "close", {
				configurable: true, value: unexpected,
			});
			proto.next = proto.return = unexpected;
			next.call = close.call = unexpected;
			assert.equal(isEqual({ x: [1] }, { x: [2] }), false);
			assert.equal(isEqual(new Map([[1, 2]]), new Map([[1, 3]])), false);
			assert.equal(isEqual(new Error("a"), new Error("b")), false);
			assert.equal(isMatch([{ a: 1 }, { b: 2 }], [{ b: 2 }, { a: 1 }]), true);
		} finally {
			delete Object.prototype.close;
			delete next.call;
			delete close.call;
			proto.next = next;
			proto.return = close;
		}
	`);
});

it("reaches the leaves on a small stack up to the exact limit", () => {
	runOnSmallStack(`
		for (const [name, compare] of comparisons) {
			for (const shape of [...Object.keys(wrap), "mixed"]) {
				for (const depth of [800, 1000]) {
					const left = nest(shape, depth, 1);
					const label = name + " " + shape + " " + depth;
					assert.equal(compare(left, nest(shape, depth, 1)), true, label);
					assert.equal(compare(left, nest(shape, depth, 2)), false, label);
				}
				assert.throws(
					() => compare(nest(shape, 1001, 1), nest(shape, 1001, 1)),
					depthError,
					name + " " + shape + " 1001",
				);
				assert.equal(compare(nest(shape, 1000, 1), nest(shape, 1000, 1)), true);
			}
		}
	`);
});

it("shares depth with reentrant callers and unwinds after a caught exception", () => {
	runOnSmallStack(`
		const sentinel = new Error("getter failed");
		const leftInner = nest("mixed", 200, 1);
		const rightInner = nest("mixed", 200, 1);
		const throwing = nest("mixed", 199, { get value() { throw sentinel; } });
		const plain = nest("mixed", 199, { value: 1 });
		for (const [, compare] of comparisons) {
			const left = nest("mixed", 799, {
				get leaf() {
					assert.throws(
						() => isEqualWith([leftInner], [rightInner], () => undefined),
						depthError,
					);
					assert.throws(() => isEqual(throwing, plain), (error) => error === sentinel);
					assert.equal(isEqual(leftInner, nest("mixed", 200, 2)), false);
					assert.equal(isEqual(leftInner, rightInner), true);
					return 1;
				},
			});
			assert.equal(compare(left, nest("mixed", 799, { leaf: 1 })), true);
		}
	`);
});

it("shares depth with reentrant comparisons from typed element callbacks", () => {
	runOnSmallStack(`
		const left = nest("record", 999, Uint8Array.of(1));
		const right = nest("record", 999, Uint8Array.of(2));
		let calls = 0;
		assert.equal(isEqualWith(left, right, function (a, b, key) {
			if (key !== 0) return undefined;
			assert.equal(this, undefined);
			assert.equal(arguments.length, 3);
			assert.throws(() => isEqualWith({}, {}, () => undefined), depthError);
			calls++;
			return isEqualWith(a, b, (x, y) => x === 1 && y === 2);
		}), true);
		assert.equal(calls, 1);
	`);
});

it("shortcuts cyclic and repeated pairs while still comparing later leaves", () => {
	runOnSmallStack(`
		function graph(value, cyclic) {
			let reads = 0;
			const child = {
				get link() {
					assert.equal(++reads, 1);
					return cyclic ? root : null;
				},
			};
			const root = nest("mixed", 998, { first: child, again: child, value });
			return root;
		}
		for (const [, compare] of comparisons) {
			for (const cyclic of [true, false]) {
				assert.equal(compare(graph(1, cyclic), graph(1, cyclic)), true);
				assert.equal(compare(graph(1, cyclic), graph(2, cyclic)), false);
			}
			assert.equal(compare(graph(1, true), graph(1, false)), false);
		}
	`);
});

it("reads getters and customizes pairs in depth-first order without a receiver", () => {
	const calls: unknown[] = [];
	const make = (side: string) => {
		const error = Object.defineProperty(new Error("failure"), "cause", {
			get() {
				calls.push(`${side} cause`);
				return new Map([
					[
						"entry",
						[
							{
								get leaf() {
									calls.push(`${side} leaf`);
									return 1;
								},
							},
						],
					],
				]);
			},
		});
		return {
			error,
			get tail() {
				calls.push(`${side} tail`);
				return 2;
			},
		};
	};
	expect(
		isEqualWith(make("left"), make("right"), function (this: unknown, ...args) {
			expect(this).toBeUndefined();
			expect(args).toHaveLength(3);
			calls.push(args[2]);
			return undefined;
		}),
	).toBe(true);
	expect(calls).toEqual([
		undefined,
		"error",
		"name",
		"message",
		"left cause",
		"right cause",
		"cause",
		"entry",
		0,
		"left leaf",
		"right leaf",
		"leaf",
		"left tail",
		"right tail",
		"tail",
	]);
});

it("resumes paired sparse snapshots after nested getters mutate both sides", () => {
	const left: unknown[] = [];
	const right: unknown[] = [];
	left.length = right.length = 1_000_000;
	left[300] = {
		get leaf() {
			delete left[302];
			right[301] = "added after selection";
			return 1;
		},
	};
	left[302] = 2;
	right[300] = { leaf: 1 };
	right[302] = undefined;
	const keys: unknown[] = [];
	expect(
		isEqualWith(left, right, (_a, _b, key) => {
			keys.push(key);
			return undefined;
		}),
	).toBe(true);
	expect(keys).toEqual([undefined, 300, "leaf", 302]);
});
