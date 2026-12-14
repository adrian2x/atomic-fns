import { assertFunction } from "../function/shared.ts";
import { timerWait } from "../internal/timer.ts";

function waitForRetry(
	ms: number,
	source: AbortSignal | undefined,
): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		const delay = timerWait(ms, "ms");
		// Abort propagation to dependent signals does not rely on the input's public event.
		const signal = source && AbortSignal.any([source]);
		if (signal?.aborted) {
			reject(signal.reason);
			return;
		}
		const onAbort = (): void => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		signal?.addEventListener("abort", onAbort, { once: true });
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, delay);
	});
}

/**
 * Options for {@link retry}.
 * @example
 * ```ts
 * const options: RetryOptions = { retries: 2, minDelay: 50 };
 * await retry(() => fetch("/api"), options);
 * ```
 */
export interface RetryOptions {
	/** Non-negative safe integer (default 3) or `Infinity` to retry until success or abort. */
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

function retryDelay(delay: number, name: string): number {
	if (typeof delay === "number" && delay < 0) {
		throw new RangeError(`${name} must be non-negative`);
	}
	return timerWait(delay, name);
}

function runAttempt<T>(
	fn: (attempt: number) => T | PromiseLike<T>,
	attempt: number,
): T | PromiseLike<T> {
	try {
		return fn(attempt);
	} catch (error) {
		return Promise.reject(error);
	}
}

/**
 * Calls `fn` until it succeeds, waiting between attempts with exponential backoff:
 * `min(maxDelay, minDelay * factor ** (retry - 1))`, scaled by a factor from 0.5 to 1 when
 * `jitter` is enabled. Floating-point rounding can reach the upper endpoint. Validation and the
 * first attempt run immediately for valid options and an active signal. `fn` receives the
 * attempt number, starting at 1.
 * @remarks
 * In 2.x, setup failures threw synchronously. In 3.0, handle them with `await` inside `try` or
 * with `.catch()`. Option getter errors reject with the original reason. Use non-negative delays
 * and omit `retries` or `factor` to use defaults. A synchronous failure reaches `shouldRetry` on
 * the next microtask, like a rejected promise.
 * @param fn The work to try, which may return a value or a promise.
 * @param options Backoff, `signal` and `shouldRetry` options. `null` is equivalent to omission.
 * @returns A promise for the first successful result. It rejects with the last work error on
 * exhaustion or veto, a failure from `shouldRetry`, or the signal's reason on abort. Abort
 * rejects immediately during a wait or before work starts, and after any running attempt or
 * retry decision settles. Setup rejects with
 * `TypeError` for invalid callbacks or non-numeric settings and `RangeError` for invalid numbers,
 * including delays outside [0, 2147483647] or `maxDelay` below `minDelay`.
 * @example
 * ```ts
 * const data = await retry(() => fetch("/api").then((r) => r.json()), {
 * 	retries: 5,
 * });
 * ```
 */
export async function retry<T>(
	fn: (attempt: number) => T | PromiseLike<T>,
	options: RetryOptions | null = null,
): Promise<T> {
	assertFunction(fn, "fn");
	options ??= {};
	const { retries = 3 } = options;
	if (typeof retries !== "number") {
		throw new TypeError("retries must be a number");
	}
	const retriesValid =
		(Number.isSafeInteger(retries) || retries === Number.POSITIVE_INFINITY) &&
		retries >= 0;
	if (!retriesValid) {
		throw new RangeError(
			"retries must be a non-negative safe integer or Infinity",
		);
	}
	const { minDelay: min = 100 } = options;
	const minDelay = retryDelay(min, "minDelay");
	const max = options.maxDelay;
	const maxDelay =
		max === undefined
			? Math.max(10_000, minDelay)
			: retryDelay(max, "maxDelay");
	if (maxDelay < minDelay) throw new RangeError("maxDelay must be >= minDelay");
	const { factor = 2 } = options;
	if (typeof factor !== "number") {
		throw new TypeError("factor must be a number");
	}
	const factorValid = Number.isFinite(factor) && factor >= 1;
	if (!factorValid) {
		throw new RangeError("factor must be a finite number >= 1");
	}
	const jitter = options.jitter ?? true;
	const { signal, shouldRetry } = options;
	if (shouldRetry !== undefined) assertFunction(shouldRetry, "shouldRetry");

	const checkAbort = (): void => {
		if (signal != null) AbortSignal.prototype.throwIfAborted.call(signal);
	};

	let backoff = minDelay;
	for (let attempt = 1; ; attempt++) {
		checkAbort();
		try {
			const value = await runAttempt(fn, attempt);
			checkAbort();
			return value;
		} catch (error) {
			checkAbort();
			if (attempt > retries) throw error;
			if (shouldRetry) {
				try {
					if (!(await shouldRetry(error, attempt))) throw error;
				} finally {
					checkAbort();
				}
			}
			const delay = jitter ? backoff * (0.5 + Math.random() / 2) : backoff;
			await waitForRetry(delay, signal);
			// Grown one step at a time, so it stays capped instead of overflowing to Infinity or NaN.
			backoff = Math.min(maxDelay, backoff * factor);
		}
	}
}
