import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const heldWait = 60_000;

function row(api, operation, shape, details) {
	return {
		id: `control/${api}.${operation}/${shape}`,
		api,
		operation,
		shape,
		...details,
	};
}

const timerRows = [
	["create", "default"],
	["invoke", "leading", { leading: true, trailing: false }],
	["invoke", "trailing"],
	["invoke", "burst", { primed: 2 }],
	["invoke", "leading-trailing-burst", { primed: 1, leading: true }],
	["cancel", "queued", { primed: 1 }],
	["flush", "idle"],
	["flush", "queued", { primed: 2 }],
	["pending", "idle"],
	["pending", "queued", { primed: 1 }],
	[
		"abort",
		"queued-signal-delivery-and-observation",
		{ primed: 2, leading: true, signal: true },
	],
	["complete", "zero-wait", { wait: 0 }],
];

const memoRows = [
	["create", "default"],
	["create", "resolver", { resolver: true }],
	["invoke", "undefined-hit", { present: true, undefinedHit: true, size: 8 }],
	["invoke", "resolver-hit", { present: true, resolver: true, size: 128 }],
	["invoke", "resolver-miss", { resolver: true, size: 128 }],
	["cache", "populated", { size: 8 }],
	["replace", "map", { size: 8 }],
	["get", "hit", { present: true }],
	["get", "miss"],
	["has", "hit", { present: true }],
	["has", "miss"],
	["set", "insert"],
	["set", "overwrite", { present: true }],
	["delete", "hit", { present: true }],
	["delete", "miss"],
	["size", "empty", { size: 0 }],
	["size", "populated"],
];

const retryRows = [
	["default-success", { defaults: true }],
	["sync-success"],
	["async-success", { asyncWork: true }],
	["sync-failure", { failures: 1, rejects: true }],
	["async-failure", { failures: 1, asyncWork: true, rejects: true }],
	["sync-veto", { retries: 1, failures: 2, decision: "sync", rejects: true }],
	["async-veto", { retries: 1, failures: 2, decision: "async", rejects: true }],
	[
		"recover",
		{
			retries: 2,
			failures: 2,
			decision: "allow",
			expectedAttempts: 3,
			expectedDecisions: 2,
		},
	],
	[
		"exhaust",
		{
			retries: 2,
			failures: 3,
			asyncWork: true,
			rejects: true,
			expectedAttempts: 3,
		},
	],
	// Timer context for waits of 1, 3 and a capped 4 ms with jitter disabled.
	[
		"bounded-backoff-completion",
		{
			retries: 3,
			failures: 3,
			backoff: { minDelay: 1, maxDelay: 4, factor: 3 },
			expectedAttempts: 4,
		},
	],
	["pre-aborted", { abort: "before", rejects: true, expectedAttempts: 0 }],
	["abort-pending-attempt", { abort: "attempt", rejects: true }],
	[
		"abort-backoff",
		{ abort: "backoff", failures: 2, retries: 1, rejects: true },
	],
	["invalid-retries", { retries: -1, rejects: true, expectedAttempts: 0 }],
];

export const cases = [
	...["debounce", "throttle"].flatMap((api) =>
		timerRows.map(([operation, shape, details]) =>
			row(api, operation, shape, details),
		),
	),
	// Schedule a burst with maxWait set. Validation flushes before it expires.
	row("debounce", "invoke", "max-wait-burst-scheduling", {
		primed: 2,
		maxWait: 2 * heldWait,
	}),
	...memoRows.map(([operation, shape, details]) =>
		row("memoize", operation, shape, details),
	),
	...[8, 128, 4096].flatMap((size) => [
		row("memoize", "invoke", `hit-${size}`, { size, present: true }),
		row("memoize", "invoke", `miss-${size}`, { size }),
		row("memoize", "clear", `size-${size}`, { size }),
	]),
	...retryRows.map(([shape, details]) =>
		row("retry", "invoke", shape, details),
	),
];

function batch(makeInput) {
	return ({ seed, offset, count }) =>
		Array.from({ length: count }, (_, i) => {
			const mixed = Math.imul((seed + offset + i) >>> 0, 0x9e3779b1);
			return makeInput((mixed ^ (mixed >>> 16)) >>> 0);
		});
}

const timerRuns = {
	invoke: ({ callable, receiver, value }) => callable.call(receiver, value),
	cancel: ({ callable }) => callable.cancel(),
	flush: ({ callable }) => callable.flush(),
	pending: ({ callable }) => callable.pending(),
	abort({ callable, controller, value }) {
		controller.abort(value);
		return callable.pending();
	},
	complete({ callable, receiver, value, completion }) {
		callable.call(receiver, value);
		return completion.promise;
	},
};

