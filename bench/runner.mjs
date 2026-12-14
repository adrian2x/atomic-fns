import { once } from "node:events";
import { Session } from "node:inspector/promises";
import { cpus } from "node:os";
import { hrtime } from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { parentPort, Worker, workerData } from "node:worker_threads";

const DEFAULT_WINDOW = 4096;
const MAX_BATCH_OPS = 2 ** 22;
const MAX_WINDOWS = 4096;
const MIN_WARMUP_BATCHES = 10;
const MIN_WARMUP_NS = 100_000_000;
const BOOTSTRAP_RESAMPLES = 10_000;
const ALLOCATION_INTERVAL = 4096;
const SINK = Symbol("benchmark outputs");

function random(seed) {
	let value = seed;
	return () => {
		value = (value + 0x9e3779b9) >>> 0;
		let mixed = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
		mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
		return (mixed ^ (mixed >>> 16)) >>> 0;
	};
}

function quantile(sorted, fraction) {
	const index = (sorted.length - 1) * fraction;
	const lo = Math.floor(index);
	return sorted[lo] + (sorted[Math.ceil(index)] - sorted[lo]) * (index - lo);
}

function stats(values) {
	const sorted = values.toSorted((a, b) => a - b);
	const q1 = quantile(sorted, 0.25);
	const q3 = quantile(sorted, 0.75);
	return { median: quantile(sorted, 0.5), q1, q3, iqr: q3 - q1 };
}

export function summarizePairs(pairs, seed) {
	if (pairs.length === 0) throw new RangeError("No complete pairs");
	const candidate = pairs.map((pair) => pair.candidate.ns / pair.candidate.ops);
	const baseline = pairs.map((pair) => pair.baseline.ns / pair.baseline.ops);
	const ratios = candidate.map((ns, i) => ns / baseline[i]);
	const draw = random(seed);
	const medians = new Array(BOOTSTRAP_RESAMPLES);
	const resample = new Array(ratios.length);
	for (let i = 0; i < medians.length; i++) {
		for (let j = 0; j < resample.length; j++) {
			resample[j] = ratios[Math.floor((draw() / 2 ** 32) * ratios.length)];
		}
		resample.sort((a, b) => a - b);
		medians[i] = quantile(resample, 0.5);
	}
	medians.sort((a, b) => a - b);
	return {
		candidateNsPerOp: stats(candidate),
		baselineNsPerOp: stats(baseline),
		ratio: {
			...stats(ratios),
			samples: ratios,
			ci95: [quantile(medians, 0.025), quantile(medians, 0.975)],
		},
	};
}

async function load({ module, exportName, config }) {
	const factory = (await import(module))[exportName];
	const adapter = await factory(config);
	const capacity = adapter.maxBatchSize ?? DEFAULT_WINDOW;
	if (!Number.isSafeInteger(capacity) || capacity < 1) {
		throw new RangeError("maxBatchSize must be a positive safe integer");
	}
	if (
		typeof adapter.prepare !== "function" ||
		typeof adapter.run !== "function" ||
		typeof adapter.validate !== "function"
	) {
		throw new TypeError("Adapter must provide prepare, run and validate");
	}
	if (adapter.async !== undefined && typeof adapter.async !== "boolean") {
		throw new TypeError("Adapter async must be a boolean");
	}
	if (adapter.after !== undefined && typeof adapter.after !== "function") {
		throw new TypeError("Adapter after must be a function");
	}
	return { adapter, capacity };
}

function runSync(adapter, inputs, outputs) {
	for (let i = 0; i < outputs.length; i++) outputs[i] = adapter.run(inputs[i]);
}

async function runAsync(adapter, inputs, outputs) {
	for (let i = 0; i < outputs.length; i++)
		outputs[i] = await adapter.run(inputs[i]);
}

async function prepare(adapter, batch) {
	const inputs = await adapter.prepare(batch);
	if (inputs.length !== batch.count) {
		throw new RangeError("prepare returned the wrong number of inputs");
	}
	return inputs;
}

