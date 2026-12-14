import { expect, it } from "vitest";
import { debounce, throttle } from "../src/function/index.ts";

it.each([
	["debounce", debounce],
	["throttle", throttle],
] as const)("%s invokes a callable with a shadowed apply", (_, wrap) => {
	const fn = Object.assign(
		function (this: { base: number }, n: number) {
			return this.base + n;
		},
		{ apply: 0 },
	);
	const wrapped = wrap(fn, 10, { leading: true });
	expect(wrapped.call({ base: 2 }, 3)).toBe(5);
	wrapped.call({ base: 2 }, 1);
	expect(wrapped.flush()).toBe(3);
	wrapped.cancel();
});