function timerCase(
	{
		api,
		operation,
		leading = false,
		trailing = true,
		wait = heldWait,
		primed = 0,
		maxWait,
		signal,
	},
	factory,
) {
	const creates = operation === "create";
	const completes = operation === "complete";
	return {
		maxBatchSize: 1024,
		async: completes,
		prepare: batch((value) => {
			const receiver = { bias: value % 47 };
			const prior = { bias: receiver.bias + 61 };
			const state = { calls: 0, receiver: undefined };
			const completion = completes ? Promise.withResolvers() : undefined;
			const controller = signal ? new AbortController() : undefined;
			const options = {
				leading,
				trailing,
				maxWait,
				signal: controller?.signal,
			};
			const callback = function (arg) {
				state.calls++;
				state.receiver = this;
				const result = arg + this?.bias;
				completion?.resolve(result);
				return result;
			};
			const callable = creates ? undefined : factory(callback, wait, options);
			for (let i = 0; i < primed; i++) callable.call(prior, value - primed + i);
			return {
				receiver,
				prior,
				value,
				state,
				completion,
				controller,
				callable,
				callback,
			};
		}),
		run: creates ? ({ callback }) => factory(callback) : timerRuns[operation],
		after(inputs, outputs) {
			if (creates) {
				for (const callable of outputs) callable?.cancel?.();
			} else {
				for (const { callable } of inputs) callable.cancel();
			}
		},
		async validate(seed) {
			const inputs = this.prepare({ seed, offset: seed % 13, count: 3 });
			const outputs = [];
			try {
				for (const input of inputs) {
					if (operation === "abort")
						assert.equal(input.callable.pending(), true);
					const turn = completes ? delay(0) : undefined;
					const result = this.run(input);
					if (completes) {
						assert.equal(input.state.calls, 0, "zero-wait callback ran inline");
						await turn;
						assert.equal(
							input.state.calls,
							0,
							"zero-wait callback ran before the next macrotask",
						);
					}
					const output = completes ? await result : result;
					outputs.push(output);
					checkTimer(
						input,
						output,
						operation,
						creates ? api === "throttle" : leading,
						primed,
					);
				}
			} finally {
				this.after(inputs, outputs);
			}
		},
	};
}

function checkTimer(
	{ callable, state, receiver, prior, value },
	result,
	operation,
	leading,
	primed,
) {
	const first = value - primed + prior.bias;
	const latest = value - 1 + prior.bias;
	const invoked = value + receiver.bias;
	switch (operation) {
		case "create":
			assert.equal(typeof result, "function");
			assert.equal(typeof result.cancel, "function");
			assert.equal(result.pending(), false);
			assert.equal(result.flush(), undefined);
			assert.equal(result.call(receiver, value), leading ? invoked : undefined);
			assert.equal(result.pending(), !leading);
			assert.equal(result.flush(), invoked);
			assert.equal(state.receiver, receiver);
			assert.equal(state.calls, 1);
			break;
		case "invoke": {
			const leadingOnly = leading && !primed;
			assert.equal(result, leading ? (primed ? first : invoked) : undefined);
			assert.equal(state.calls, leading ? 1 : 0);
			assert.equal(callable.pending(), !leadingOnly);
			assert.equal(callable.flush(), invoked);
			assert.equal(state.receiver, receiver);
			assert.equal(state.calls, leading && primed ? 2 : 1);
			assert.equal(callable.pending(), false);
			break;
		}
		case "complete":
			assert.equal(result, invoked);
			assert.equal(state.receiver, receiver);
			assert.equal(state.calls, 1);
			assert.equal(callable.pending(), false);
			break;
		case "pending":
			assert.equal(result, primed > 0);
			assert.equal(state.calls, 0);
			break;
		case "flush":
			assert.equal(result, primed ? latest : undefined);
			assert.equal(callable.pending(), false);
			assert.equal(callable.flush(), result);
			assert.equal(state.receiver, primed ? prior : undefined);
			assert.equal(state.calls, primed ? 1 : 0);
			break;
		case "cancel":
			assert.equal(result, undefined);
			assert.equal(callable.pending(), false);
			assert.equal(callable.flush(), undefined);
			assert.equal(state.calls, 0);
			assert.equal(callable.call(receiver, value), undefined);
			assert.equal(callable.pending(), true);
			break;
		case "abort":
			assert.equal(result, false);
			assert.equal(callable.pending(), false);
			assert.equal(callable.flush(), first);
			assert.equal(callable.call(receiver, value), first);
			assert.equal(callable.pending(), false);
			assert.equal(state.receiver, prior);
			assert.equal(state.calls, 1);
			break;
	}
}

