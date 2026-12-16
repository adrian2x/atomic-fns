import { assertFunction } from "../function/shared.ts";
import { timerWait } from "../internal/timer.ts";
import { sleep } from "./sleep.ts";

/**
 * Options for {@link retry}.
 * @example
 * ```ts
 * const options: RetryOptions = { retries: 2, minDelay: 50 };
 * await retry(() => fetch("/api"), options);
 * ```
 */
export interface RetryOptions {
	/** Retries after the first attempt (default 3); `Infinity` retries until success or abort. */
	retries?: number;
	/** Delay before the first retry, in milliseconds (default 100). */
	minDelay?: number;
	/** Maximum delay between attempts, in milliseconds (default 10000, or `minDelay` when larger). */
	maxDelay?: number;
	/** Delay multiplier per retry (default 2). */
	factor?: number;
	/** Scale each delay by a random factor in [0.5, 1], including rounding to 1 (default `true`). */
	jitter?: boolean;
	/**
	 * Stops retrying and rejects with the signal's `reason` when it aborts. A running attempt is
	 * not interrupted, so pass the same signal to the work in `fn` to stop it too.
	 */
	signal?: AbortSignal;
	/** Decides whether to retry after an error (default: every error is retried). */
	shouldRetry?: (
		error: unknown,
		attempt: number,
	) => boolean | PromiseLike<boolean>;
}

const throwIfAborted = AbortSignal.prototype.throwIfAborted;

function checkAbort(signal: AbortSignal | undefined): void {
	if (signal != null) throwIfAborted.call(signal);
}

/**
 * Calls `fn` until it succeeds, waiting between attempts with exponential backoff:
 * `min(maxDelay, minDelay * factor ** (retry - 1))`, scaled by a factor from 0.5 to 1 when
 * `jitter` is enabled. Floating-point rounding can reach the upper endpoint. `fn` receives the
 * attempt number, starting at 1. After the last retry, or when `shouldRetry` returns `false`, the
 * promise rejects with the error `fn` threw. An aborted `signal` rejects with its `reason` during a
 * wait or once the running attempt or retry decision settles, before `shouldRetry` and the retry
 * limit are consulted. A synchronous failure reaches `shouldRetry` on the next microtask, like a
 * rejected promise. Delays are checked as in {@link sleep}: negative values clamp to 0.
 * @param fn The work to try; may return a value or a promise.
 * @param options Backoff, `signal` and `shouldRetry` options.
 * @returns A promise for the first successful result.
 * @throws {TypeError} when `fn` or a supplied `shouldRetry` is not a function, or a delay is
 * not a number.
 * @throws {RangeError} when `retries` or `factor` is invalid, a delay is out of range, or
 * `maxDelay` is less than `minDelay`.
 * @example
 * ```ts
 * const data = await retry(() => fetch("/api").then((r) => r.json()), {
 * 	retries: 5,
 * });
 * ```
 */
export function retry<T>(
	fn: (attempt: number) => T | PromiseLike<T>,
	options: RetryOptions = {},
): Promise<T> {
	assertFunction(fn, "fn");
	const retries = options.retries ?? 3;
	const retriesValid =
		(Number.isInteger(retries) || retries === Number.POSITIVE_INFINITY) &&
		retries >= 0;
	if (!retriesValid) {
		throw new RangeError("retries must be a non-negative integer or Infinity");
	}
	const { minDelay: min = 100 } = options;
	const minDelay = timerWait(min, "minDelay");
	const max = options.maxDelay;
	const maxDelay =
		max === undefined ? Math.max(10_000, minDelay) : timerWait(max, "maxDelay");
	if (maxDelay < minDelay) throw new RangeError("maxDelay must be >= minDelay");
	const factor = options.factor ?? 2;
	const factorValid = Number.isFinite(factor) && factor >= 1;
	if (!factorValid) {
		throw new RangeError("factor must be a finite number >= 1");
	}
	const jitter = options.jitter ?? true;
	const { signal, shouldRetry } = options;
	if (shouldRetry !== undefined) assertFunction(shouldRetry, "shouldRetry");

	return (async () => {
		let backoff = minDelay;
		for (let attempt = 1; ; attempt++) {
			checkAbort(signal);
			let failed = false;
			let error: unknown;
			let result: T | PromiseLike<T> | undefined;
			try {
				result = fn(attempt);
			} catch (thrown) {
				failed = true;
				error = thrown;
			}
			if (failed) {
				// Settles a synchronous failure one microtask later, like awaiting a rejected promise.
				await undefined;
			} else {
				let value: T | undefined;
				try {
					value = await (result as T | PromiseLike<T>);
				} catch (thrown) {
					failed = true;
					error = thrown;
				}
				if (!failed) {
					checkAbort(signal);
					return value as T;
				}
			}
			checkAbort(signal);
			if (attempt > retries) throw error;
			if (shouldRetry) {
				let decision: unknown;
				try {
					decision = await shouldRetry(error, attempt);
				} catch (thrown) {
					checkAbort(signal);
					throw thrown;
				}
				checkAbort(signal);
				if (!decision) throw error;
			}
			const delay = jitter ? backoff * (0.5 + Math.random() / 2) : backoff;
			await sleep(delay, { signal });
			// Grown one step at a time, so it stays capped instead of overflowing to Infinity or NaN.
			backoff = Math.min(maxDelay, backoff * factor);
		}
	})();
}
