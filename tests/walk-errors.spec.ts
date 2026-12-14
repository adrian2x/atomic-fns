import { describe, expect, it } from "vitest";
import {
	cloneDeep,
	defaultsDeep,
	flattenObject,
	isEqual,
	isEqualWith,
	isMatch,
	merge,
	omit,
	stableStringify,
} from "../src/index.ts";

type Source = { readonly value: never };

function throwingSource(error: Error): Source {
	return {
		get value(): never {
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

const walks: Record<string, (source: Source) => unknown> = {
	cloneDeep,
	defaultsDeep: (source) => defaultsDeep({}, source),
	flattenObject,
	isEqual: (source) => isEqual(source, { value: 1 }),
	isEqualWith: (source) =>
		isEqualWith({ value: 1 }, { value: 2 }, (_a, _b, key) =>
			key === "value" ? source.value : undefined,
		),
	isMatch: (source) => isMatch(source, { value: 1 }),
	merge: (source) => merge({}, source),
	omit: (source) => omit(source, "absent"),
	stableStringify: (source) =>
		stableStringify([{ toJSON: () => source.value }]),
};

describe.each(Object.entries(walks))("%s", (_name, walk) => {
	it.each(["RangeError", "InternalError"])(
		"propagates the caller's %s with its stack and cause",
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
});

function nest(depth: number, leaf: unknown): unknown {
	for (let i = 0; i < depth; i++) leaf = [leaf];
	return leaf;
}

function expectDepthError(run: () => unknown): void {
	const error = thrownBy(run);
	expect(error).toBeInstanceOf(RangeError);
	expect(error).toHaveProperty("message", "nesting deeper than 1000 levels");
	expect(error).not.toHaveProperty("cause");
}

it("shares and restores the remaining depth across reentrant walks", () => {
	const error = new TypeError("invalid row");
	const leaf = {
		toJSON() {
			const failing = {
				get value() {
					expectDepthError(() => cloneDeep([1]));
					throw error;
				},
			};
			expect(thrownBy(() => stableStringify(failing))).toBe(error);
			expect(isEqual([1], [1])).toBe(true);
			expectDepthError(() => isEqual([[1]], [[1]]));
			return 7;
		},
	};

	expect(stableStringify(nest(999, leaf))).toBe(
		`${"[".repeat(999)}7${"]".repeat(999)}`,
	);
	expect(isEqual(nest(1000, 7), nest(1000, 7))).toBe(true);
	expectDepthError(() => isEqual(nest(1001, 7), nest(1001, 7)));
});
