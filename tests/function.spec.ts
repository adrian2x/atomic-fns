import {
	afterEach,
	beforeEach,
	describe,
	expect,
	expectTypeOf,
	it,
	vi,
} from "vitest";
import {
	compose,
	type Curried,
	curry,
	type DebounceOptions,
	type Debounced,
	debounce,
	flow,
	type LooseFunction,
	type MemoizeCache,
	type Memoized,
	memoize,
	once,
	type ThrottleOptions,
	throttle,
} from "../src/function/index.ts";

function useFakeClock() {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});
}

const recorder = <T>(): { seen: T[]; fn: (x: T) => T } => {
	const seen: T[] = [];
	return {
		seen,
		fn: (x) => {
			seen.push(x);
			return x;
		},
	};
};

function windowTests(wrap: typeof debounce) {
	useFakeClock();
	it("flush invokes the latest call with its receiver", () => {
		const wrapped = wrap(
			function (this: { base: number }, n: number) {
				return this.base + n;
			},
			10,
			{ leading: true },
		);
		expect(wrapped.call({ base: 2 }, 3)).toBe(5);
		wrapped.call({ base: 3 }, 1);
		expect(wrapped.flush()).toBe(4);
	});
	it("cancel inside fn lets a reentrant call start fresh", () => {
		const seen: number[] = [];
		const wrapped = wrap(
			(value: number) => {
				seen.push(value);
				if (value === 1) {
					wrapped.cancel();
					wrapped(2);
				}
			},
			50,
			{ leading: true },
		);

		wrapped(1);

		expect(seen).toStrictEqual([1, 2]);
		expect(wrapped.pending()).toBe(false);
	});

	it.each([false, true])(
		"defers a reentrant call only with trailing=%s",
		(trailing) => {
			const seen: number[] = [];
			const wrapped = wrap(
				(value: number) => {
					seen.push(value);
					if (value === 1) {
						vi.advanceTimersByTime(11);
						wrapped(2);
					}
				},
				10,
				{ leading: true, trailing },
			);
			wrapped(1);
			expect(seen).toStrictEqual([1]);
			expect(wrapped.pending()).toBe(trailing);
			vi.runAllTimers();
			expect(seen).toStrictEqual(trailing ? [1, 2] : [1]);
			expect(wrapped.pending()).toBe(false);
		},
	);

	it.each([
		{ leading: false, trailing: false },
		{ leading: false, trailing: true },
		{ leading: true, trailing: false },
		{ leading: true, trailing: true },
	])("preserves both edges across zero and positive waits: %o", (options) => {
		for (const wait of [0, 50]) {
			const { seen, fn } = recorder<number>();
			const wrapped = wrap(fn, wait, options);

			wrapped(1);
			wrapped(2);
			expect(seen).toStrictEqual(options.leading ? [1] : []);
			expect(wrapped.pending()).toBe(options.trailing);
			vi.advanceTimersByTime(wait);
			expect(seen).toStrictEqual([
				...(options.leading ? [1] : []),
				...(options.trailing ? [2] : []),
			]);
			expect(wrapped.pending()).toBe(false);
			wrapped.cancel();
		}
	});

	it("a leading throw suppresses calls until the window expires", () => {
		const seen: number[] = [];
		const wrapped = wrap(
			(value: number) => {
				seen.push(value);
				if (value === 1) throw new Error("boom");
				return value;
			},
			50,
			{ leading: true, trailing: false },
		);

		expect(() => wrapped(1)).toThrowError(new Error("boom"));
		vi.advanceTimersByTime(25);
		expect(wrapped(2)).toBeUndefined();
		expect(seen).toStrictEqual([1]);
		vi.advanceTimersByTime(50);

		expect(wrapped(3)).toBe(3);
		expect(seen).toStrictEqual([1, 3]);
	});
}

describe("debounce windows", () => windowTests(debounce));
describe("throttle windows", () => windowTests(throttle));