const memoRuns = {
	invoke: ({ callable, receiver, arg, salt }) =>
		callable.call(receiver, arg, salt),
	cache: ({ callable }) => callable.cache,
	replace: ({ callable, replacement }) => (callable.cache = replacement),
	get: ({ cache, key }) => cache.get(key),
	has: ({ cache, key }) => cache.has(key),
	set: ({ cache, key, newValue }) => cache.set(key, newValue),
	delete: ({ cache, key }) => cache.delete(key),
	clear: ({ cache }) => cache.clear(),
	size: ({ cache }) => cache.size,
};

function memoCase(
	{ operation, resolver, present = false, undefinedHit, size = 8 },
	memoize,
) {
	const creates = operation === "create";
	return {
		maxBatchSize: Math.min(4096, Math.floor(262_144 / Math.max(1, size))),
		prepare: batch((value) => {
			const receiver = { bias: 1 + (value % 31) };
			const start = value;
			const position = present ? value % size : size;
			const key = start + position;
			const salt = value % 73;
			const arg = resolver ? key - receiver.bias - salt : key;
			const newValue = value + 11;
			const cached = undefinedHit ? undefined : key + 1;
			const state = { calls: 0, resolutions: 0 };
			const callback = function (first, second) {
				state.calls++;
				return first + second * 2 + this?.bias;
			};
			const resolve = resolver
				? function (first, second) {
						state.resolutions++;
						return first + second + this?.bias;
					}
				: undefined;
			const callable = creates ? undefined : memoize(callback, resolve);
			const cache = callable?.cache;
			if (cache) {
				for (let i = 0; i < size; i++) cache.set(start + i, start + i + 1);
				if (undefinedHit) cache.set(key, undefined);
			}
			const replacement =
				operation === "replace" ? new Map([[key, newValue]]) : undefined;
			return {
				receiver,
				arg,
				salt,
				start,
				key,
				newValue,
				cached,
				state,
				callback,
				resolve,
				callable,
				cache,
				replacement,
			};
		}),
		run: creates
			? ({ callback, resolve }) => memoize(callback, resolve)
			: memoRuns[operation],
		validate(seed) {
			for (const input of this.prepare({ seed, offset: seed % 13, count: 3 })) {
				const result = this.run(input);
				checkMemo(input, result, operation, size, present, resolver);
			}
		},
	};
}

function checkMemo(input, result, operation, size, present, resolver) {
	const {
		callable,
		receiver,
		arg,
		salt,
		start,
		key,
		cache,
		state,
		cached,
		newValue,
		replacement,
	} = input;
	const computed = arg + 2 * salt + receiver.bias;
	switch (operation) {
		case "create":
			assert.equal(typeof result, "function");
			assert.equal(result.cache.size, 0);
			assert.equal(result.call(receiver, arg, salt), computed);
			assert.equal(result.cache.get(key), computed);
			break;
		case "invoke":
			assert.equal(result, present ? cached : computed);
			assert.equal(state.calls, present ? 0 : 1);
			assert.equal(state.resolutions, resolver ? 1 : 0);
			assert.equal(cache.size, size + Number(!present));
			assert.equal(cache.has(key), true);
			assert.equal(cache.get(key), result);
			assert.equal(
				callable.call(receiver, arg - Number(!!resolver), salt + 1),
				result,
			);
			assert.equal(state.calls, present ? 0 : 1);
			break;
		case "replace":
			assert.equal(result, replacement);
			assert.equal(callable.cache, replacement);
			assert.equal(callable.call(receiver, arg, salt), newValue);
			assert.equal(state.calls, 0);
			assert.equal(cache.size, size);
			assert.equal(cache.has(key), false);
			break;
		case "cache":
			assert.equal(result, cache);
			break;
		case "get":
			assert.equal(result, present ? cached : undefined);
			break;
		case "has":
			assert.equal(result, present);
			break;
		case "set":
			assert.equal(cache.size, size + Number(!present));
			assert.equal(cache.get(key), newValue);
			break;
		case "delete":
			assert.equal(result, present);
			assert.equal(cache.size, size - Number(present));
			assert.equal(cache.has(key), false);
			break;
		case "clear":
			assert.equal(result, undefined);
			assert.equal(cache.size, 0);
			for (let i = 0; i < size; i++) assert.equal(cache.has(start + i), false);
			break;
		case "size":
			assert.equal(result, size);
			break;
	}
}

