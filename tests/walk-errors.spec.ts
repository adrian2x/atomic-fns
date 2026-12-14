import { describe, expect, it } from "vitest";
import {
	cloneDeep,
	defaultsDeep,
	flattenObject,
	hash,
	isEqual,
	isEqualWith,
	isMatch,
	matches,
	merge,
	omit,
	stableStringify,
} from "../src/index.ts";

type ThrowingSource = { readonly leaf: never };

function throwingSource(error: unknown): ThrowingSource {
	return {
		get leaf(): never {
			throw error;
		},
	};
}

function thrownBy(run: () => unknown): unknown {
	try {
		run();
	} catch (error) {
		return error;
	}
	throw new Error("expected the walk to throw");
}

const walks: Record<string, (source: ThrowingSource) => unknown> = {
	cloneDeep,
	isEqual: (source) => isEqual(source, { leaf: 1 }),
	isEqualWith: (source) =>
		isEqualWith({ leaf: 1 }, { leaf: 2 }, (_a, _b, key) =>
			key === "leaf" ? source.leaf : undefined,
		),
	merge: (source) => merge({}, source),
	defaultsDeep: (source) => defaultsDeep({}, source),
	omit: (source) => omit(source, "absent"),
	isMatch: (source) => isMatch(source, { leaf: 1 }),
	"matches source": (source) => matches(source)({ leaf: 1 }),
	"matches predicate": (source) => matches({ leaf: 1 })(source),
	flattenObject,
	stableStringify: (source) => stableStringify({ toJSON: () => source.leaf }),
	hash,
};

describe.each(Object.entries(walks))("%s", (_name, walk) => {
	it.each(["RangeError", "InternalError"])(
		"propagates a caller %s with its stack and cause",
		(name) => {
			const cause = new Error("caller cause");
			const error =
				name === "RangeError"
					? new RangeError("Maximum call stack size exceeded", { cause })
					: Object.assign(new Error("too much recursion", { cause }), { name });
			const stack = error.stack;
			expect(thrownBy(() => walk(throwingSource(error)))).toBe(error);
			expect(error.stack).toBe(stack);
			expect(error.cause).toBe(cause);
		},
	);

	it("does not inspect a thrown proxy", () => {
		let inspections = 0;
		function rejectInspection(): never {
			inspections++;
			throw new Error("inspected the thrown proxy");
		}
		const proxy = new Proxy(
			new RangeError("Maximum call stack size exceeded"),
			{
				get: rejectInspection,
				getPrototypeOf: rejectInspection,
			},
		);
		const caught = thrownBy(() => walk(throwingSource(proxy)));
		expect(inspections).toBe(0);
		expect(caught === proxy).toBe(true);
	});
});

it("propagates native stack exhaustion in a recursive customizer", () => {
	function recurse(): never {
		return recurse();
	}
	let native: unknown;
	const caught = thrownBy(() =>
		isEqualWith({ leaf: 1 }, { leaf: 2 }, (_a, _b, key) => {
			if (key !== "leaf") return;
			try {
				recurse();
			} catch (error) {
				native = error;
				throw error;
			}
		}),
	);
	expect(native).toBeInstanceOf(RangeError);
	expect(caught).toBe(native);
});

function nest(depth: number, leaf: unknown): object {
	let node = { next: leaf };
	for (let i = 1; i < depth; i++) node = { next: node };
	return node;
}

function expectDepthError(run: () => unknown): void {
	const error = thrownBy(run);
	expect(error).toBeInstanceOf(RangeError);
	expect(error).toHaveProperty("message", "nesting deeper than 1000 levels");
	expect(error).not.toHaveProperty("cause");
}

it("keeps the shared depth across caught reentrant errors", () => {
	const error = new RangeError("Maximum call stack size exceeded");
	const outer = nest(997, {
		get leaf() {
			const nested = {
				get leaf() {
					expect(isEqual(nest(1, 7), nest(1, 7))).toBe(true);
					expectDepthError(() => isEqual(nest(2, 7), nest(2, 7)));
					throw error;
				},
			};
			expect(thrownBy(() => stableStringify(nested))).toBe(error);
			expect(stableStringify(nest(2, 7))).toBe('{"next":{"next":7}}');
			expectDepthError(() => stableStringify(nest(3, 7)));
			return 7;
		},
	});
	expect(flattenObject(cloneDeep(outer))).toEqual({
		[`${"next.".repeat(997)}leaf`]: 7,
	});
	expect(stableStringify(nest(1000, 7))).toBe(
		`${'{"next":'.repeat(1000)}7${"}".repeat(1000)}`,
	);
});