describe("debounce", () => {
	useFakeClock();

	it.each([
		{ wait: 0, maxWait: 0 },
		{ wait: null, maxWait: -1 },
	])(
		"runs one zero-delay trailing call at the first deadline (wait $wait, maxWait $maxWait)",
		({ wait, maxWait }) => {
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
			setTimeout(() => order.push("intervening"), 0);
			expect(wrapped.call({ name: "latest" }, 2)).toBeUndefined();
			expect(wrapped.pending()).toBe(true);

			vi.advanceTimersByTime(0);
			expect(order).toEqual(["latest:2", "intervening"]);
			expect(wrapped.pending()).toBe(false);
			expect(wrapped.flush()).toBe(2);
		},
	);

	it("keeps the leading call when both delays are zero", () => {
		const fn = vi.fn((value: number) => value);
		const wrapped = debounce(fn, 0, { maxWait: 0, leading: true });

		expect(wrapped(1)).toBe(1);
		expect(wrapped(2)).toBe(1);
		vi.runAllTimers();
		expect(fn.mock.calls).toEqual([[1], [2]]);
	});

	it("cancels, reuses and flushes a zero-delay burst", () => {
		const fn = vi.fn((value: number) => value);
		const wrapped = debounce(fn, 0, { maxWait: 0 });

		wrapped(1);
		wrapped(2);
		wrapped.cancel();
		expect(wrapped.pending()).toBe(false);
		wrapped(3);
		expect(wrapped.flush()).toBe(3);
		expect(wrapped.pending()).toBe(false);
		vi.runAllTimers();
		expect(fn.mock.calls).toEqual([[3]]);
	});

	it.each([0, 50])(
		"a leading throw leaves the debounce window open at wait %i",
		(wait) => {
			const seen: number[] = [];
			const d = debounce(
				(value: number) => {
					seen.push(value);
					throw new Error("boom");
				},
				wait,
				{ leading: true, trailing: false },
			);

			expect(() => d(1)).toThrowError(new Error("boom"));
			d(2);
			expect(seen).toStrictEqual([1]);
			d.cancel();
			expect(() => d(3)).toThrowError(new Error("boom"));
			expect(seen).toStrictEqual([1, 3]);
			d.cancel();
		},
	);

	it.each([0, 50])(
		"a reentrant leading debounce call waits at wait %i",
		(wait) => {
			const seen: number[] = [];
			const d = debounce(
				(value: number) => {
					seen.push(value);
					if (value === 1) d(2);
				},
				wait,
				{ leading: true, maxWait: 100 },
			);

			d(1);
			expect(seen).toStrictEqual([1]);
			expect(d.pending()).toBe(true);
			vi.advanceTimersByTime(wait);

			expect(seen).toStrictEqual([1, 2]);
			expect(d.pending()).toBe(false);
		},
	);

	it("debounce trailing uses latest args", () => {
		const { seen, fn } = recorder<string>();
		const d = debounce(fn, 50);
		d("a");
		vi.advanceTimersByTime(10);
		d("b");
		vi.advanceTimersByTime(50);
		expect(seen).toEqual(["b"]);
	});

	it("debounce maxWait fires once with the latest args", () => {
		const { seen, fn } = recorder<string>();
		const d = debounce(fn, 50, { maxWait: 60 });
		d("a");
		vi.advanceTimersByTime(40);
		d("b");
		vi.advanceTimersByTime(19);
		expect(seen).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(seen).toEqual(["b"]);
		expect(d.pending()).toBe(false);
		vi.advanceTimersByTime(100);
		expect(seen).toStrictEqual(["b"]);
	});

	it("debounce maxWait window restarts after the trailing call", () => {
		const { seen, fn } = recorder<number>();
		const d = debounce(fn, 50, { maxWait: 100 });
		d(0);
		vi.advanceTimersByTime(50);
		expect(seen).toEqual([0]);
		vi.advanceTimersByTime(10);
		for (const t of [60, 90, 120, 150]) {
			d(t);
			vi.advanceTimersByTime(t === 150 ? 9 : 30);
		}
		expect(seen).toEqual([0]);
		vi.advanceTimersByTime(1);
		expect(seen).toEqual([0, 150]);
	});

	it("debounce maxWait below wait is raised to wait", () => {
		const { seen, fn } = recorder<string>();
		const d = debounce(fn, 50, { maxWait: 10 });
		d("a");
		d("b");
		vi.advanceTimersByTime(10);
		expect(seen).toEqual([]);
		vi.advanceTimersByTime(40);
		expect(seen).toEqual(["b"]);
	});

	it("debounce cancel prevents the pending call", () => {
		const { seen, fn } = recorder<number>();
		const d = debounce(fn, 50);
		d(1);
		d.cancel();
		expect(d.pending()).toBe(false);
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([]);
	});

	it("debounce flush invokes pending now", () => {
		const seen: number[] = [];
		const d = debounce((x: number) => {
			seen.push(x);
			return x * 2;
		}, 50);
		d(3);
		expect(d.flush()).toBe(6);
		expect(seen).toEqual([3]);
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([3]);
	});

	it("debounce flush ends the burst", () => {
		const { seen, fn } = recorder<number>();
		const d = debounce(fn, 50, { leading: true });
		d(1);
		d(2);
		expect(d.flush()).toBe(2);
		expect(d(3)).toBe(3);
		expect(seen).toEqual([1, 2, 3]);
	});

	it("debounce flush with nothing pending returns last result", () => {
		const d = debounce((x: number) => x * 2, 50);
		d(4);
		vi.advanceTimersByTime(50);
		expect(d.flush()).toBe(8);
		expect(d.flush()).toBe(8);
	});

	it("debounce returns last result on intermediate calls", () => {
		const d = debounce((x: number) => x + 1, 50);
		expect(d(1)).toBeUndefined();
		vi.advanceTimersByTime(50);
		expect(d(2)).toBe(2);
		vi.advanceTimersByTime(50);
		expect(d(3)).toBe(3);
	});

	it("debounce leading fires on the first call of a burst", () => {
		const { seen, fn } = recorder<number>();
		const d = debounce(fn, 50, { leading: true });
		expect(d(1)).toBe(1);
		expect(seen).toEqual([1]);
		vi.advanceTimersByTime(50);
		expect(seen).toEqual([1]);
	});

	it("debounce leading with trailing also fires on the last call of a burst", () => {
		const { seen, fn } = recorder<number>();
		const d = debounce(fn, 50, { leading: true });
		d(1);
		d(2);
		d(3);
		vi.advanceTimersByTime(50);
		expect(seen).toEqual([1, 3]);
	});

	it("debounce trailing false drops the rest of the burst", () => {
		const { seen, fn } = recorder<number>();
		const d = debounce(fn, 50, { leading: true, trailing: false });
		d(1);
		d(2);
		expect(d.pending()).toBe(false);
		vi.advanceTimersByTime(50);
		expect(seen).toEqual([1]);
		expect(d.flush()).toBe(1);
		d(3);
		expect(seen).toEqual([1, 3]);
	});

	it("debounce flush does not run a call that trailing false drops", () => {
		const { seen, fn } = recorder<number>();
		const leadingOnly = debounce(fn, 50, { leading: true, trailing: false });
		leadingOnly(1);
		leadingOnly(2);
		expect(leadingOnly.flush()).toBe(1);
		expect(seen).toEqual([1]);
		const neither = debounce(fn, 50, { leading: false, trailing: false });
		neither(3);
		expect(neither.flush()).toBeUndefined();
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([1]);
	});

	it("debounce leading does not fire again when maxWait starts a new window", () => {
		const seen: number[][] = [];
		const d = debounce(
			(value: number) => seen.push([value, performance.now()]),
			30,
			{
				leading: true,
				maxWait: 50,
			},
		);
		const advanceAfterCall = [10.5, 9.5, 10, 10, 10, 10, 10, 10, 10, 10];
		for (const [index, advance] of advanceAfterCall.entries()) {
			d(index * 10);
			vi.advanceTimersByTime(advance);
		}
		expect(seen).toStrictEqual([
			[0, 0],
			[40, 50],
			[90, 100],
		]);
	});

	it("debounce maxWait has no effect when trailing is false", () => {
		const { seen, fn } = recorder<number>();
		const d = debounce(fn, 30, { trailing: false, maxWait: 50 });
		d(1);
		vi.advanceTimersByTime(25);
		d(2);
		expect(d.pending()).toBe(false);
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([]);
		const leadingOnly = debounce(fn, 30, {
			leading: true,
			trailing: false,
			maxWait: 50,
		});
		for (let t = 0; t < 100; t += 10) {
			leadingOnly(t);
			expect(leadingOnly.pending()).toBe(false);
			vi.advanceTimersByTime(10);
		}
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([0]);
	});

	it("debounce pending is true while a call is held and false once it runs", () => {
		const { fn } = recorder<number>();
		const d = debounce(fn, 50);
		expect(d.pending()).toBe(false);
		d(1);
		expect(d.pending()).toBe(true);
		vi.advanceTimersByTime(50);
		expect(d.pending()).toBe(false);
	});

	it("debounce holds a call made from inside fn for the next burst", () => {
		const seen: number[] = [];
		const d = debounce((x: number) => {
			seen.push(x);
			if (x === 1) d(2);
		}, 50);
		d(1);
		vi.advanceTimersByTime(50);
		expect(seen).toEqual([1]);
		expect(d.pending()).toBe(true);
		vi.advanceTimersByTime(50);
		expect(seen).toEqual([1, 2]);
	});

	it("debounce does not run a call again after fn throws", () => {
		let calls = 0;
		const d = debounce(() => {
			calls++;
			throw new Error("boom");
		}, 50);
		d();
		expect(() => d.flush()).toThrow("boom");
		expect(d.pending()).toBe(false);
		expect(d.flush()).toBeUndefined();
		expect(calls).toBe(1);
	});

	it("debounce rejects a non-number wait or maxWait with TypeError", () => {
		const { fn } = recorder<number>();
		expect(() => debounce(fn, "100" as never)).toThrow(
			new TypeError("wait must be a number, got string"),
		);
		expect(() => debounce(fn, 10, { maxWait: "50" as never })).toThrow(
			new TypeError("maxWait must be a number, got string"),
		);
	});

	it("debounce rejects NaN, infinite and oversized waits with RangeError", () => {
		const { fn } = recorder<number>();
		for (const wait of [2 ** 31, 1e10, Infinity, -Infinity, NaN]) {
			expect(() => debounce(fn, wait)).toThrow(
				new RangeError("wait must be between 0 and 2147483647 ms"),
			);
		}
		for (const maxWait of [Infinity, NaN]) {
			expect(() => debounce(fn, 10, { maxWait })).toThrow(
				new RangeError("maxWait must be between 0 and 2147483647 ms"),
			);
		}
	});

	it.each([0, 2147483647])(
		"debounce invokes at the accepted wait boundary %i",
		(wait) => {
			const { seen, fn } = recorder<number>();
			const d = debounce(fn, wait);
			d(1);
			if (wait > 0) vi.advanceTimersByTime(wait - 1);
			expect(seen).toStrictEqual([]);
			vi.advanceTimersByTime(wait > 0 ? 1 : 0);
			expect(seen).toStrictEqual([1]);
		},
	);

	it("debounce invokes at the largest accepted maxWait boundary", () => {
		const { seen, fn } = recorder<number>();
		const d = debounce(fn, 2147483647, { maxWait: 2147483647 });
		d(1);
		vi.advanceTimersByTime(1);
		d(2);
		vi.advanceTimersByTime(2147483645);
		expect(seen).toStrictEqual([]);
		vi.advanceTimersByTime(1);
		expect(seen).toStrictEqual([2]);
		vi.advanceTimersByTime(1);
		expect(seen).toStrictEqual([2]);
	});

	it("debounce clamps a negative wait to 0", () => {
		const { seen, fn } = recorder<string>();
		expect(() => debounce(fn, 10, { maxWait: -5 })).not.toThrow();
		const d = debounce(fn, -1);
		d("a");
		vi.advanceTimersByTime(0);
		expect(seen).toEqual(["a"]);
	});

	it("debounce treats a null maxWait as absent", () => {
		const { seen, fn } = recorder<string>();
		const d = debounce(fn, 50, { maxWait: null });
		d("a");
		vi.advanceTimersByTime(40);
		d("b");
		vi.advanceTimersByTime(10);
		expect(seen).toStrictEqual([]);
		vi.advanceTimersByTime(39);
		expect(seen).toStrictEqual([]);
		vi.advanceTimersByTime(1);
		expect(seen).toStrictEqual(["b"]);
	});

	it("debounce keeps this", () => {
		const seen: number[] = [];
		const counter = {
			step: 2,
			save: debounce(function (this: { step: number }) {
				seen.push(this.step);
			}, 100),
		};
		counter.save();
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([2]);
	});

	it("debounce with maxWait passes the latest this", () => {
		const seen: string[] = [];
		const save = debounce(
			function (this: { name: string }) {
				seen.push(this.name);
			},
			100,
			{ maxWait: 150 },
		);
		const first = { name: "first", save };
		const second = { name: "second", save };
		first.save();
		vi.advanceTimersByTime(90);
		second.save();
		vi.advanceTimersByTime(60);
		expect(seen).toEqual(["second"]);
	});

	it("debounce types this from fn", () => {
		const step = debounce(function (this: { step: number }) {
			return this.step;
		}, 100);
		// @ts-expect-error fn needs a `this` of type { step: number }
		step();
		step.cancel();
	});

	it("debounce defaults the wait to 0 and reads null as absent", () => {
		const { seen, fn } = recorder<number>();
		debounce(fn)(1);
		debounce(fn, null)(2);
		expect(seen).toStrictEqual([]);
		vi.advanceTimersByTime(0);
		expect(seen).toStrictEqual([1, 2]);
	});
});

