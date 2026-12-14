import { expect, it, vi } from "vitest";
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

it.each([
	["debounce", debounce],
	["throttle", throttle],
] as const)(
	"%s abort signal listener follows the timer lifetime",
	(_, wrap) => {
		vi.useFakeTimers();
		const add = vi.spyOn(AbortSignal.prototype, "addEventListener");
		const remove = vi.spyOn(AbortSignal.prototype, "removeEventListener");
		const controller = new AbortController();
		const wrapped = wrap((value: number) => value, 10, {
			leading: true,
			signal: controller.signal,
		});

		try {
			expect(add).not.toHaveBeenCalled();
			expect(wrapped(1)).toBe(1);
			expect(add).not.toHaveBeenCalled();

			wrapped(2);
			wrapped(3);
			expect(add).toHaveBeenCalledTimes(1);
			expect(remove).not.toHaveBeenCalled();

			wrapped.cancel();
			expect(remove).toHaveBeenCalledTimes(1);
			expect(vi.getTimerCount()).toBe(0);
			expect(wrapped(4)).toBe(4);
			wrapped(5);
			expect(wrapped.flush()).toBe(5);
			expect(add).toHaveBeenCalledTimes(2);
			expect(remove).toHaveBeenCalledTimes(2);

			vi.advanceTimersByTime(10);
			expect(wrapped(6)).toBe(6);
			wrapped(7);
			vi.advanceTimersByTime(10);
			expect(wrapped.flush()).toBe(7);
			expect(add).toHaveBeenCalledTimes(3);
			expect(remove).toHaveBeenCalledTimes(3);
			expect(remove.mock.calls).toStrictEqual(add.mock.calls);
			expect(remove.mock.contexts).toStrictEqual(add.mock.contexts);

			controller.abort();
			expect(wrapped(8)).toBe(7);
			expect(add).toHaveBeenCalledTimes(3);
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			wrapped.cancel();
			remove.mockRestore();
			add.mockRestore();
			vi.useRealTimers();
		}
	},
);