async function timeBatch(adapter, { seed, ops, window }) {
	let ns = 0;
	for (let offset = 0; offset < ops; offset += window) {
		const count = Math.min(window, ops - offset);
		const batch = { seed, offset, count };
		const inputs = await prepare(adapter, batch);
		const outputs = new Array(count);
		const asynchronous = adapter.async;
		const start = hrtime.bigint();
		if (asynchronous) await runAsync(adapter, inputs, outputs);
		else runSync(adapter, inputs, outputs);
		ns += Number(hrtime.bigint() - start);
		globalThis[SINK] = outputs;
		globalThis[SINK] = undefined;
		if (adapter.after) await adapter.after(inputs, outputs, batch);
	}
	if (ns <= 0) throw new Error("Nonpositive batch duration");
	return { ns, ops };
}

async function sampleBatch(session, adapter, { seed, ops, window }) {
	const windows = [];
	for (let offset = 0; offset < ops; offset += window) {
		const count = Math.min(window, ops - offset);
		const batch = { seed, offset, count };
		const inputs = await prepare(adapter, batch);
		const outputs = new Array(count);
		await session.post("HeapProfiler.startSampling", {
			samplingInterval: ALLOCATION_INTERVAL,
			includeObjectsCollectedByMajorGC: true,
			includeObjectsCollectedByMinorGC: true,
		});
		let profile;
		try {
			if (adapter.async) await runAsync(adapter, inputs, outputs);
			else runSync(adapter, inputs, outputs);
		} finally {
			globalThis[SINK] = outputs;
			try {
				({ profile } = await session.post("HeapProfiler.stopSampling"));
			} finally {
				globalThis[SINK] = undefined;
			}
		}
		if (adapter.after) await adapter.after(inputs, outputs, batch);
		windows.push({
			ops: count,
			samples: profile.samples.length,
			estimatedBytes: profile.samples.reduce(
				(sum, sample) => sum + sample.size,
				0,
			),
		});
	}
	const samples = windows.reduce((sum, sample) => sum + sample.samples, 0);
	const estimatedBytes = windows.reduce(
		(sum, sample) => sum + sample.estimatedBytes,
		0,
	);
	return {
		ops,
		windows,
		samples,
		estimatedBytes,
		samplesPerOp: samples / ops,
		estimatedBytesPerOp: estimatedBytes / ops,
	};
}

async function sampleAllocations(adapter, batch, quick) {
	const session = new Session();
	session.connect();
	try {
		const slots = 256;
		const calibration = await sampleBatch(
			session,
			{
				prepare: ({ count }) => new Array(count).fill(batch.seed),
				run: (seed) => new Array(slots).fill(seed),
			},
			{ ...batch, window: 128, ops: quick ? 128 : 1024 },
		);
		const empty = await sampleBatch(
			session,
			{
				prepare: ({ count }) => new Array(count).fill(undefined),
				async: adapter.async,
				run: adapter.async ? async (input) => input : (input) => input,
			},
			batch,
		);
		return {
			calibration: { ...calibration, arraySlotsPerOp: slots },
			empty,
			operation: await sampleBatch(session, adapter, batch),
		};
	} finally {
		session.disconnect();
	}
}

function errorDetails(error) {
	return {
		name: String(error?.name ?? "Error"),
		message: String(error?.message ?? error),
	};
}

function serve(spec) {
	let loaded;
	parentPort.on("message", async ({ action, batch, quick, seed }) => {
		try {
			loaded ??= await load(spec);
			const { adapter, capacity } = loaded;
			let value;
			if (action === "capacity") value = capacity;
			else if (action === "validate") await adapter.validate(seed);
			else if (action === "time") value = await timeBatch(adapter, batch);
			else value = await sampleAllocations(adapter, batch, quick);
			parentPort.postMessage({ value });
		} catch (error) {
			parentPort.postMessage({ error: errorDetails(error) });
		}
	});
}

if (workerData?.benchAdapter && parentPort) serve(workerData.benchAdapter);

function startWorker(benchAdapter) {
	const worker = new Worker(new URL(import.meta.url), {
		workerData: { benchAdapter },
		execArgv: process.execArgv.filter((arg) => !arg.startsWith("--input-type")),
	});
	worker.on("error", () => {});
	return worker;
}