describe("throttle", () => {
	useFakeClock();

	it("throttle checks its wait", () => {
		const nop = (): undefined => undefined;
		expect(() => throttle(nop, NaN)).toThrowError(
			new RangeError("wait must be between 0 and 2147483647 ms"),
		);
	});

	it("throttle leading and trailing with latest args", () => {
		const seen: number[] = [];
		const t = throttle((x: number) => {
			seen.push(x);
			return x * 10;
		}, 40);
		expect(t(1)).toBe(10);
		vi.advanceTimersByTime(10.5);
		expect(t(2)).toBe(10);
		expect(t(3)).toBe(10);
		vi.advanceTimersByTime(28.5);
		expect(seen).toStrictEqual([1]);
		vi.advanceTimersByTime(1);
		expect(seen).toStrictEqual([1, 3]);
	});

	it("throttle wait 0: leading plus one trailing per macrotask", () => {
		const { seen, fn } = recorder();
		const t = throttle(fn, 0);
		t(1);
		t(2);
		t(3);
		expect(seen).toEqual([1]);
		vi.advanceTimersByTime(0);
		expect(seen).toEqual([1, 3]);
	});

	it("throttle cancel drops the trailing call and ends the window", () => {
		const { seen, fn } = recorder();
		const t = throttle(fn, 40);
		t(1);
		t(2);
		expect(seen).toEqual([1]);
		t.cancel();
		t(3);
		expect(t.pending()).toBe(false);
		expect(seen).toEqual([1, 3]);
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([1, 3]);
	});

	it("throttle flush invokes pending trailing once", () => {
		const seen: number[] = [];
		const t = throttle((x: number) => {
			seen.push(x);
			return x * 10;
		}, 40);
		expect(t(1)).toBe(10);
		t(2);
		t(3);
		expect(seen).toEqual([1]);
		expect(t.flush()).toBe(30);
		expect(seen).toEqual([1, 3]);
		expect(t.flush()).toBe(30);
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([1, 3]);
	});

	it.each([undefined, null])("throttle treats wait %s as 0", (wait) => {
		const { seen, fn } = recorder();
		const t = wait === undefined ? throttle(fn) : throttle(fn, wait);
		t(1);
		t(2);
		vi.advanceTimersByTime(0);
		expect(seen).toEqual([1, 2]);
	});

	it("a reentrant throttled call waits for the window", () => {
		const seen: number[] = [];
		const t = throttle((x: number): void => {
			seen.push(x);
			if (x < 3) t(x + 1);
		}, 100);
		t(1);
		expect(seen).toEqual([1]);
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([1, 2]);
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([1, 2, 3]);
	});

	it("a reentrant call from the trailing edge waits too", () => {
		const seen: number[] = [];
		const t = throttle((x: number): void => {
			seen.push(x);
			if (x === 2 && seen.length < 4) t(2);
		}, 100);
		t(1);
		t(2);
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([1, 2]);
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([1, 2, 2]);
	});

	it("throttle stays throttled when fn throws", () => {
		let calls = 0;
		const t = throttle(() => {
			calls++;
			throw new Error("boom");
		}, 100);
		expect(t).toThrow(/boom/);
		t();
		t();
		expect(calls).toBe(1);
		t.cancel();
	});

	it("a call right after throttle flush waits for the window", () => {
		const { seen, fn } = recorder();
		const t = throttle(fn, 100);
		t(1);
		t(2);
		expect(t.flush()).toBe(2);
		t(3);
		t(4);
		expect(seen).toEqual([1, 2]);
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([1, 2, 4]);
	});

	it("throttle flush restarts the window from the flush", () => {
		const { seen, fn } = recorder();
		const t = throttle(fn, 100);
		t(1);
		vi.advanceTimersByTime(60);
		t(2);
		t.flush();
		vi.advanceTimersByTime(50);
		t(3);
		expect(seen).toEqual([1, 2]);
		vi.advanceTimersByTime(60);
		expect(seen).toEqual([1, 2, 3]);
	});

	it("throttle trailing false drops calls inside the window", () => {
		const { seen, fn } = recorder();
		const t = throttle(fn, 100, { trailing: false });
		t(1);
		t(2);
		vi.advanceTimersByTime(300);
		expect(seen).toEqual([1]);
		t(3);
		expect(seen).toEqual([1, 3]);
	});

	it("throttle trailing false opens a new window exactly at the deadline", () => {
		const { seen, fn } = recorder();
		const t = throttle(fn, 100, { trailing: false });
		t(1);
		vi.advanceTimersByTime(99);
		t(2);
		expect(seen).toEqual([1]);
		vi.advanceTimersByTime(1);
		t(3);
		expect(seen).toEqual([1, 3]);
	});

	it("throttle leading false waits for the end of the window", () => {
		const { seen, fn } = recorder();
		const t = throttle(fn, 100, { leading: false });
		expect(t(1)).toBeUndefined();
		t(2);
		expect(seen).toEqual([]);
		vi.advanceTimersByTime(100);
		expect(seen).toEqual([2]);
	});

	it("throttle keeps this", () => {
		const seen: number[] = [];
		const counter = {
			step: 2,
			save: throttle(function (this: { step: number }) {
				seen.push(this.step);
			}, 100),
		};
		counter.save();
		expect(seen).toEqual([2]);
	});

	it("throttle types this from fn", () => {
		const step = throttle(
			function (this: { step: number }) {
				return this.step;
			},
			100,
			{ leading: false },
		);
		// @ts-expect-error fn needs a `this` of type { step: number }
		step();
		step.cancel();
	});

	it("throttle pending reports a trailing call", () => {
		const { seen, fn } = recorder();
		const t = throttle(fn, 100);
		t(1);
		expect(t.pending()).toBe(false);
		t(2);
		expect(t.pending()).toBe(true);
		vi.advanceTimersByTime(100);
		expect(t.pending()).toBe(false);
		expect(seen).toEqual([1, 2]);
	});
});

