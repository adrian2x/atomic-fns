import { expect, expectTypeOf, it } from "vitest";
import { isArrayLike, isError, isNil, isPlainObject } from "../src/is/index.ts";
import { cases, guards } from "./is-error-cases.ts";

it("classifies values with the public type guards", () => {
	for (const [name, value, ...matches] of cases) {
		for (const guard of guards) {
			const result = guard(value);
			expect(result, `${guard.name}: ${name}`).toBe(matches.includes(guard));
			if (guard === isError) expect(result, name).toBe(Error.isError(value));
		}
	}
});

it("preserves the guard signatures", () => {
	expectTypeOf(isArrayLike).toEqualTypeOf<
		(value: unknown) => value is ArrayLike<unknown>
	>();
	expectTypeOf(isError).toEqualTypeOf<(value: unknown) => value is Error>();
	expectTypeOf(isNil).toEqualTypeOf<
		(value: unknown) => value is null | undefined
	>();
	expectTypeOf(isPlainObject).toEqualTypeOf<
		(value: unknown) => value is Record<PropertyKey, unknown>
	>();
});