async function request(worker, message, timeoutMs) {
	if (worker.threadId === -1) throw new Error("Benchmark worker exited");
	worker.postMessage(message);
	const cancel = new AbortController();
	const { signal } = cancel;
	try {
		const { value, error } = await Promise.race([
			once(worker, "message", { signal }).then(([value]) => value),
			once(worker, "exit", { signal }).then(([code]) => {
				throw new Error(`Benchmark worker exited (${code})`);
			}),
			delay(timeoutMs, undefined, { signal }).then(() => {
				throw new Error(
					`Benchmark worker request timed out after ${timeoutMs} ms`,
				);
			}),
		]);
		if (error)
			throw Object.assign(new Error(error.message), { name: error.name });
		return value;
	} finally {
		cancel.abort();
	}
}

function describe(spec) {
	if (typeof spec.exportName !== "string" || !spec.exportName) {
		throw new TypeError("An adapter exportName is required");
	}
	return {
		exportName: spec.exportName,
		module: new URL(spec.module).href,
		config: spec.config,
	};
}

function metadata({ label, version }) {
	if (
		typeof label !== "string" ||
		!label ||
		typeof version !== "string" ||
		!version
	) {
		throw new TypeError("Contender label and version are required");
	}
	return { label, version };
}

function warmupStability(batches, side) {
	if (
		batches.length < MIN_WARMUP_BATCHES ||
		batches.reduce((sum, pair) => sum + pair[side].ns, 0) < MIN_WARMUP_NS
	) {
		return null;
	}
	const rates = batches
		.slice(-MIN_WARMUP_BATCHES)
		.map((pair) => pair[side].ns / pair[side].ops);
	const before = stats(rates.slice(0, 5)).median;
	const after = stats(rates.slice(5)).median;
	return Math.abs(after - before) <= Math.min(before, after) * 0.05;
}

