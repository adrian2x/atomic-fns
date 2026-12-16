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

const sharedTimerRows = [
	["invoke", "trailing"],
	["invoke", "burst", { primed: 2 }],
	["flush", "queued", { primed: 2 }],
	["complete", "zero-wait", { wait: 0 }],
];

const debounceRows = [
	...sharedTimerRows,
	["invoke", "leading", { leading: true, trailing: false }],
	["invoke", "leading-trailing-burst", { primed: 1, leading: true }],
	["invoke", "max-wait-burst-scheduling", { primed: 2, maxWait: 2 * heldWait }],
	["invoke", "zero-wait-trailing-burst", { wait: 0, maxWait: 0, burst: 8 }],
	["cancel", "queued", { primed: 1 }],
];

const memoRows = [
	["hit-128", { present: true, size: 128 }],
	["miss-128", { size: 128 }],
	["resolver-hit", { present: true, resolver: true, size: 128 }],
];

const retryRows = [
	["sync-success"],
	["async-success", { asyncWork: true }],
	["recover", { retries: 2, failures: 2, expectedAttempts: 3 }],
];

export const cases = [
	...debounceRows.map(([operation, shape, details]) =>
		row("debounce", operation, shape, details),
	),
	...sharedTimerRows.map(([operation, shape, details]) =>
		row("throttle", operation, shape, details),
	),
	...memoRows.map(([shape, details]) =>
		row("memoize", "invoke", shape, details),
	),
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
	complete({ callable, receiver, value, completion }) {
		callable.call(receiver, value);
		return completion.promise;
	},
};

// The burst runs inside run: the runner's allocation sampler awaits an inspector call between
// prepare and run, which would let zero-delay timers primed in prepare fire.
function runBurst({ callable, receiver, prior, value, burst }) {
	let returned = 0;
	for (let i = burst - 1; i > 0; i--) {
		if (callable.call(prior, value - i) !== undefined) returned++;
	}
	if (callable.call(receiver, value) !== undefined) returned++;
	return returned;
}

function timerCase(
	{
		operation,
		leading = false,
		trailing = true,
		wait = heldWait,
		primed = 0,
		maxWait,
		burst = 0,
	},
	factory,
) {
	const completes = operation === "complete";
	return {
		maxBatchSize: 1024,
		async: completes,
		prepare: batch((value) => {
			const receiver = { bias: value % 47 };
			const prior = { bias: receiver.bias + 61 };
			const state = { calls: 0, receiver: undefined };
			const completion =
				completes || burst ? Promise.withResolvers() : undefined;
			const callback = function (arg) {
				state.calls++;
				state.receiver = this;
				const result = arg + this?.bias;
				completion?.resolve(result);
				return result;
			};
			const callable = factory(callback, wait, { leading, trailing, maxWait });
			for (let i = 0; i < primed; i++) callable.call(prior, value - primed + i);
			return { receiver, prior, value, state, completion, callable, burst };
		}),
		run: burst ? runBurst : timerRuns[operation],
		after(inputs) {
			for (const { callable } of inputs) callable.cancel();
		},
		async validate(seed) {
			const inputs = this.prepare({ seed, offset: seed % 13, count: 3 });
			try {
				for (const input of inputs) {
					if (burst) {
						await checkBurst(this, input);
						continue;
					}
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
					checkTimer(input, output, operation, leading, primed);
				}
			} finally {
				this.after(inputs);
			}
		},
	};
}

async function checkBurst(timer, input) {
	const { callable, state, receiver, value, completion } = input;
	const returned = timer.run(input);
	const sentinel = delay(0);
	assert.equal(returned, 0, "a trailing-only burst call returned a result");
	assert.equal(state.calls, 0, "zero-wait callback ran inline");
	assert.equal(callable.pending(), true);
	const invoked = value + receiver.bias;
	assert.equal(await completion.promise, invoked);
	assert.equal(state.calls, 1);
	assert.equal(state.receiver, receiver);
	assert.equal(callable.pending(), false);
	await sentinel;
	assert.equal(state.calls, 1, "zero-wait burst ran more than once");
	assert.equal(callable.flush(), invoked);
	assert.equal(state.calls, 1);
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
		case "flush":
			assert.equal(result, latest);
			assert.equal(callable.pending(), false);
			assert.equal(callable.flush(), result);
			assert.equal(state.receiver, prior);
			assert.equal(state.calls, 1);
			break;
		case "cancel":
			assert.equal(result, undefined);
			assert.equal(callable.pending(), false);
			assert.equal(callable.flush(), undefined);
			assert.equal(state.calls, 0);
			assert.equal(callable.call(receiver, value), undefined);
			assert.equal(callable.pending(), true);
			break;
	}
}

function memoCase({ resolver, present = false, size }, memoize) {
	return {
		maxBatchSize: Math.min(4096, Math.floor(262_144 / size)),
		prepare: batch((value) => {
			const receiver = { bias: 1 + (value % 31) };
			const start = value;
			const position = present ? value % size : size;
			const key = start + position;
			const salt = value % 73;
			const arg = resolver ? key - receiver.bias - salt : key;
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
			const callable = memoize(callback, resolve);
			const cache = callable.cache;
			for (let i = 0; i < size; i++) cache.set(start + i, start + i + 1);
			return { receiver, arg, salt, key, cached: key + 1, state, callable };
		}),
		run: ({ callable, receiver, arg, salt }) =>
			callable.call(receiver, arg, salt),
		validate(seed) {
			for (const input of this.prepare({ seed, offset: seed % 13, count: 3 })) {
				checkMemo(input, this.run(input), size, present, resolver);
			}
		},
	};
}

function checkMemo(input, result, size, present, resolver) {
	const { callable, receiver, arg, salt, key, state, cached } = input;
	const { cache } = callable;
	assert.equal(result, present ? cached : arg + 2 * salt + receiver.bias);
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
}

function retryCase(
	{ asyncWork, retries = 0, failures = 0, expectedAttempts = 1 },
	retry,
) {
	const attemptNumbers = Array.from(
		{ length: expectedAttempts },
		(_, i) => i + 1,
	);
	return {
		maxBatchSize: 1024,
		async: true,
		prepare: batch((value) => {
			const error = failures ? new Error(`work ${value}`) : undefined;
			const attempts = [];
			const decisions = [];
			function attempt(number) {
				attempts.push(number);
				if (number <= failures) throw error;
				return value + number;
			}
			const options = {
				retries,
				minDelay: 0,
				maxDelay: 0,
				jitter: false,
				shouldRetry: failures
					? (failure, number) => {
							decisions.push([failure, number]);
							return true;
						}
					: undefined,
			};
			const work = asyncWork ? async (number) => attempt(number) : attempt;
			return { work, options, value, error, attempts, decisions };
		}),
		run: ({ work, options }) => retry(work, options),
		async validate(seed) {
			for (const input of this.prepare({ seed, offset: seed % 13, count: 3 })) {
				const result = await this.run(input);
				assert.deepEqual(input.attempts, attemptNumbers);
				assert.equal(result, input.value + expectedAttempts);
				assert.equal(input.decisions.length, failures);
				for (const [i, [error, number]] of input.decisions.entries()) {
					assert.equal(error, input.error);
					assert.equal(number, i + 1);
				}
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