describe("debounce and throttle signal", () => {
	useFakeClock();

	const wrappers: [string, typeof throttle][] = [
		["debounce", debounce],
		["throttle", throttle],
	];

	it.each(wrappers)(
		"%s drops pending calls and stays disabled after abort",
		(_, wrap) => {
			const seen: number[] = [];
			const controller = new AbortController();
			const wrapped = wrap(
				(x: number) => {
					seen.push(x);
					return x;
				},
				40,
				{ leading: false, signal: controller.signal },
			);
			wrapped(1);
			expect(wrapped.pending()).toBe(true);
			controller.abort();
			expect(wrapped.pending()).toBe(false);
			expect(vi.getTimerCount()).toBe(0);
			expect(wrapped(2)).toBeUndefined();
			expect(wrapped.flush()).toBeUndefined();
			vi.advanceTimersByTime(100);
			expect(seen).toStrictEqual([]);
			expect(vi.getTimerCount()).toBe(0);
		},
	);

	it.each(wrappers)("%s keeps the last result after abort", (_, wrap) => {
		const controller = new AbortController();
		const wrapped = wrap((x: number) => x * 10, 40, {
			leading: true,
			signal: controller.signal,
		});
		expect(wrapped(1)).toBe(10);
		controller.abort();
		expect(wrapped(2)).toBe(10);
		expect(wrapped.flush()).toBe(10);
	});

	it.each(wrappers)("%s never runs with a pre-aborted signal", (_, wrap) => {
		const fn = vi.fn((x: number) => x);
		const wrapped = wrap(fn, 0, { leading: true, signal: AbortSignal.abort() });
		expect(wrapped(1)).toBeUndefined();
		expect(wrapped.pending()).toBe(false);
		expect(vi.getTimerCount()).toBe(0);
		vi.runAllTimers();
		expect(fn).not.toHaveBeenCalled();
	});

	it.each(wrappers)(
		"%s without a signal keeps working after cancel",
		(_, wrap) => {
			const fn = vi.fn((x: number) => x);
			const wrapped = wrap(fn, 40, { leading: false, signal: undefined });
			wrapped(1);
			wrapped.cancel();
			wrapped(2);
			vi.advanceTimersByTime(40);
			expect(fn.mock.calls).toStrictEqual([[2]]);
		},
	);

	it.each(wrappers)("%s keeps the receiver with a signal", (_, wrap) => {
		const seen: unknown[] = [];
		const target = {
			value: 7,
			run: wrap(
				function (this: { value: number }) {
					seen.push(this.value);
				},
				40,
				{ leading: false, signal: new AbortController().signal },
			),
		};
		target.run();
		vi.advanceTimersByTime(40);
		expect(seen).toStrictEqual([7]);
	});

	it.each(wrappers)("%s keeps .length at 3", (_, wrap) => {
		expect(wrap.length).toBe(3);
	});

	it.each(wrappers)("%s reads the signal from options", (_, wrap) => {
		const fn = vi.fn((x: number) => x);
		const options = { leading: false, signal: AbortSignal.abort(), extra: 1 };
		const wrapped = wrap(fn, 40, options);
		wrapped(1);
		vi.advanceTimersByTime(40);
		expect(fn).not.toHaveBeenCalled();
	});

	it.each(wrappers)(
		"%s ignores a fourth argument, including null",
		(_, wrap) => {
			const fn = vi.fn((x: number) => x);
			const call = wrap as (...args: unknown[]) => Debounced<typeof fn>;
			for (const extra of [AbortSignal.abort(), null, 1]) {
				const wrapped = call(fn, 40, { leading: false }, extra);
				wrapped(1);
				vi.advanceTimersByTime(40);
			}
			expect(fn.mock.calls).toStrictEqual([[1], [1], [1]]);
		},
	);

	it.each(wrappers)("%s treats a null signal as absent", (_, wrap) => {
		const fn = vi.fn((x: number) => x);
		const options = { signal: null } as unknown as DebounceOptions;
		const wrapped = wrap(fn, 40, { leading: false, ...options });
		wrapped(1);
		vi.advanceTimersByTime(40);
		expect(fn.mock.calls).toStrictEqual([[1]]);
	});

	it.each(wrappers)(
		"%s rejects a signal that is not an AbortSignal",
		(_, wrap) => {
			const nop = (): undefined => undefined;
			const fake = { aborted: false } as unknown as AbortSignal;
			expect(() => wrap(nop, 40, { signal: fake })).toThrowError(
				new TypeError("signal must be an AbortSignal"),
			);
		},
	);

	it.each(wrappers)(
		"%s aborts when an earlier listener stops propagation",
		(_, wrap) => {
			const fn = vi.fn((x: number) => x);
			const controller = new AbortController();
			controller.signal.addEventListener("abort", (event) => {
				event.stopImmediatePropagation();
			});
			const wrapped = wrap(fn, 40, {
				leading: false,
				signal: controller.signal,
			});
			wrapped(1);
			controller.abort();
			expect(wrapped.pending()).toBe(false);
			expect(vi.getTimerCount()).toBe(0);
			vi.advanceTimersByTime(100);
			expect(fn).not.toHaveBeenCalled();
		},
	);

	it.each(wrappers)(
		"%s reports aborted inside an abort listener registered before it",
		(_, wrap) => {
			const fn = vi.fn((x: number) => x);
			const controller = new AbortController();
			const inListener: unknown[] = [];
			controller.signal.addEventListener("abort", () => {
				inListener.push(wrapped.pending(), wrapped.flush());
			});
			const wrapped = wrap(fn, 40, {
				leading: false,
				signal: controller.signal,
			});
			wrapped(1);
			controller.abort();
			expect(inListener).toStrictEqual([false, undefined]);
			vi.advanceTimersByTime(100);
			expect(fn).not.toHaveBeenCalled();
		},
	);

	it.each(wrappers)(
		"%s listens for abort only while a call is pending",
		(_, wrap) => {
			const add = vi.spyOn(EventTarget.prototype, "addEventListener");
			const remove = vi.spyOn(EventTarget.prototype, "removeEventListener");
			try {
				const wrapped = wrap((x: number) => x, 40, {
					leading: false,
					signal: new AbortController().signal,
				});
				expect(add).not.toHaveBeenCalled();
				wrapped(1);
				expect(add).toHaveBeenCalledTimes(1);
				vi.advanceTimersByTime(40);
				expect(remove).toHaveBeenCalledTimes(1);
				wrapped(2);
				wrapped.cancel();
				expect(add).toHaveBeenCalledTimes(2);
				expect(remove).toHaveBeenCalledTimes(2);
			} finally {
				add.mockRestore();
				remove.mockRestore();
			}
		},
	);

	it.each(wrappers)(
		"%s rejects an object that only inherits from AbortSignal",
		(_, wrap) => {
			const fake = Object.create(AbortSignal.prototype) as AbortSignal;
			expect(() =>
				wrap((): undefined => undefined, 40, { signal: fake }),
			).toThrowError(new TypeError("signal must be an AbortSignal"));
		},
	);

	it("types keep the 2.1 arity and add the signal option", () => {
		const nop = (x: number): string => String(x);
		expectTypeOf(debounce(nop)).toEqualTypeOf<Debounced<typeof nop>>();
		expectTypeOf(
			debounce(nop, 1, { maxWait: 2, signal: new AbortController().signal }),
		).toEqualTypeOf<Debounced<typeof nop>>();
		expectTypeOf(
			throttle(nop, 1, { signal: new AbortController().signal }),
		).toEqualTypeOf<Debounced<typeof nop>>();
		expectTypeOf<keyof DebounceOptions>().toEqualTypeOf<
			"leading" | "trailing" | "maxWait" | "signal"
		>();
		expectTypeOf<keyof ThrottleOptions>().toEqualTypeOf<
			"leading" | "trailing" | "signal"
		>();
		expectTypeOf<Parameters<typeof debounce>>().toEqualTypeOf<
			[
				fn: (...args: never[]) => unknown,
				wait?: number | null,
				options?: DebounceOptions,
			]
		>();
		expectTypeOf<Parameters<typeof throttle>>().toEqualTypeOf<
			[
				fn: (...args: never[]) => unknown,
				wait?: number | null,
				options?: ThrottleOptions,
			]
		>();
	});
});

