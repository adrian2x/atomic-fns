import {
	afterEach,
	beforeEach,
	describe,
	expect,
	expectTypeOf,
	it,
	vi,
} from "vitest";
import { type RetryOptions, retry } from "../src/async/index.ts";

function thenable<T>(promise: Promise<T>): PromiseLike<T> {
	// biome-ignore lint/suspicious/noThenProperty: Exercise the public PromiseLike contract.
	return { then: promise.then.bind(promise) };
}

describe("retry", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it("returns the first successful value unchanged", async () => {
		for (const value of [
			undefined,
			null,
			false,
			true,
			0,
			-0,
			NaN,
			Infinity,
			"",
			"🦊",
			0n,
			Symbol("result"),
			{},
			Object.create(null) as object,
			new URL("https://example.com"),
			[],
			[1],
			new Array<number>(1),
			new Uint8Array([1]),
			new ArrayBuffer(1),
			new Map(),
			new Set(),
			new Date(0),
			/ok/,
			() => "ok",
			[1].values(),
		]) {
			await expect(retry(() => value, null)).resolves.toBe(value);
		}
	});

	it.each<[string, RetryOptions, number[], number?]>([
		[
			"default backoff and cap",
			{ retries: 8, jitter: false },
			[0, 100, 300, 700, 1500, 3100, 6300, 12700, 22700],
		],
		[
			"fractional factor and explicit cap",
			{ minDelay: 20, factor: 1.5, maxDelay: 40, jitter: false },
			[0, 20, 50, 90],
		],
		[
			"constant backoff",
			{ minDelay: 10, factor: 1, jitter: false },
			[0, 10, 20],
		],
		[
			"default cap raised to the timer limit",
			{
				minDelay: 2 ** 31 - 1,
				retries: Number.MAX_SAFE_INTEGER,
				jitter: false,
			},
			[0, 2 ** 31 - 1, 2 * (2 ** 31 - 1)],
		],
		["default jitter at the lower endpoint", {}, [0, 50], 0],
		["explicit jitter at the midpoint", { jitter: true }, [0, 75], 0.5],
		["jitter rounded to the upper endpoint", {}, [0, 100], 1 - 2 ** -53],
	])("schedules %s", async (_, options, times, random) => {
		vi.spyOn(Math, "random").mockReturnValue(random ?? 0);
		const start = Date.now();
		const observed: number[] = [];
		const result = retry((attempt) => {
			observed.push(Date.now() - start);
			if (attempt === times.length) return Promise.resolve(attempt);
			if (attempt === 1) throw new RangeError("temporary");
			return Promise.reject(null);
		}, options);
		expectTypeOf(result).toEqualTypeOf<Promise<number>>();
		expect(observed).toEqual([0]);
		await Promise.all([
			expect(result).resolves.toBe(times.length),
			vi.runAllTimersAsync(),
		]);
		expect(observed).toEqual(times);
	});

	it("waits a timer turn at zero delay and keeps retrying with Infinity", async () => {
		const start = Date.now();
		const work = vi.fn((attempt: number) => {
			if (attempt <= 4) throw new Error("temporary");
			return "ready";
		});
		const result = retry(work, {
			retries: Infinity,
			minDelay: 0,
			maxDelay: 0,
			factor: 1e200,
		});
		await Promise.resolve();
		await Promise.resolve();
		expect(work.mock.calls).toEqual([[1]]);
		await Promise.all([
			expect(result).resolves.toBe("ready"),
			vi.runAllTimersAsync(),
		]);
		expect(work.mock.calls).toEqual([[1], [2], [3], [4], [5]]);
		expect(Date.now()).toBe(start);
	});

	it.each([
		[0, 1],
		[2, 3],
		[undefined, 4],
	] as const)(
		"rejects with the last work error with retries=%s",
		async (retries, attempts) => {
			const errors = [
				new TypeError("first"),
				null,
				new URIError("third"),
				undefined,
			];
			const work = vi.fn((attempt: number) => {
				throw errors[attempt - 1];
			});
			const policy = vi.fn(() => true);
			await Promise.all([
				expect(retry(work, { retries, shouldRetry: policy })).rejects.toBe(
					errors[attempts - 1],
				),
				vi.runAllTimersAsync(),
			]);
			expect(work.mock.calls).toEqual(
				Array.from({ length: attempts }, (_, i) => [i + 1]),
			);
			expect(policy.mock.calls).toEqual(
				errors.slice(0, attempts - 1).map((error, i) => [error, i + 1]),
			);
		},
	);

	it("awaits the retry policy before backoff and preserves the vetoed error", async () => {
		const allow = Promise.withResolvers<boolean>();
		const first = new Error("offline");
		const last = new RangeError("permanent");
		const work = vi.fn((attempt: number) => {
			if (attempt > 1) throw last;
			return thenable(Promise.reject(first));
		});
		const policy = vi.fn((_error: unknown, attempt: number) =>
			attempt === 1 ? allow.promise : thenable(Promise.resolve(false)),
		);
		const result = retry(work, {
			minDelay: 10,
			jitter: false,
			shouldRetry: policy,
		});
		const failure = expect(result).rejects.toBe(last);
		await vi.advanceTimersByTimeAsync(100);
		expect(policy.mock.calls).toEqual([[first, 1]]);
		expect(work.mock.calls).toEqual([[1]]);
		allow.resolve(true);
		await vi.advanceTimersByTimeAsync(9);
		expect(work.mock.calls).toEqual([[1]]);
		await vi.advanceTimersByTimeAsync(1);
		expect(work.mock.calls).toEqual([[1], [2]]);
		await vi.runAllTimersAsync();
		await failure;
		expect(policy.mock.calls).toEqual([
			[first, 1],
			[last, 2],
		]);
	});

	it.each(["throws", "rejects"] as const)(
		"propagates the error if shouldRetry %s",
		async (mode) => {
			const reason = new SyntaxError("policy failed");
			const work = vi.fn(() => Promise.reject(new Error("offline")));
			const shouldRetry = () => {
				if (mode === "throws") throw reason;
				return Promise.reject(reason);
			};
			await expect(retry(work, { shouldRetry })).rejects.toBe(reason);
			expect(work.mock.calls).toEqual([[1]]);
		},
	);

	it.each(["throws", "rejects", "throws before abort"] as const)(
		"defers the policy by one microtask when work %s",
		async (mode) => {
			const events: string[] = [];
			const controller = new AbortController();
			const reason = new Error("work");
			const work = () => {
				events.push("work");
				if (mode === "rejects") return Promise.reject(reason);
				throw reason;
			};
			const shouldRetry = () => {
				events.push("policy");
				return false;
			};
			const result = retry(work, { signal: controller.signal, shouldRetry });
			events.push("returned");
			const abort = mode === "throws before abort";
			if (abort) controller.abort("stopped");
			queueMicrotask(() => events.push("marker"));
			await expect(result).rejects.toBe(abort ? "stopped" : reason);
			expect(events).toEqual(
				abort
					? ["work", "returned", "marker"]
					: ["work", "returned", "policy", "marker"],
			);
		},
	);

	it.each(["before work", "during backoff"] as const)(
		"rejects with the abort reason %s",
		async (stage) => {
			const controller = new AbortController();
			const reason = { message: "cancelled" };
			if (stage === "before work") controller.abort(reason);
			const work = vi.fn(() => Promise.reject(new Error("offline")));
			const result = retry(work, { signal: controller.signal, jitter: false });
			const rejected = vi.fn();
			void result.catch(rejected);
			if (stage === "during backoff") {
				await vi.advanceTimersByTimeAsync(50);
				controller.abort(reason);
			}
			await vi.advanceTimersByTimeAsync(0);
			expect(rejected.mock.calls).toEqual([[reason]]);
			await expect(result).rejects.toBe(reason);
			await vi.advanceTimersByTimeAsync(100);
			expect(work.mock.calls).toEqual(stage === "before work" ? [] : [[1]]);
		},
	);

	it.each([
		["work", "fulfills"],
		["work", "rejects"],
		["policy", "fulfills"],
		["policy", "rejects"],
	] as const)(
		"waits for pending %s on abort when it %s",
		async (stage, outcome) => {
			const controller = new AbortController();
			const reason = new Error("cancelled");
			const pending = Promise.withResolvers<false>();
			const workError = new Error("offline");
			const work = vi.fn(() => {
				if (stage === "work") return pending.promise;
				throw workError;
			});
			const shouldRetry = vi.fn(() => pending.promise);
			const result = retry(work, { signal: controller.signal, shouldRetry });
			const settled = vi.fn();
			void result.then(settled, settled);
			await vi.advanceTimersByTimeAsync(0);
			controller.abort(reason);
			await vi.advanceTimersByTimeAsync(0);
			expect(settled).not.toHaveBeenCalled();
			if (outcome === "rejects") pending.reject(new Error("late failure"));
			else pending.resolve(false);
			await expect(result).rejects.toBe(reason);
			expect(work.mock.calls).toEqual([[1]]);
			expect(shouldRetry.mock.calls).toEqual(
				stage === "work" ? [] : [[workError, 1]],
			);
		},
	);

	it.each([
		["retries", [-1, 1.5, NaN, -Infinity, 2 ** 53]],
		["minDelay", [-1, NaN, Infinity, 2 ** 31]],
		["maxDelay", [-1, NaN, Infinity, 2 ** 31]],
		["factor", [0.5, NaN, Infinity]],
	] as const)("rejects invalid %s before work", async (key, invalid) => {
		const work = vi.fn(() => "ok");
		for (const value of ["2", null, ...invalid]) {
			const error = typeof value === "number" ? RangeError : TypeError;
			await expect(
				retry(work, { minDelay: 0, [key]: value }),
			).rejects.toSatisfy(
				(reason) => Object.getPrototypeOf(reason) === error.prototype,
			);
		}
		expect(work).not.toHaveBeenCalled();
	});

	it("rejects malformed setup and preserves an option getter failure", async () => {
		const reason = new URIError("configuration unavailable");
		const options = {
			get retries(): number {
				throw reason;
			},
		};
		const work = vi.fn(() => "ok");
		for (const [run, error] of [
			[() => retry(null as never, options), TypeError],
			[() => retry(work, { shouldRetry: "yes" as never }), TypeError],
			[() => retry(work, { minDelay: 10, maxDelay: 9 }), RangeError],
		] as const) {
			await expect(run()).rejects.toSatisfy(
				(reason) => Object.getPrototypeOf(reason) === error.prototype,
			);
		}
		await expect(retry(work, options)).rejects.toBe(reason);
		expect(work).not.toHaveBeenCalled();
	});

	it("types the attempt, nullable options, result and async policy", () => {
		type Work = (attempt: number) => number | PromiseLike<number>;
		type Policy = (
			error: unknown,
			attempt: number,
		) => boolean | PromiseLike<boolean>;
		expectTypeOf(retry<number>).toEqualTypeOf<
			(fn: Work, options?: RetryOptions | null) => Promise<number>
		>();
		expectTypeOf<RetryOptions["shouldRetry"]>().toEqualTypeOf<
			Policy | undefined
		>();
	});
});
