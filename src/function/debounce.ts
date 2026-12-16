import { timerWait } from "../internal/timer.ts";
import { assertFunction } from "./shared.ts";

/**
 * A debounced or throttled function with `cancel`, `flush` and `pending`.
 * @example
 * ```ts
 * const save: Debounced<(text: string) => void> = debounce(console.log, 100);
 * save("draft");
 * save.flush();
 * ```
 */
export interface Debounced<F extends (...args: never[]) => unknown> {
	/** Schedules a call and returns the result of the last invocation, if any. */
	(
		this: ThisParameterType<F>,
		...args: Parameters<F>
	): ReturnType<F> | undefined;
	/** Drops the pending call and ends the current wait, so the next call starts fresh. */
	cancel(): void;
	/** Runs the pending call now and returns its result, or the last result when none is pending. */
	flush(): ReturnType<F> | undefined;
	/** Whether a call is waiting to run. */
	pending(): boolean;
}

/**
 * Options for {@link debounce}.
 * @example
 * ```ts
 * const options: DebounceOptions = { maxWait: 1000 };
 * const save = debounce(console.log, 100, options);
 * ```
 */
export interface DebounceOptions {
	/** Invoke on the first call of a burst (default `false`). */
	leading?: boolean;
	/** Invoke after the last call of a burst (default `true`). When `false`, held calls never run. */
	trailing?: boolean;
	/**
	 * Maximum time the trailing call may be held, measured from the first call of the burst or the
	 * first call after `maxWait` last ran it. Has no effect when `trailing` is `false`.
	 */
	maxWait?: number | null;
}

/**
 * Options for {@link throttle}.
 * @example
 * ```ts
 * const options: ThrottleOptions = { leading: false };
 * const report = throttle(console.log, 100, options);
 * ```
 */
export interface ThrottleOptions {
	/** Invoke when a window opens (default `true`). */
	leading?: boolean;
	/** Invoke at the end of a window with the latest arguments (default `true`). */
	trailing?: boolean;
}

interface HeldCall<F extends (...args: never[]) => unknown> {
	thisArg: unknown;
	args: Parameters<F>;
}

const abortedGetter = Object.getOwnPropertyDescriptor(
	AbortSignal.prototype,
	"aborted",
)?.get as (this: AbortSignal) => boolean;

/**
 * Wraps the plain `create(run)` so `signal` can disable it. Listens on a private `AbortSignal.any`
 * dependent, so a listener on `signal` that stops propagation cannot block the abort, and only while
 * a call is pending, so a long-lived signal keeps no idle wrapper.
 */
function withSignal<F extends (...args: never[]) => unknown>(
	fn: F,
	signal: AbortSignal,
	create: (run: F) => Debounced<F>,
): Debounced<F> {
	assertFunction(fn, "fn");
	const inner = create(function (
		this: unknown,
		...args: Parameters<F>
	): ReturnType<F> {
		try {
			return Reflect.apply(fn, this, args) as ReturnType<F>;
		} finally {
			track();
		}
	} as F);
	try {
		abortedGetter.call(signal);
	} catch {
		throw new TypeError("signal must be an AbortSignal");
	}
	const dependent = AbortSignal.any([signal]);
	let listening = false;

	function stopListening(): void {
		if (!listening) return;
		listening = false;
		dependent.removeEventListener("abort", cancel);
	}

	function cancel(): void {
		inner.cancel();
		stopListening();
	}

	function track(): void {
		if (dependent.aborted) cancel();
		else if (!inner.pending()) stopListening();
		else if (!listening) {
			listening = true;
			dependent.addEventListener("abort", cancel, { once: true });
		}
	}

	function disabled(): ReturnType<F> | undefined {
		cancel();
		return inner.flush();
	}

	function signaled(
		this: unknown,
		...args: Parameters<F>
	): ReturnType<F> | undefined {
		if (dependent.aborted) return disabled();
		try {
			return Reflect.apply(inner, this, args);
		} finally {
			track();
		}
	}

	signaled.cancel = cancel;

	signaled.flush = (): ReturnType<F> | undefined =>
		dependent.aborted ? disabled() : inner.flush();

	signaled.pending = (): boolean => !dependent.aborted && inner.pending();

	return signaled;
}

/**
 * {@link debounce} that stops when `signal` aborts. Aborting drops the pending call and permanently
 * disables the wrapper: calls and `flush()` then return the last result and `pending()` is `false`.
 * An already aborted signal disables the wrapper from the start. `undefined` means no signal.
 * @param fn The function to debounce.
 * @param wait Milliseconds to wait after the last call.
 * @param options `leading`, `trailing` and `maxWait`.
 * @param signal Disables the wrapper when it aborts.
 * @returns The debounced function with `cancel`, `flush` and `pending`.
 * @throws {TypeError} If `signal` is defined and not an AbortSignal.
 * @example
 * ```ts
 * const controller = new AbortController();
 * const draft = debounce(console.log, 100, {}, controller.signal);
 * draft("lost");
 * controller.abort();
 * draft.pending(); // => false
 * ```
 */