describe("curry", () => {
	it("curry accumulates until arity then applies", () => {
		const add = (a: number, b: number, c: number) => a + b + c;
		const curried = curry(add);
		expect(curried(1)(2)(3)).toBe(6);
		expect(curried(1, 2)(3)).toBe(6);
		expect(curried(1)(2, 3)).toBe(6);
		expect(curried(1, 2, 3)).toBe(6);
	});

	it("curry types each partial application and the result", () => {
		const curried = curry((a: number, b: string, c: boolean) => `${a}${b}${c}`);
		expectTypeOf(curried).toEqualTypeOf<
			Curried<[a: number, b: string, c: boolean], string>
		>();
		expectTypeOf(curried(1)("x")(true)).toEqualTypeOf<string>();
		expectTypeOf(curried(1, "x")(true)).toEqualTypeOf<string>();
		expectTypeOf(curried(1, "x", true)).toEqualTypeOf<string>();
		expectTypeOf(curried(1)).toEqualTypeOf<
			Curried<[b: string, c: boolean], string>
		>();
		expectTypeOf(
			curry((a: number, b?: number) => a + (b ?? 0))(1),
		).toEqualTypeOf<number>();
		expectTypeOf(curry(() => 1)()).toEqualTypeOf<number>();
		const misuses = [
			// @ts-expect-error a wrong argument type is rejected
			() => curried("1", "x", true),
			// @ts-expect-error the result is not callable once every parameter is given
			() => curried(1)("x")(true)(0),
		];
		expectTypeOf(misuses).toBeArray();
	});

	it("curry partial applications can be reused", () => {
		const curried = curry((a: number, b: number, c: number) => a + b + c);
		const inc = curried(1);
		expect(inc(2)(3)).toBe(6);
		expect(inc(10)(20)).toBe(31);
		const incTwice = inc(2);
		expect(incTwice(3)).toBe(6);
		expect(incTwice(4)).toBe(7);
	});

	it("curry uses the latest this and an explicit arity", () => {
		const curried = curry(function (
			this: { n: number } | undefined,
			a: number,
			b: number,
		) {
			return [this?.n, a, b];
		});
		const host = { n: 1, finish: curried(2) };
		expect(host.finish(3)).toEqual([1, 2, 3]);
		const variadic = curry((...args: number[]) => args, 2);
		expectTypeOf(variadic).toEqualTypeOf<LooseFunction>();
		expect(variadic(1)(2)).toEqual([1, 2]);
		expect(curry((a: number) => a, 0)()).toBeUndefined();
	});
});

