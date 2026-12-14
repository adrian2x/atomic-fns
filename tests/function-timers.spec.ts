import { expect, it, vi } from "vitest";
import { debounce, throttle } from "../src/function/index.ts";

it.each([
	{ wait: 0, maxWait: 0 },
	{ wait: undefined, maxWait: 0 },
	{ wait: null, maxWait: -1 },
	{ wait: -1, maxWait: -1 },
])(
	"debounce anchors one trailing timer to the first call (wait $wait, maxWait $maxWait)",
	({ wait, maxWait }) => {
		vi.useFakeTimers();
		try {
			const order: string[] = [];
			const wrapped = debounce(
				function (this: { name: string }, value: number) {
					order.push(`${this.name}:${value}`);
					return value;
				},
				wait,
				{ maxWait },
			);

			expect(wrapped.call({ name: "first" }, 1)).toBeUndefined();
			expect(vi.getTimerCount()).toBe(1);
			setTimeout(() => order.push("intervening"), 0);
			expect(wrapped.call({ name: "latest" }, 2)).toBeUndefined();
			expect(wrapped.pending()).toBe(true);
			expect(vi.getTimerCount()).toBe(2);

			vi.advanceTimersByTime(0);
			expect(order).toEqual(["latest:2", "intervening"]);
			expect(vi.getTimerCount()).toBe(0);
			expect(wrapped.pending()).toBe(false);
			expect(wrapped.flush()).toBe(2);
		} finally {
			vi.useRealTimers();
		}
	},
);

it("debounce with both waits zero still invokes on the leading edge when enabled", () => {
	vi.useFakeTimers();
	try {
		const fn = vi.fn((value: number) => value);
		const wrapped = debounce(fn, 0, { maxWait: 0, leading: true });

		expect(wrapped(1)).toBe(1);
		expect(wrapped(2)).toBe(1);
		expect(fn.mock.calls).toEqual([[1]]);
		vi.runAllTimers();
		expect(fn.mock.calls).toEqual([[1], [2]]);
	} finally {
		vi.useRealTimers();
	}
});

it("debounce can cancel and reuse or flush a zero-delay burst", () => {
	vi.useFakeTimers();
	try {
		const fn = vi.fn((value: number) => value);
		const wrapped = debounce(fn, 0, { maxWait: 0 });

		wrapped(1);
		wrapped(2);
		wrapped.cancel();
		expect(wrapped.pending()).toBe(false);
		expect(vi.getTimerCount()).toBe(0);

		wrapped(3);
		wrapped(4);
		expect(wrapped.flush()).toBe(4);
		expect(wrapped.pending()).toBe(false);
		expect(vi.getTimerCount()).toBe(0);
		vi.runAllTimers();
		expect(fn.mock.calls).toEqual([[4]]);
	} finally {
		vi.useRealTimers();
	}
});

it.each(["timer", "flush"] as const)(
	"debounce keeps a reentrant zero-delay burst when the active %s call throws",
	(delivery) => {
		vi.useFakeTimers();
		try {
			const error = new Error("callback failed");
			const wrapped = debounce(
				(value: number): number => {
					if (value === 2) {
						expect(wrapped.pending()).toBe(false);
						expect(vi.getTimerCount()).toBe(0);
						expect(wrapped(3)).toBe(1);
						expect(wrapped(4)).toBe(1);
						throw error;
					}
					return value;
				},
				0,
				{ maxWait: 0 },
			);

			wrapped(1);
			expect(wrapped.flush()).toBe(1);
			wrapped(2);
			const run =
				delivery === "timer"
					? () => vi.advanceTimersToNextTimer()
					: wrapped.flush;
			expect(run).toThrow(error);
			expect(wrapped.pending()).toBe(true);
			expect(vi.getTimerCount()).toBe(1);
			expect(wrapped(5)).toBe(1);
			vi.runAllTimers();
			expect(wrapped.flush()).toBe(5);
		} finally {
			vi.useRealTimers();
		}
	},
);

it.each(["pending", "active"] as const)(
	"debounce drops a zero-delay burst on abort with stopped propagation (%s call)",
	(state) => {
		vi.useFakeTimers();
		try {
			const controller = new AbortController();
			controller.signal.addEventListener("abort", (event) => {
				event.stopImmediatePropagation();
			});
			const fn = vi.fn((value: number): number => {
				if (value === 2) {
					expect(wrapped(3)).toBe(1);
					controller.abort();
					expect(vi.getTimerCount()).toBe(0);
					expect(wrapped.flush()).toBe(1);
				}
				return value;
			});
			const wrapped = debounce(fn, 0, {
				maxWait: 0,
				signal: controller.signal,
			});

			wrapped(1);
			expect(wrapped.flush()).toBe(1);
			wrapped(2);
			if (state === "active") vi.runAllTimers();
			else controller.abort();

			expect(vi.getTimerCount()).toBe(0);
			expect(wrapped.pending()).toBe(false);
			const lastResult = state === "active" ? 2 : 1;
			expect(wrapped.flush()).toBe(lastResult);
			wrapped.cancel();
			expect(wrapped(4)).toBe(lastResult);
			expect(vi.getTimerCount()).toBe(0);
			expect(fn.mock.calls).toEqual(state === "active" ? [[1], [2]] : [[1]]);
		} finally {
			vi.useRealTimers();
		}
	},
);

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