export function debounce<F extends (...args: never[]) => unknown>(
	fn: F,
	wait: number | null | undefined,
	options: DebounceOptions | undefined,
	signal: AbortSignal | undefined,
): Debounced<F>;
/**
 * Creates a function that delays invoking `fn` with the latest arguments and `this` until `wait`
 * milliseconds have passed since the last call. With `maxWait`, a burst of calls also runs `fn` at
 * least once per `maxWait`. `wait` defaults to 0. Negative waits clamp to 0; waits that are NaN,
 * infinite or greater than 2147483647 throw `RangeError`; non-number waits throw `TypeError`. A
 * `maxWait` less than `wait` is raised to `wait`. Idle windows use `performance.now()` and keep no
 * timer when `wait > 0`, so tests need fake timers that also advance `performance.now()`. Held
 * trailing calls use timers; `wait === 0` keeps a timer until the next macrotask.
 * @param fn The function to debounce.
 * @param wait Milliseconds to wait after the last call.
 * @param options `leading`, `trailing` and `maxWait`.
 * @returns The debounced function with `cancel`, `flush` and `pending`.
 * @example
 * ```ts
 * const save = debounce((text: string) => console.log(text), 100);
 * save("h");
 * save("hi"); // logs 'hi' once, 100 ms later
 * ```
 */
export function debounce<F extends (...args: never[]) => unknown>(
	fn: F,
	wait?: number | null,
	options?: DebounceOptions,
): Debounced<F>;
export function debounce<F extends (...args: never[]) => unknown>(
	fn: F,
	wait?: number | null,
	options?: DebounceOptions,
	signal?: AbortSignal,
): Debounced<F> {
	if (signal !== undefined) {
		return withSignal(fn, signal, (run) => debounce(run, wait, options));
	}
	return createDebounce(fn, wait, options);
}

function createDebounce<F extends (...args: never[]) => unknown>(
	fn: F,
	wait?: number | null,
	options?: DebounceOptions,
): Debounced<F> {
	assertFunction(fn, "fn");
	const delay = timerWait(wait ?? 0, "wait");
	const leading = options?.leading ?? false;
	const trailing = options?.trailing ?? true;
	const maxWait =
		options?.maxWait == null
			? undefined
			: Math.max(timerWait(options.maxWait, "maxWait"), delay);
	// Only timers run the held call, and only with `trailing`: without it, maxWait bounds nothing.
	const maxDelay = trailing ? maxWait : undefined;

	let timer: ReturnType<typeof setTimeout> | undefined;
	let maxTimer: ReturnType<typeof setTimeout> | undefined;
	let deadline = -Infinity;
	let maxDeadline: number | undefined;
	let activeCalls = 0;
	let lastCall: HeldCall<F> | undefined;
	let lastResult: ReturnType<F> | undefined;

	function invokeLastCall(): ReturnType<F> | undefined {
		if (lastCall === undefined) return lastResult;
		const call = lastCall;
		lastCall = undefined;
		activeCalls++;
		try {
			lastResult = Reflect.apply(fn, call.thisArg, call.args);
			return lastResult;
		} finally {
			activeCalls--;
		}
	}

	function clearTimers(): void {
		clearTimeout(timer);
		clearTimeout(maxTimer);
		timer = maxTimer = undefined;
	}

	function endBurst(): void {
		clearTimers();
		deadline = -Infinity;
		maxDeadline = undefined;
	}

	/** Whether the held call will run: both timers that run it need `trailing`. */
	function willRun(): boolean {
		return trailing && lastCall !== undefined;
	}

	function debounced(
		this: unknown,
		...args: Parameters<F>
	): ReturnType<F> | undefined {
		const now = performance.now();
		const startsBurst =
			timer === undefined &&
			(deadline === -Infinity || (activeCalls === 0 && now >= deadline));
		const invokeLeading = leading && startsBurst;
		if (startsBurst) maxDeadline = undefined;
		deadline = now + delay;
		const holdsCall = trailing || invokeLeading;
		lastCall = holdsCall ? { thisArg: this, args } : undefined;

		clearTimeout(timer);
		timer = undefined;
		const needsTimer = delay === 0 || (trailing && !invokeLeading);
		if (needsTimer) {
			timer = setTimeout(() => {
				endBurst();
				if (trailing) invokeLastCall();
				else lastCall = undefined;
			}, delay);
		}

		if (maxDelay !== undefined) {
			maxDeadline ??= now + maxDelay;
			if (needsTimer && maxTimer === undefined) {
				const untilMaxDeadline = Math.max(
					0,
					Math.min(maxDelay, Math.ceil(maxDeadline - now)),
				);
				maxTimer = setTimeout(() => {
					maxTimer = undefined;
					maxDeadline = undefined;
					if (delay > 0) clearTimers();
					invokeLastCall();
				}, untilMaxDeadline);
			}
		}

		return invokeLeading ? invokeLastCall() : lastResult;
	}

	debounced.cancel = (): void => {
		endBurst();
		lastCall = undefined;
	};

	debounced.flush = (): ReturnType<F> | undefined => {
		if (!willRun()) return lastResult;
		endBurst();
		return invokeLastCall();
	};

	debounced.pending = willRun;

	return debounced;
}