describe("flow and compose", () => {
	it("flow applies left to right", () => {
		const add1 = (x: number) => x + 1;
		const mul2 = (x: number) => x * 2;
		expect(flow(add1, mul2)(3)).toBe(8);
		expect(flow(mul2, add1)(3)).toBe(7);
	});

	it("flow forwards all arguments to the first function", () => {
		expect(
			flow(
				(a: number, b: number) => a + b,
				(x: number) => x * 2,
			)(1, 2),
		).toBe(6);
	});

	it("flow and compose run every function with the caller this", () => {
		const obj = { a: 1, b: 10 };
		function first(this: typeof obj) {
			return this.a;
		}
		function second(this: typeof obj, x: number) {
			return x + this.b;
		}
		expect(flow(first, second).call(obj)).toBe(11);
		expect(compose(second, first).call(obj)).toBe(11);
	});

	it("flow chains argument and return types", () => {
		expectTypeOf(
			flow(
				(a: number, b: string) => a + b.length,
				(n: number) => String(n),
			),
		).toEqualTypeOf<(a: number, b: string) => string>();
	});

	it("compose applies right to left", () => {
		const add1 = (x: number) => x + 1;
		const mul2 = (x: number) => x * 2;
		expect(compose(add1, mul2)(3)).toBe(7);
		expect(compose(mul2, add1)(3)).toBe(8);
	});

	it("compose does not reverse an array passed to it", () => {
		const add1 = (x: number) => x + 1;
		const mul2 = (x: number) => x * 2;
		const fns = [add1, mul2];
		expect(compose(fns)(3)).toBe(7);
		expect(fns).toEqual([add1, mul2]);
	});

	it("compose chains argument and return types", () => {
		expectTypeOf(
			compose(
				(n: number) => String(n),
				(a: number, b: string) => a + b.length,
			),
		).toEqualTypeOf<(a: number, b: string) => string>();
		expectTypeOf(
			compose(
				(n: number) => n * 2,
				(s: string) => s.length,
			),
		).toEqualTypeOf<(s: string) => number>();
	});

	it("flow and compose return the first argument when empty", () => {
		expect(flow()(1)).toBe(1);
		expect(compose()(1)).toBe(1);
	});

	it("flow and compose flatten arrays one level", () => {
		const add1 = (x: number) => x + 1;
		const mul2 = (x: number) => x * 2;
		expect(flow([add1, mul2])(1)).toBe(4);
		expect(compose([add1, mul2])(1)).toBe(3);
		expect(compose([add1], mul2)(1)).toBe(3);
	});

	it("flow and compose refuse holes in a nested array", () => {
		const add1 = (x: number) => x + 1;
		const sparse = new Array<(x: number) => number>(3);
		sparse[0] = add1;
		sparse[2] = add1;
		expect(() => flow(sparse)).toThrow(TypeError);
		expect(() => compose(sparse)).toThrow(TypeError);
		expect(() => flow(new Array<(x: number) => number>(2))).toThrow(TypeError);
	});

	it("flow chains any number of functions of one type", () => {
		const steps = [
			(x: number) => x + 1,
			(x: number) => x * 2,
			(x: number) => x - 3,
		];
		expect(flow(...steps)(2)).toBe(3);
	});
});

