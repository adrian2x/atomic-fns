import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { isMatch } from "../src/index.ts";

function runOnSmallStack(checks: string): void {
	const entry = new URL("../src/index.ts", import.meta.url).href;
	execFileSync(process.execPath, [
		"--stack-size=256",
		"--input-type=module",
		"--eval",
		`
		import assert from "node:assert/strict";
		const { isMatch, matches } = await import(${JSON.stringify(entry)});
		const comparisons = [
			["isMatch", isMatch],
			["matches", (target, source) => matches(source)(target)],
		];
		const depthError = (error) =>
			error instanceof RangeError &&
			error.message === "nesting deeper than 1000 levels" &&
			!Object.hasOwn(error, "cause");
		function nest(shape, depth, leaf) {
			for (let i = 0; i < depth; i++) {
				const array = shape === "array" || (shape === "mixed" && i % 2 === 1);
				leaf = array ? [leaf] : { next: leaf };
			}
			return leaf;
		}
		${checks}
		`,
	]);
}

it("keeps record comparisons independent of inherited array accessors", () => {
	runOnSmallStack(`
		for (const [, compare] of comparisons) {
			let matched;
			Object.defineProperty(Array.prototype, 1, {
				configurable: true,
				get() { return undefined; },
			});
			try {
				matched = compare({ a: { b: { c: 1 } } }, { a: { b: { c: 1 } } });
			} finally {
				delete Array.prototype[1];
			}
			assert.equal(matched, true);
		}
	`);
});

it("reaches the leaves of deep arrays, records and mixtures on a small stack", () => {
	runOnSmallStack(`
		for (const [name, compare] of comparisons) {
			for (const shape of ["array", "record", "mixed"]) {
				for (const depth of [800, 1000]) {
					const source = nest(shape, depth, 1);
					const label = name + " " + shape + " " + depth;
					assert.equal(compare(nest(shape, depth, 1), source), true, label);
					assert.equal(compare(nest(shape, depth, 2), source), false, label);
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

it("continues first fit and augmenting paths through deeply nested candidate searches", () => {
	runOnSmallStack(`
		function nestCandidates(depth, leaf, deepFirst) {
			for (let i = 0; i < depth; i++) {
				const broad = { tag: 0 };
				const deep = { tag: 0, next: leaf };
				leaf = deepFirst ? [deep, broad] : [broad, deep];
			}
			return leaf;
		}
		for (const [, compare] of comparisons) {
			for (const depth of [400, 500]) {
				const source = nestCandidates(depth, 1, false);
				for (const deepFirst of [false, true]) {
					assert.equal(compare(nestCandidates(depth, 1, deepFirst), source), true);
					assert.equal(compare(nestCandidates(depth, 2, deepFirst), source), false);
				}
			}
		}
	`);
});

it("unwinds reentrant matches against the shared depth budget", () => {
	runOnSmallStack(`
		const shape = "record";
		const withinSource = nest(shape, 200, 1);
		const withinTarget = nest(shape, 200, 1);
		const beyondSource = nest(shape, 201, 1);
		const beyondTarget = nest(shape, 201, 1);
		const sentinel = new Error("source enumeration failed");
		const throwingSource = nest(shape, 199, new Proxy({}, {
			ownKeys() { throw sentinel; },
		}));
		const throwingTarget = nest(shape, 199, {});
		for (const [, compare] of comparisons) {
			const target = nest(shape, 799, {
				get leaf() {
					assert.throws(() => matches(beyondSource)(beyondTarget), depthError);
					assert.throws(() => isMatch(throwingTarget, throwingSource),
						(error) => error === sentinel);
					assert.equal(matches(withinSource)(withinTarget), true);
					return 1;
				},
			});
			assert.equal(compare(target, nest(shape, 799, { leaf: 1 })), true);
			assert.equal(compare(nest(shape, 1000, 1), nest(shape, 1000, 1)), true);
		}
	`);
});

it("reuses tentative pairs at the depth limit and still evaluates later keys", () => {
	runOnSmallStack(`
		function ring(leaf) {
			let reads = 0;
			const shared = {
				get back() {
					assert.equal(++reads, 1);
					return root;
				},
			};
			const root = nest("mixed", 998, { first: shared, second: shared, leaf });
			return root;
		}
		for (const [, compare] of comparisons) {
			assert.equal(compare(ring(1), ring(1)), true);
			assert.equal(compare(ring(2), ring(1)), false);
		}
	`);
});

it("reads source then target values in depth-first order while checking presence", () => {
	const reads: string[] = [];
	const sourceRow = {
		get child() {
			reads.push("source child");
			return {
				get leaf() {
					reads.push("source leaf");
					return 1;
				},
			};
		},
		get missing() {
			reads.push("source missing");
			return undefined;
		},
		get later() {
			throw new Error("read after mismatch");
		},
	};
	const targetRow = new Proxy(
		{
			get child() {
				reads.push("target child");
				return {
					get leaf() {
						reads.push("target leaf");
						return 1;
					},
				};
			},
		},
		{
			has(base, key) {
				reads.push(`target has ${String(key)}`);
				return Reflect.has(base, key);
			},
			get(base, key, receiver) {
				if (key === "missing") throw new Error("read before presence check");
				return Reflect.get(base, key, receiver);
			},
		},
	);
	const tracedArray = (side: string, row: object) =>
		Object.defineProperties([row, 0], {
			0: {
				get() {
					reads.push(`${side} array 0`);
					return row;
				},
			},
			1: {
				get() {
					reads.push(`${side} array 1`);
					return 0;
				},
			},
		});
	expect(
		isMatch(tracedArray("target", targetRow), tracedArray("source", sourceRow)),
	).toBe(false);
	expect(reads).toEqual([
		"source array 0",
		"source array 1",
		"target array 0",
		"target array 1",
		"source child",
		"target child",
		"source leaf",
		"target leaf",
		"source missing",
		"target has missing",
	]);
});
