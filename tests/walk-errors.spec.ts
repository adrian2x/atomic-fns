import { expect, it } from "vitest";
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

function expectCallerError(run: () => unknown, error: Error): void {
	const { cause, message, name, stack } = error;
	expect(thrownBy(run)).toBe(error);
	expect(error).toMatchObject({ message, name, stack });
	expect(error.cause).toBe(cause);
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
	stableStringify,
};

it.each(Object.entries(walks))(
	"%s passes through caller errors that resemble stack overflows",
	(_name, walk) => {
		const cause = new Error("caller cause");
		for (const error of [
			new RangeError("Maximum call stack size exceeded", { cause }),
			Object.assign(new Error("too much recursion", { cause }), {
				name: "InternalError",
			}),
		]) {
			expectCallerError(() => walk(throwingSource(error)), error);
		}
	},
);

it("propagates a caller InternalError through a nested walk", () => {
	const error = Object.assign(
		new Error("too much recursion", { cause: new Error("caller cause") }),
		{ name: "InternalError" },
	);
	expectCallerError(
		() => stableStringify([{ toJSON: () => cloneDeep(throwingSource(error)) }]),
		error,
	);
});

function nest(depth: number, leaf: unknown): unknown {
	for (let i = 0; i < depth; i++) leaf = [leaf];
	return leaf;
}

function expectDepthError(run: () => unknown): void {
	const error = thrownBy(run);
	expect(error).toBeInstanceOf(RangeError);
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
});