describe("memoize", () => {
	type Call = [key?: unknown, ...args: unknown[]];
	const symbol = Symbol("invoice");
	it.each<[string, Call, Call, Call]>([
		["types of primitive keys", [1], [1], ["1"]],
		["bigints", [1n], [1n], [1]],
		["NaN", [Number.NaN], [Number.NaN], [Number.POSITIVE_INFINITY]],
		["signed zero", [-0], [0], [1]],
		["omitted first arguments", [], [undefined], [null]],
		["only the first argument", [1, "draft"], [1, "paid"], [2, "draft"]],
		["symbol identity", [symbol], [symbol], [Symbol("invoice")]],
	])("keys by %s", (_, first, sameKey, otherKey) => {
		const memoized = memoize((...args: Call) => ({ args }));
		const result = memoized(...first);
		expect(result.args).toEqual(first);
		expect(memoized(...sameKey)).toBe(result);

		const other = memoized(...otherKey);
		expect(other).not.toBe(result);
		expect(other.args).toEqual(otherKey);
		expect(memoized(...otherKey)).toBe(other);
		expect(memoized(...first)).toBe(result);
	});

	it.each<[string, () => unknown]>([
		["record", () => ({ id: 1 })],
		["function", () => () => "invoice"],
	])("keys a %s by identity", (_, create) => {
		const memoized = memoize((key: unknown) => ({ key }));
		const key = create();
		const first = memoized(key);
		expect(memoized(key)).toBe(first);
		expect(memoized(create())).not.toBe(first);
	});

	it("keeps a cached undefined result after the underlying value changes", () => {
		const titles = new Map<number, string>();
		const title = memoize((id: number) => titles.get(id));
		expect(title(1)).toBeUndefined();
		expect(title.cache.has(1)).toBe(true);
		titles.set(1, "Draft");
		expect(title(1)).toBeUndefined();
		title.cache.delete(1);
		expect(title(1)).toBe("Draft");
	});

	type Shop = { fee: number };
	function quote(this: Shop, units: number, rate: number): number {
		return this.fee + units * rate;
	}
	function quoteKey(this: Shop, units: number, rate: number): string {
		return `${this.fee}:${units}:${rate}`;
	}
	const firstArgumentResults = [16, 16, 16, 21];
	it.each([
		{ mode: "default", resolver: undefined, expected: firstArgumentResults },
		{
			mode: "null resolver",
			resolver: null as never,
			expected: firstArgumentResults,
		},
		{ mode: "resolver", resolver: quoteKey, expected: [16, 18, 19, 21] },
	])(
		"forwards the receiver and arguments in $mode mode",
		({ resolver, expected }) => {
			const memoized = memoize(quote, resolver);
			const shop = { fee: 10 };
			expect([
				memoized.call(shop, 2, 3),
				memoized.call(shop, 2, 4),
				memoized.call({ fee: 13 }, 2, 3),
				memoized.call({ fee: 12 }, 3, 3),
			]).toEqual(expected);
		},
	);

	it("shares results across arguments that resolve to the same reference", () => {
		const domestic = { currency: "EUR" };
		const international = { currency: "EUR" };
		const requested: number[] = [];
		const memoized = memoize(
			(id: number) => {
				requested.push(id);
				return { id };
			},
			(id) => (id < 100 ? domestic : international),
		);
		const first = memoized(42);
		expect(first).toEqual({ id: 42 });
		expect(memoized(43)).toBe(first);
		expect(memoized(100)).toEqual({ id: 100 });
		expect(memoized.cache.get(domestic)).toBe(first);
		expect(requested).toEqual([42, 100]);
	});

	it.each(["function", "resolver"])(
		"propagates a %s throw without caching it",
		(source) => {
			let ready = false;
			const requested: number[] = [];
			const memoized = memoize(
				(id: number) => {
					if (source === "function" && !ready)
						throw new RangeError("invoice unavailable");
					requested.push(id);
					return { id };
				},
				(id) => {
					if (source === "resolver" && !ready)
						throw new RangeError("key unavailable");
					return id;
				},
			);
			expect(() => memoized(1)).toThrow(RangeError);
			expect(memoized.cache.has(1)).toBe(false);
			expect(requested).toEqual([]);
			ready = true;
			const invoice = memoized(1);
			expect(invoice).toEqual({ id: 1 });
			expect(memoized(1)).toBe(invoice);
		},
	);

	type Invoice = { id: number };
	it("shares the original promise while a result is pending", async () => {
		const pending = Promise.withResolvers<void>();
		let original: Promise<Invoice> | undefined;
		const memoized = memoize((id: number) => {
			original = pending.promise.then(() => ({ id }));
			return original;
		});
		const first = memoized(1);
		expect(first).toBe(original);
		expect(memoized(1)).toBe(first);
		pending.resolve();
		await expect(first).resolves.toEqual({ id: 1 });
	});

	it("keeps a rejected promise cached until the caller deletes it", async () => {
		let attempts = 0;
		const memoized = memoize(async (id: number): Promise<Invoice> => {
			attempts++;
			if (attempts === 1) throw new RangeError("invoice unavailable");
			return { id };
		});
		const rejected = memoized(1);
		await expect(rejected).rejects.toThrow(RangeError);
		expect(memoized(1)).toBe(rejected);
		memoized.cache.delete(1);
		await expect(memoized(1)).resolves.toEqual({ id: 1 });
		expect(attempts).toBe(2);
	});

	function boundedCache(capacity: number): MemoizeCache<unknown, Invoice> {
		const entries = new Map<unknown, Invoice>();
		return {
			get: (key) => entries.get(key),
			set(key, value) {
				if (!this.has(key) && this.size === capacity)
					throw new RangeError("cache full");
				entries.set(key, value);
			},
			has: (key) => entries.has(key),
			delete: (key) => entries.delete(key),
			clear: () => entries.clear(),
			get size() {
				return entries.size;
			},
		};
	}

	it("uses entries in a replacement store and observes mutations", () => {
		const memoized = memoize((id: number) => ({ id }));
		const store = boundedCache(2);
		const original = memoized.cache;
		const first = memoized(1);
		const seeded = { id: 100 };
		store.set(1, seeded);
		memoized.cache = store;
		expect(memoized(1)).toBe(seeded);

		const second = memoized(2);
		expect(second).toEqual({ id: 2 });
		expect(store.get(2)).toBe(second);
		expect(original.get(1)).toBe(first);
		expect(original.has(2)).toBe(false);

		const updated = { id: 200 };
		store.set(2, updated);
		expect(memoized(2)).toBe(updated);
		store.delete(1);
		const refreshed = memoized(1);
		expect(refreshed).toEqual({ id: 1 });
		expect(refreshed).not.toBe(first);
		store.clear();
		expect(memoized(2)).toEqual({ id: 2 });
	});

	it.each(["has", "get"] as const)("propagates a store %s error", (method) => {
		const store = boundedCache(1);
		store.set(1, { id: 1 });
		store[method] = () => {
			throw new RangeError("cache unavailable");
		};
		const memoized = memoize((id: number) => ({ id }));
		memoized.cache = store;
		expect(() => memoized(1)).toThrow(RangeError);
	});

	it("propagates a store set error and retries after space is freed", () => {
		const memoized = memoize((id: number) => ({ id }));
		memoized.cache = boundedCache(1);
		const first = memoized(1);
		expect(() => memoized(2)).toThrow(RangeError);
		expect(memoized(1)).toBe(first);
		expect(memoized.cache.has(2)).toBe(false);
		memoized.cache.delete(1);
		expect(memoized(2)).toEqual({ id: 2 });
	});

	it("keeps the 2.x memoize types", () => {
		const memoized = memoize(quote);
		expectTypeOf(memoized).toEqualTypeOf<Memoized<typeof quote>>();
		expectTypeOf(memoized).thisParameter.toEqualTypeOf<Shop>();
		expectTypeOf(memoized).parameters.toEqualTypeOf<[number, number]>();
		expectTypeOf(memoized).returns.toEqualTypeOf<number>();
		expectTypeOf(memoized.cache).toEqualTypeOf<MemoizeCache<unknown, number>>();
		expectTypeOf<Parameters<typeof memoize<typeof quote>>>().toEqualTypeOf<
			[typeof quote, ((units: number, rate: number) => unknown)?]
		>();

		const unbound = memoize(
			(units: number) => units,
			function (this: Shop, units: number) {
				return this.fee + units;
			},
		);
		expect(unbound.call({ fee: 1 }, 2)).toBe(2);
		type Lookup = ((id: number) => string) | ((id: number) => number);
		const union = memoize<Lookup>((id: number) => id);
		expectTypeOf(union).returns.toEqualTypeOf<string | number>();
		expect(union(3)).toBe(3);
	});
});