export async function measurePair(candidate, baseline, options) {
	const {
		caseId,
		gitSha,
		seed,
		quick = false,
		requestTimeoutMs = 60_000,
	} = options;
	if (
		typeof caseId !== "string" ||
		!caseId ||
		typeof gitSha !== "string" ||
		!gitSha ||
		seed !== seed >>> 0 ||
		typeof quick !== "boolean"
	) {
		throw new TypeError(
			"Expected caseId, gitSha, uint32 seed and optional quick boolean",
		);
	}
	if (
		!Number.isInteger(requestTimeoutMs) ||
		requestTimeoutMs < 1 ||
		requestTimeoutMs > 2 ** 31 - 1
	) {
		throw new RangeError(
			"requestTimeoutMs must be between 1 and 2147483647 ms",
		);
	}
	const specs = [describe(candidate), describe(baseline)];
	const minBatchNs = 5_000_000;
	const maxWarmupBatches = 50;
	const pairCount = quick ? 3 : 31;
	const randomSeed = random(seed);
	const validationSeed = random(randomSeed());
	const calibrationSeed = random(randomSeed());
	const warmupSeed = random(randomSeed());
	const timingSeed = random(randomSeed());
	const allocationSeed = randomSeed();
	const cores = cpus();
	const report = {
		schema: 1,
		caseId,
		gitSha,
		seed,
		quick,
		startedAt: new Date().toISOString(),
		candidate: metadata(options.candidate),
		baseline: metadata(options.baseline),
		host: {
			node: process.version,
			v8: process.versions.v8,
			platform: process.platform,
			arch: process.arch,
			cpu: cores[0]?.model ?? "unknown",
			logicalCpus: cores.length,
		},
		policy: {
			minBatchNs,
			minWarmupNs: MIN_WARMUP_NS,
			minWarmupBatches: MIN_WARMUP_BATCHES,
			maxWarmupBatches,
			pairCount,
			requestTimeoutMs,
			bootstrapResamples: BOOTSTRAP_RESAMPLES,
			allocationIntervalBytes: ALLOCATION_INTERVAL,
		},
		status: "invalid",
		validationSeeds: [],
		calibration: { beforeWarmup: [], afterWarmup: [] },
		warmup: { batches: [] },
		pairs: [],
		allocations: {},
	};
	const sides = ["candidate", "baseline"];
	const workers = [];
	let phase = "worker startup";
	let activeSeed;
	let activeSide;

	function ask(index, message) {
		activeSide = sides[index];
		return request(workers[index], message, requestTimeoutMs);
	}

	try {
		const capacities = [];
		for (const [index, spec] of specs.entries()) {
			activeSide = sides[index];
			workers.push(startWorker(spec));
			capacities.push(await ask(index, { action: "capacity" }));
		}
		const window = Math.min(...capacities, MAX_BATCH_OPS);
		report.window = window;
		const limit = Math.min(MAX_BATCH_OPS, window * MAX_WINDOWS);

		phase = "validation";
		for (let i = 0; i < 3; i++) {
			activeSeed = validationSeed();
			for (const index of sides.keys()) {
				await ask(index, { action: "validate", seed: activeSeed });
			}
			report.validationSeeds.push(activeSeed);
		}

		async function takePair(ops, samples, drawSeed) {
			const batch = { seed: drawSeed(), ops, window };
			const order = (samples.length + seed) % 2 === 0 ? [0, 1] : [1, 0];
			const pair = { seed: batch.seed, order: order[0] === 0 ? "AB" : "BA" };
			activeSeed = batch.seed;
			samples.push(pair);
			for (const index of order) {
				pair[sides[index]] = await ask(index, { action: "time", batch });
			}
			activeSide = undefined;
			return pair;
		}

		async function calibrate(ops, samples) {
			while (true) {
				const pair = await takePair(ops, samples, calibrationSeed);
				const fastest = Math.min(pair.candidate.ns, pair.baseline.ns);
				if (fastest >= minBatchNs) return ops;
				if (ops === limit)
					throw new Error("Batch limit reached before minimum duration");
				ops = growBatch(ops, fastest);
			}
		}

		function growBatch(ops, fastest) {
			const scale = Math.min(8, (1.2 * minBatchNs) / fastest);
			return Math.min(limit, Math.ceil(ops * scale));
		}

		phase = "pre-warmup calibration";
		let ops = await calibrate(1, report.calibration.beforeWarmup);

		phase = "warmup";
		const { batches } = report.warmup;
		for (let i = 0; i < maxWarmupBatches; i++) {
			const pair = await takePair(ops, batches, warmupSeed);
			const candidateStable = warmupStability(batches, "candidate");
			const baselineStable = warmupStability(batches, "baseline");
			report.warmup.stable = {
				candidate: candidateStable,
				baseline: baselineStable,
			};
			if (candidateStable && baselineStable) break;
			const fastest = Math.min(pair.candidate.ns, pair.baseline.ns);
			if (fastest < minBatchNs) ops = growBatch(ops, fastest);
		}
		const shortSides = sides.filter(
			(side) => report.warmup.stable[side] === null,
		);
		if (shortSides.length > 0) {
			if (shortSides.length === 1) activeSide = shortSides[0];
			throw new Error("Warmup cap reached before minimum batches or duration");
		}

		phase = "post-warmup calibration";
		ops = await calibrate(ops, report.calibration.afterWarmup);
		phase = "timing";
		for (let i = 0; i < pairCount; i++)
			await takePair(ops, report.pairs, timingSeed);
		report.timing = summarizePairs(report.pairs, seed);

		const allocationWindow = Math.min(window, 4096);
		const allocationBatch = {
			seed: allocationSeed,
			ops: Math.min(ops, allocationWindow * (quick ? 1 : 8)),
			window: allocationWindow,
		};
		report.allocationSeed = allocationBatch.seed;
		phase = "allocations";
		activeSeed = allocationBatch.seed;
		for (const [index, side] of sides.entries()) {
			report.allocations[side] = await ask(index, {
				action: "allocations",
				batch: allocationBatch,
				quick,
			});
		}
		report.status = "ok";
	} catch (error) {
		report.failure = {
			phase,
			seed: activeSeed ?? null,
			side: activeSide ?? null,
			...errorDetails(error),
		};
	} finally {
		const stopped = Promise.allSettled(
			workers.map((worker) => worker.terminate()),
		);
		// Native calls can delay shutdown past a failed request's deadline.
		if (report.status === "ok") await stopped;
		else for (const worker of workers) worker.unref();
	}
	return report;
}
