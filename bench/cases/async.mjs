import assert from "node:assert/strict";

const heldWait = 60_000;

function row(api, operation, shape, details) {
	return {
		id: `async/${api}.${operation}/${shape}`,
		api,
		operation,
		shape,
		...details,
	};
}

const retryRows = [
	["immediate-sync"],
	["immediate-async", { asyncWork: true }],
	["immediate-signal", { asyncWork: true, withSignal: true }],
	["recover-2", { retries: 3, failures: 2, expectedAttempts: 3 }],
	[
		"recover-async-policy-signal",
		{
			asyncWork: true,
			asyncPolicy: true,
			withSignal: true,
			retries: 3,
			failures: 1,
			expectedAttempts: 2,
		},
	],
	["policy-stop", { retries: 3, failures: 1, expectedAttempts: 1, stop: 1 }],
	["exhausted-no-retry", { retries: 0, failures: 1, expectedAttempts: 1 }],
];

const timeoutRows = [
	["settled-value"],
	["settled-signal", { withSignal: true }],
	["rejected-value", { rejects: true }],
];

export const cases = [
	...retryRows.map(([shape, details]) =>
		row("retry", "invoke", shape, details),
	),
	...timeoutRows.map(([shape, details]) =>
		row("timeout", "invoke", shape, details),
	),
];

function batch(makeInput) {
	return ({ seed, offset, count }) =>
		Array.from({ length: count }, (_, i) => {
			const mixed = Math.imul((seed + offset + i) >>> 0, 0x9e3779b1);
			return makeInput((mixed ^ (mixed >>> 16)) >>> 0);
		});
}

const settle = (promise) =>
	promise.then(
		(value) => ({ value }),
		(error) => ({ error }),
	);

function retryCase(
	{
		asyncWork = false,
		asyncPolicy = false,
		withSignal = false,
		retries = 0,
		failures = 0,
		expectedAttempts = 1,
		stop = 0,
	},
	retry,
) {
	const succeeds = expectedAttempts > failures;
	const expectedDecisions = Math.min(failures, retries);
	// Each retry sleeps through a real timer (about 1 ms even at 0), and the runner awaits inputs one by one.
	const timerBound = expectedAttempts > 1;
	return {
		maxBatchSize: timerBound ? 16 : 1024,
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
			const decide = (failure, number) => {
				decisions.push([failure, number]);
				return number !== stop;
			};
			const options = {
				retries,
				minDelay: 0,
				maxDelay: 0,
				jitter: false,
				signal: withSignal ? new AbortController().signal : undefined,
				shouldRetry: failures
					? asyncPolicy
						? async (failure, number) => decide(failure, number)
						: decide
					: undefined,
			};
			const work = asyncWork ? async (number) => attempt(number) : attempt;
			return { work, options, value, error, attempts, decisions };
		}),
		run: ({ work, options }) => settle(retry(work, options)),
		async validate(seed) {
			for (const input of this.prepare({ seed, offset: seed % 13, count: 3 })) {
				const outcome = await this.run(input);
				assert.deepEqual(
					input.attempts,
					Array.from({ length: expectedAttempts }, (_, i) => i + 1),
				);
				if (succeeds) {
					assert.deepEqual(outcome, { value: input.value + expectedAttempts });
				} else {
					assert.deepEqual(Object.keys(outcome), ["error"]);
					assert.equal(outcome.error, input.error);
				}
				assert.equal(input.decisions.length, stop ? 1 : expectedDecisions);
				for (const [i, [failure, number]] of input.decisions.entries()) {
					assert.equal(failure, input.error);
					assert.equal(number, i + 1);
				}
			}
			await checkRetryAbort(retry);
		},
	};
}

async function checkRetryAbort(retry) {
	const controller = new AbortController();
	const reason = new Error("stopped");
	controller.abort(reason);
	let calls = 0;
	const outcome = await settle(
		retry(
			() => {
				calls++;
				return 1;
			},
			{ minDelay: 0, jitter: false, signal: controller.signal },
		),
	);
	assert.deepEqual(outcome, { error: reason });
	assert.equal(calls, 0);
}

function timeoutCase({ withSignal = false, rejects = false }, timeout) {
	return {
		maxBatchSize: 1024,
		async: true,
		prepare: batch((value) => {
			const error = rejects ? new Error(`late ${value}`) : undefined;
			const promise = rejects ? Promise.reject(error) : Promise.resolve(value);
			promise.catch(() => {});
			const options = withSignal
				? { signal: new AbortController().signal }
				: undefined;
			return { promise, options, value, error };
		}),
		run: ({ promise, options }) => settle(timeout(promise, heldWait, options)),
		async validate(seed) {
			for (const input of this.prepare({ seed, offset: seed % 13, count: 3 })) {
				const outcome = await this.run(input);
				assert.deepEqual(
					outcome,
					rejects ? { error: input.error } : { value: input.value },
				);
			}
			await checkTimeoutAbort(timeout);
		},
	};
}

async function checkTimeoutAbort(timeout) {
	const controller = new AbortController();
	const reason = new Error("stopped");
	controller.abort(reason);
	const pending = new Promise(() => {});
	const outcome = await settle(
		timeout(pending, heldWait, { signal: controller.signal }),
	);
	assert.deepEqual(outcome, { error: reason });
}

export function makeCase(entry, apiObject) {
	if (!entry) throw new RangeError("Unknown async case");
	const fn = apiObject[entry.api];
	if (typeof fn !== "function")
		throw new TypeError(`Missing async export: ${entry.api}`);
	switch (entry.api) {
		case "retry":
			return retryCase(entry, fn);
		case "timeout":
			return timeoutCase(entry, fn);
		default:
			throw new RangeError(`Unknown async API: ${entry.api}`);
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