function retryCase(entry, retry) {
	const {
		asyncWork,
		retries = 0,
		failures = 0,
		decision,
		abort,
		backoff,
		rejects,
		defaults,
		expectedAttempts = 1,
		expectedDecisions = decision ? 1 : 0,
	} = entry;
	const badOptions = retries < 0;
	const attemptNumbers = Array.from(
		{ length: expectedAttempts },
		(_, i) => i + 1,
	);
	const unexpectedFulfillment = () => assert.fail("Expected retry to reject");
	const run = rejects
		? ({ work, options, checkedRejection }) =>
				retry(work, options).then(unexpectedFulfillment, checkedRejection)
		: ({ work, options }) => retry(work, options);
	return {
		maxBatchSize: backoff ? 16 : 1024,
		async: true,
		prepare: batch((value) => {
			const error = failures ? new Error(`work ${value}`) : undefined;
			const reason = abort ? new Error(`abort ${value}`) : error;
			const controller = abort ? new AbortController() : undefined;
			const pendingAttempt =
				abort === "attempt" ? Promise.withResolvers() : undefined;
			const attempts = [];
			const decisions = [];
			let immediate;
			if (abort === "before") controller.abort(reason);
			function attempt(number) {
				attempts.push(number);
				if (pendingAttempt) return pendingAttempt.promise;
				if (abort === "backoff")
					immediate = setImmediate(() => controller.abort(reason));
				if (number <= failures) throw error;
				return value + number;
			}
			function decide(failure, number) {
				decisions.push([failure, number]);
				return decision === "allow";
			}
			const options = defaults
				? undefined
				: {
						retries,
						minDelay: abort === "backoff" ? heldWait : 0,
						maxDelay: abort === "backoff" ? heldWait : 0,
						jitter: false,
						signal: controller?.signal,
						shouldRetry:
							decision === "async"
								? async (failure, number) => decide(failure, number)
								: decision
									? decide
									: undefined,
						...backoff,
					};
			const work = asyncWork ? async (number) => attempt(number) : attempt;
			function checkedRejection(error) {
				if (badOptions ? error?.constructor !== RangeError : error !== reason) {
					throw error;
				}
				return error;
			}
			return {
				work,
				options,
				checkedRejection,
				value,
				error,
				reason,
				controller,
				pendingAttempt,
				attempts,
				decisions,
				cleanup: () => clearImmediate(immediate),
			};
		}),
		run:
			abort === "attempt"
				? async (input) => {
						const { attempts, controller, pendingAttempt, reason, value } =
							input;
						const result = run(input);
						let settled = false;
						const markSettled = () => {
							settled = true;
						};
						void result.then(markSettled, markSettled);
						pendingAttempt.startedBeforeAbort = attempts.length === 1;
						controller.abort(reason);
						// Give abort-triggered promise reactions a turn before releasing work.
						await new Promise((resolve) => setImmediate(resolve));
						pendingAttempt.settledBeforeRelease = settled;
						pendingAttempt.resolve(value + 1);
						return result;
					}
				: run,
		after(inputs) {
			if (abort === "backoff") {
				for (const input of inputs) input.cleanup();
			}
		},
		async validate(seed) {
			const inputs = this.prepare({ seed, offset: seed % 13, count: 3 });
			try {
				for (const input of inputs) {
					if (backoff) {
						const { work } = input;
						let ready = true;
						let early = false;
						input.work = (attempt) => {
							if (!ready) early = true;
							if (attempt <= failures) {
								ready = false;
								setTimeout(
									() => {
										ready = true;
									},
									[1, 3, 4][attempt - 1],
								);
							}
							return work(attempt);
						};
						input.checkDelay = () => assert.equal(early, false);
					}
					const result = await this.run(input);
					input.checkDelay?.();
					if (input.pendingAttempt) {
						assert.equal(input.pendingAttempt.startedBeforeAbort, true);
						assert.equal(input.pendingAttempt.settledBeforeRelease, false);
					}
					assert.deepEqual(input.attempts, attemptNumbers);
					if (badOptions) assert.equal(result?.constructor, RangeError);
					else
						assert.equal(
							result,
							rejects ? input.reason : input.value + expectedAttempts,
						);
					assert.equal(input.decisions.length, expectedDecisions);
					for (const [i, [error, number]] of input.decisions.entries()) {
						assert.equal(error, input.error);
						assert.equal(number, i + 1);
					}
				}
			} finally {
				this.after(inputs);
			}
		},
	};
}

export function makeCase(entry, apiObject) {
	if (!entry) throw new RangeError("Unknown control case");
	const fn = apiObject[entry.api];
	if (typeof fn !== "function")
		throw new TypeError(`Missing control export: ${entry.api}`);
	switch (entry.api) {
		case "debounce":
		case "throttle":
			return timerCase(entry, fn);
		case "memoize":
			return memoCase(entry, fn);
		case "retry":
			return retryCase(entry, fn);
		default:
			throw new RangeError(`Unknown control API: ${entry.api}`);
	}
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	return makeCase(
		cases.find((entry) => entry.id === caseId),
		await import(implementationUrl),
	);
}