/**
 * {@link throttle} that stops when `signal` aborts, with the same abort rules as the signal form of
 * {@link debounce}.
 * @param fn The function to throttle.
 * @param wait Milliseconds per window.
 * @param options `leading` and `trailing`.
 * @param signal Disables the wrapper when it aborts.
 * @returns The throttled function with `cancel`, `flush` and `pending`.
 * @throws {TypeError} If `signal` is defined and not an AbortSignal.
 * @example
 * ```ts
 * const controller = new AbortController();
 * const report = throttle(console.log, 100, {}, controller.signal);
 * controller.abort();
 * report("ignored"); // => undefined, nothing logged
 * ```
 */
export function throttle<F extends (...args: never[]) => unknown>(
	fn: F,
	wait: number | null | undefined,
	options: ThrottleOptions | undefined,
	signal: AbortSignal | undefined,
): Debounced<F>;
/**
 * Creates a function that invokes `fn` at most once per `wait` milliseconds: on the leading edge,
 * and once more at the end of the window with the latest arguments if calls arrived during the
 * window (matching Lodash's leading and trailing defaults). The window opens before `fn` runs, so a
 * reentrant call or a throw from `fn` stays throttled. Idle windows use `performance.now()` and
 * keep no timer when `wait > 0`, so tests need fake timers that also advance `performance.now()`.
 * Held trailing calls use timers; `wait === 0` keeps one trailing invocation per macrotask. Waits
 * are checked as in {@link debounce}.
 * @param fn The function to throttle.
 * @param wait Milliseconds per window.
 * @param options `leading` and `trailing`.
 * @returns The throttled function with `cancel`, `flush` and `pending`.
 * @example
 * ```ts
 * const onScroll = throttle(() => console.log(window.scrollY), 100);
 * addEventListener("scroll", onScroll);
 * ```
 */
export function throttle<F extends (...args: never[]) => unknown>(
	fn: F,
	wait?: number | null,
	options?: ThrottleOptions,
): Debounced<F>;
export function throttle<F extends (...args: never[]) => unknown>(
	fn: F,
	wait?: number | null,
	options?: ThrottleOptions,
	signal?: AbortSignal,
): Debounced<F> {
	if (signal !== undefined) {
		return withSignal(fn, signal, (run) => throttle(run, wait, options));
	}
	return createThrottle(fn, wait, options);
}

function createThrottle<F extends (...args: never[]) => unknown>(
	fn: F,
	wait?: number | null,
	options?: ThrottleOptions,
): Debounced<F> {
	assertFunction(fn, "fn");
	const delay = timerWait(wait ?? 0, "wait");
	const leading = options?.leading ?? true;
	const trailing = options?.trailing ?? true;
	let lastResult: ReturnType<F> | undefined;
	let trailingCall: HeldCall<F> | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let deadline = -Infinity;
	let activeCalls = 0;

	function scheduleWindowEnd(ms: number): void {
		timer = setTimeout(() => {
			timer = undefined;
			deadline = -Infinity;
			const call = trailingCall;
			trailingCall = undefined;
			if (call) invoke(call);
		}, ms);
	}

	function startWindow(): void {
		deadline = performance.now() + delay;
		if (delay === 0) scheduleWindowEnd(delay);
	}

	function invoke(call: HeldCall<F>): ReturnType<F> {
		startWindow();
		activeCalls++;
		try {
			const result: ReturnType<F> = Reflect.apply(fn, call.thisArg, call.args);
			lastResult = result;
			return result;
		} finally {
			activeCalls--;
		}
	}

	function clearWindow(): void {
		deadline = -Infinity;
		clearTimeout(timer);
		timer = undefined;
	}

	function throttled(
		this: unknown,
		...args: Parameters<F>
	): ReturnType<F> | undefined {
		const call = { thisArg: this, args };
		const opensWindow =
			timer === undefined &&
			(deadline === -Infinity ||
				(activeCalls === 0 && performance.now() >= deadline));
		if (opensWindow) {
			if (leading) return invoke(call);
			startWindow();
		}
		if (trailing) {
			trailingCall = call;
			if (timer === undefined) {
				const untilWindowEnd = Math.max(
					0,
					Math.min(delay, Math.ceil(deadline - performance.now())),
				);
				scheduleWindowEnd(untilWindowEnd);
			}
		}
		return lastResult;
	}

	throttled.cancel = (): void => {
		clearWindow();
		trailingCall = undefined;
	};

	throttled.flush = (): ReturnType<F> | undefined => {
		if (trailingCall === undefined) return lastResult;
		const call = trailingCall;
		trailingCall = undefined;
		clearWindow();
		return invoke(call);
	};

	throttled.pending = (): boolean => trailingCall !== undefined;

	return throttled;
}