describe("once", () => {
	it("once invokes only on the first call", () => {
		let calls = 0;
		const f = once((x: number) => {
			calls++;
			return x;
		});
		expect(f(1)).toBe(1);
		expect(f(2)).toBe(1);
		expect(f(3)).toBe(1);
		expect(calls).toBe(1);
	});

	it("once blocks a reentrant call", () => {
		let calls = 0;
		const reentrant: () => unknown = once(() => {
			calls++;
			return reentrant();
		});
		expect(reentrant()).toBeUndefined();
		expect(calls).toBe(1);
	});

	it("once does not retry after a throw", () => {
		let throws = 0;
		const failing = once(() => {
			throws++;
			throw new Error("boom");
		});
		expect(failing).toThrow(/boom/);
		expect(failing()).toBeUndefined();
		expect(throws).toBe(1);
	});

	it("once types the result as possibly undefined", () => {
		expectTypeOf(once((x: number) => x)).toEqualTypeOf<
			(x: number) => number | undefined
		>();
	});

	it("once keeps this", () => {
		const counter = {
			step: 2,
			first: once(function (this: { step: number }) {
				return this.step;
			}),
		};
		expect(counter.first()).toBe(2);
		expect(counter.first()).toBe(2);
	});
});

describe("wrappers", () => {
	it("reject a non-function at creation", () => {
		const notFunction = undefined as never;
		const cases: [wrap: () => unknown, message: string][] = [
			[() => curry(notFunction), "fn must be a function"],
			[() => memoize(notFunction), "fn must be a function"],
			[
				() => memoize((x: number) => x, 1 as never),
				"resolver must be a function",
			],
			[() => debounce(notFunction, 10), "fn must be a function"],
			[() => debounce("x" as never), "fn must be a function"],
			[() => throttle(notFunction, 10), "fn must be a function"],
			[() => throttle("x" as never), "fn must be a function"],
			[() => once(notFunction), "fn must be a function"],
			[() => flow(notFunction), "each argument must be a function"],
			[() => flow([notFunction]), "each argument must be a function"],
			[() => compose(notFunction), "each argument must be a function"],
		];
		for (const [wrap, message] of cases) {
			expect(wrap).toThrow(new TypeError(message));
		}
	});

	it("curry rejects an arity that is not a non-negative safe integer", () => {
		const add = (a: number, b: number) => a + b;
		for (const arity of [
			Number.NaN,
			Number.POSITIVE_INFINITY,
			1.5,
			-1,
			2 ** 53,
		]) {
			expect(() => curry(add, arity)).toThrow(RangeError);
		}
	});
});

it("infers heterogeneous flow and compose tuples and contextually types their stages", () => {
	const toText = (a: number, b: string) => a + b;
	const length = (s: string) => s.length;
	const forward = flow([
		toText,
		length,
		(n) => {
			expectTypeOf(n).toEqualTypeOf<number>();
			return n > 2;
		},
	]);
	const backward = compose([
		(n) => {
			expectTypeOf(n).toEqualTypeOf<number>();
			return n > 2;
		},
		length,
		toText,
	]);
	expectTypeOf(forward).toEqualTypeOf<(a: number, b: string) => boolean>();
	expectTypeOf(backward).toEqualTypeOf<(a: number, b: string) => boolean>();
	expect(forward(1, "23")).toBe(true);
	expect(backward(1, "2")).toBe(false);
	expectTypeOf(flow([toText, length])).toEqualTypeOf<
		(a: number, b: string) => number
	>();
	const fromRight = [length, toText] as const;
	expectTypeOf(compose(fromRight)).toEqualTypeOf<
		(a: number, b: string) => number
	>();
});

it("keeps the general parameter types of flow and compose", () => {
	type Stage = (value: unknown) => unknown;
	type Args = (Stage | readonly Stage[])[];
	expectTypeOf<Parameters<typeof flow>>().toEqualTypeOf<Args>();
	expectTypeOf<Parameters<typeof compose>>().toEqualTypeOf<Args>();
});

it("infers one-, four-, five- and six-stage flow and compose tuples", () => {
	const text = (value: number, suffix: string) => value + suffix;
	const length = (value: string) => value.length;
	const nonempty = (value: number) => value > 0;
	const label = (value: boolean) => ({ value });
	const flags = ({ value }: { value: boolean }) => [value];
	const count = (values: boolean[]) => BigInt(values.length);
	type Pipeline<T> = (value: number, suffix: string) => T;

	expectTypeOf(flow([text])).toEqualTypeOf<Pipeline<string>>();
	expectTypeOf(compose([text])).toEqualTypeOf<Pipeline<string>>();
	expectTypeOf(flow([text, length, nonempty, label])).toEqualTypeOf<
		Pipeline<{ value: boolean }>
	>();
	expectTypeOf(compose([label, nonempty, length, text])).toEqualTypeOf<
		Pipeline<{ value: boolean }>
	>();
	expectTypeOf(flow([text, length, nonempty, label, flags])).toEqualTypeOf<
		Pipeline<boolean[]>
	>();
	expectTypeOf(compose([flags, label, nonempty, length, text])).toEqualTypeOf<
		Pipeline<boolean[]>
	>();
	expectTypeOf(
		flow([text, length, nonempty, label, flags, count]),
	).toEqualTypeOf<Pipeline<bigint>>();
	expectTypeOf(
		compose([count, flags, label, nonempty, length, text]),
	).toEqualTypeOf<Pipeline<bigint>>();
});
