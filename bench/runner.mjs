import { once } from "node:events";
import { Session } from "node:inspector/promises";
import { cpus } from "node:os";
import { hrtime } from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { parentPort, Worker, workerData } from "node:worker_threads";

const DEFAULT_WINDOW = 4096;
const MAX_BATCH_OPS = 2 ** 22;
const MAX_WINDOWS = 4096;
const DEFAULT_MIN_BATCH_NS = 5_000_000;
const LONG_MIN_BATCH_NS = 15_000_000;
const TARGET_WALL_NS = 25_000_000;
const MAX_TARGET_WALL_NS = 30_000_000;
const BATCH_WALL_GUARD_NS = 250_000_000;
const MAX_BATCH_GROWTH = 4;
const CALIBRATION_HEADROOM = 1.2;
const WALL_COUNT_TOLERANCE = 1.1;
const CALIBRATION_REPEATS = 3;
const MAX_CALIBRATION_STEPS = 64;
const MIN_WARMUP_BATCHES = 10;
const MAX_WARMUP_BATCHES = 250;
const WARMUP_PLAN_EVERY = 5;
const MIN_WARMUP_NS = 100_000_000;
const MIN_CAPPED_WARMUP_WALL_NS = 100_000_000;
const MIN_CAPPED_WARMUP_OPS = 32;
const MAX_WARMUP_DRIFT = 0.05;
const CLOCK_PROBES = 257;
const MIN_CLOCK_MULTIPLE = 3;
const BOOTSTRAP_RESAMPLES = 10_000;
const ALLOCATION_INTERVAL = 4096;
const ALLOCATION_TARGET_WALL_NS = 15_000_000;
const SINK = Symbol("benchmark outputs");
const SIDES = ["candidate", "baseline"];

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
	for (const { candidate, baseline } of pairs) {
		if (
			!Number.isSafeInteger(candidate?.ops) ||
			candidate.ops < 1 ||
			candidate.ops !== baseline?.ops ||
			![candidate.ns, baseline.ns].every((ns) => Number.isFinite(ns) && ns > 0)
		) {
			throw new RangeError(
				"Expected complete pairs with equal operation counts",
			);
		}
	}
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
	const { minBatchNs = DEFAULT_MIN_BATCH_NS } = adapter;
	if (minBatchNs !== DEFAULT_MIN_BATCH_NS && minBatchNs !== LONG_MIN_BATCH_NS) {
		throw new RangeError("minBatchNs must be 5000000 or 15000000");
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
	return { adapter, capacity, minBatchNs };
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

async function timeBatch(adapter, { seed, ops, window, allowZeroDuration }) {
	let ns = 0;
	const wallStart = hrtime.bigint();
	for (let offset = 0; offset < ops; offset += window) {
		if (offset > 0) {
			const wallNs = Number(hrtime.bigint() - wallStart);
			if (wallNs > BATCH_WALL_GUARD_NS) {
				throw new Error(
					`Batch wall guard reached at ${wallNs} ns after ${offset} of ${ops} operations`,
				);
			}
		}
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
	if (ns < 0 || (ns === 0 && !allowZeroDuration))
		throw new Error("Nonpositive batch duration");
	return {
		ns,
		ops,
		wallNs: Number(hrtime.bigint() - wallStart),
		windows: Math.ceil(ops / window),
	};
}

async function sampleBatch(session, adapter, { seed, ops, window }) {
	const windows = [];
	const wallStart = hrtime.bigint();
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
		wallNs: Number(hrtime.bigint() - wallStart),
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

function measureClock() {
	const empty = Array.from({ length: CLOCK_PROBES }, () => {
		const start = hrtime.bigint();
		return Number(hrtime.bigint() - start);
	});
	return stats(empty).median;
}

function serve(spec) {
	let loaded;
	parentPort.on("message", async ({ action, batch, quick, seed }) => {
		try {
			loaded ??= await load(spec);
			const { adapter, capacity, minBatchNs } = loaded;
			let value;
			if (action === "capacity")
				value = { capacity, minBatchNs, clockNs: measureClock() };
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
		config: structuredClone(spec.config),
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

function batchPlan(
	pairs,
	window,
	batchLimit,
	minBatchNs,
	wallUpperBound,
	lowerOps,
) {
	const { ops: limit, reason: limitReason } = batchLimit;
	const ops = pairs[0].candidate.ops;
	const medians = Object.fromEntries(
		SIDES.map((side) => [
			side,
			{
				ns: stats(pairs.map((pair) => pair[side].ns)).median,
				wallNs: stats(pairs.map((pair) => pair[side].wallNs)).median,
			},
		]),
	);
	const hasZero = pairs.some((pair) =>
		SIDES.some((side) => pair[side].ns === 0),
	);
	const fastestNs = hasZero
		? 0
		: Math.min(medians.candidate.ns, medians.baseline.ns);
	const slowestNs = Math.max(medians.candidate.ns, medians.baseline.ns);
	const wallNs = Math.max(medians.candidate.wallNs, medians.baseline.wallNs);
	const scaleToMinimum =
		fastestNs > 0 ? Math.ceil((ops * minBatchNs) / fastestNs) / ops : null;
	const projectedWallNs =
		scaleToMinimum === null ? null : wallNs * scaleToMinimum;
	const projectedActiveNs =
		scaleToMinimum === null ? null : slowestNs * scaleToMinimum;
	const wallLimited =
		projectedWallNs === null || projectedWallNs > MAX_TARGET_WALL_NS;
	const wallOps = Math.max(
		1,
		Math.floor(
			(ops * (wallLimited ? TARGET_WALL_NS : MAX_TARGET_WALL_NS)) / wallNs,
		),
	);
	const reasons = [];
	let nextOps = ops;
	if (wallNs > MAX_TARGET_WALL_NS && ops > 1) {
		nextOps =
			lowerOps > 0 && lowerOps < ops
				? Math.floor((lowerOps + ops) / 2)
				: Math.max(1, Math.floor((ops * TARGET_WALL_NS) / wallNs));
		if (
			pairs.length === CALIBRATION_REPEATS &&
			(!wallUpperBound || ops < wallUpperBound.ops)
		) {
			wallUpperBound = { ops, wallNs };
		}
	} else if (fastestNs < minBatchNs) {
		const growthCeiling = wallUpperBound
			? Math.floor((ops + wallUpperBound.ops) / 2)
			: limit;
		let growthTarget = wallOps;
		if (wallLimited) {
			const windowEnd = Math.ceil(ops / window) * window;
			const wallHeadroom = MAX_TARGET_WALL_NS - wallNs;
			// More calls in the last window can share its existing setup.
			const windowOps =
				slowestNs > 0
					? ops + Math.floor((ops * wallHeadroom) / slowestNs)
					: limit;
			const probeOps = Math.min(windowEnd, windowOps, limit);
			if (wallHeadroom >= 0 && probeOps > ops) {
				growthTarget = Math.max(wallOps, probeOps);
			} else if (wallOps <= ops * WALL_COUNT_TOLERANCE) {
				growthTarget = ops;
			}
		}
		if (ops === limit) reasons.push(limitReason);
		if (growthTarget <= ops || (wallUpperBound && growthCeiling <= ops)) {
			reasons.push(
				projectedActiveNs > MAX_TARGET_WALL_NS ? "asymmetry" : "setup",
			);
		}
		if (reasons.length === 0) {
			nextOps = Math.min(
				growthCeiling,
				growthTarget,
				ops * MAX_BATCH_GROWTH,
				scaleToMinimum === null
					? limit
					: Math.ceil(ops * scaleToMinimum * CALIBRATION_HEADROOM),
			);
		}
	}
	return {
		ops,
		nextOps,
		mode: reasons.length ? "capped" : "nominal",
		reasons,
		medians,
		projectedWallNs,
		projectedActiveNs,
		...(wallUpperBound && { wallUpperBound }),
	};
}

function warmupEvidence(batches, mode, ops) {
	const stable = {};
	const drift = {};
	const totals = {};
	const unmet = [];
	const recent = batches.slice(-MIN_WARMUP_BATCHES);
	if (recent.length < MIN_WARMUP_BATCHES) unmet.push("batches");
	const matching =
		recent.length === MIN_WARMUP_BATCHES &&
		recent.every((pair) => SIDES.every((side) => pair[side].ops === ops));
	let pairedWallNs = 0;
	for (const side of SIDES) {
		const total = { ns: 0, wallNs: 0, ops: 0 };
		for (const pair of batches) {
			total.ns += pair[side].ns;
			total.wallNs += pair[side].wallNs;
			total.ops += pair[side].ops;
		}
		totals[side] = total;
		pairedWallNs += total.wallNs;
		if (mode === "nominal" && total.ns < MIN_WARMUP_NS)
			unmet.push(`${side}.ns`);
		if (mode === "capped" && total.ops < MIN_CAPPED_WARMUP_OPS) {
			unmet.push(`${side}.ops`);
		}
		drift[side] = null;
		stable[side] = null;
		if (matching) {
			const rates = recent.map((pair) => pair[side].ns / ops);
			const half = MIN_WARMUP_BATCHES / 2;
			const beforeNsPerOp = stats(rates.slice(0, half)).median;
			const afterNsPerOp = stats(rates.slice(half)).median;
			const fraction =
				Math.abs(afterNsPerOp - beforeNsPerOp) /
				Math.min(beforeNsPerOp, afterNsPerOp);
			drift[side] = { beforeNsPerOp, afterNsPerOp, fraction };
			stable[side] = fraction <= MAX_WARMUP_DRIFT;
		}
		if (stable[side] !== true) unmet.push(`${side}.stable`);
	}
	if (mode === "capped" && pairedWallNs < MIN_CAPPED_WARMUP_WALL_NS) {
		unmet.push("pairedWallNs");
	}
	return { mode, stable, drift, totals, pairedWallNs, unmet };
}

function timingResolution(pairs, side, clockNs) {
	const activeNsPerWindow = pairs.map(
		(pair) => pair[side].ns / pair[side].windows,
	);
	const medianNsPerWindow = stats(activeNsPerWindow).median;
	return {
		clockNs,
		medianNsPerWindow,
		multiple: clockNs > 0 ? medianNsPerWindow / clockNs : null,
		belowFloorPairs: activeNsPerWindow.filter(
			(ns) => ns < clockNs * MIN_CLOCK_MULTIPLE,
		).length,
		maxClockShare: clockNs / Math.min(...activeNsPerWindow),
	};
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
	if (specs.some((spec) => spec.config?.caseId !== caseId)) {
		throw new TypeError(
			"Both adapters must set config.caseId to the report caseId",
		);
	}
	const pairCount = quick ? 3 : 31;
	const randomSeed = random(seed);
	const validationSeed = random(randomSeed());
	const calibrationSeed = random(randomSeed());
	const warmupSeed = random(randomSeed());
	const timingSeed = random(randomSeed());
	const allocationSeed = randomSeed();
	const cores = cpus();
	const report = {
		schema: 2,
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
			minBatchNs: DEFAULT_MIN_BATCH_NS,
			targetWallNs: TARGET_WALL_NS,
			maxTargetWallNs: MAX_TARGET_WALL_NS,
			batchWallGuardNs: BATCH_WALL_GUARD_NS,
			maxBatchGrowth: MAX_BATCH_GROWTH,
			calibrationHeadroom: CALIBRATION_HEADROOM,
			wallCountTolerance: WALL_COUNT_TOLERANCE,
			maxBatchOps: MAX_BATCH_OPS,
			maxWindows: MAX_WINDOWS,
			calibrationRepeats: CALIBRATION_REPEATS,
			maxCalibrationSteps: MAX_CALIBRATION_STEPS,
			minWarmupNs: MIN_WARMUP_NS,
			minCappedWarmupWallNs: MIN_CAPPED_WARMUP_WALL_NS,
			minCappedWarmupOps: MIN_CAPPED_WARMUP_OPS,
			minWarmupBatches: MIN_WARMUP_BATCHES,
			maxWarmupBatches: MAX_WARMUP_BATCHES,
			warmupPlanEvery: WARMUP_PLAN_EVERY,
			warmupCheckEvery: 1,
			maxWarmupDrift: MAX_WARMUP_DRIFT,
			clockProbes: CLOCK_PROBES,
			minClockMultiple: MIN_CLOCK_MULTIPLE,
			pairCount,
			requestTimeoutMs,
			bootstrapResamples: BOOTSTRAP_RESAMPLES,
			allocationIntervalBytes: ALLOCATION_INTERVAL,
			allocationTargetWallNs: ALLOCATION_TARGET_WALL_NS,
		},
		status: "invalid",
		validationSeeds: [],
		calibration: { beforeWarmup: [], afterWarmup: [] },
		warmup: { batches: [] },
		pairs: [],
		allocations: {},
	};
	const workers = [];
	let phase = "worker startup";
	let activeSeed;
	let activeSide;
	let ops;

	function ask(index, message) {
		activeSide = SIDES[index];
		return request(workers[index], message, requestTimeoutMs);
	}

	try {
		const capacities = [];
		const clocks = {};
		for (const [index, spec] of specs.entries()) {
			const side = SIDES[index];
			activeSide = side;
			workers.push(startWorker(spec));
			const { capacity, minBatchNs, clockNs } = await ask(index, {
				action: "capacity",
			});
			capacities.push(capacity);
			report.policy.minBatchNs = Math.max(report.policy.minBatchNs, minBatchNs);
			clocks[side] = clockNs;
		}
		const window = Math.min(...capacities, MAX_BATCH_OPS);
		report.window = window;
		const limit = Math.min(MAX_BATCH_OPS, window * MAX_WINDOWS);
		const limitReason =
			limit === MAX_BATCH_OPS ? "operation-limit" : "window-limit";
		const batchLimit = { ops: limit, reason: limitReason };
		report.batchLimit = batchLimit;
		report.clockNs = clocks;

		phase = "validation";
		for (let i = 0; i < 3; i++) {
			activeSeed = validationSeed();
			for (const index of SIDES.keys()) {
				await ask(index, { action: "validate", seed: activeSeed });
			}
			report.validationSeeds.push(activeSeed);
		}

		async function takePair(ops, samples, drawSeed, allowZeroDuration = false) {
			const batch = { seed: drawSeed(), ops, window, allowZeroDuration };
			const order = (samples.length + seed) % 2 === 0 ? [0, 1] : [1, 0];
			const pair = { seed: batch.seed, order: order[0] === 0 ? "AB" : "BA" };
			activeSeed = batch.seed;
			samples.push(pair);
			for (const index of order) {
				pair[SIDES[index]] = await ask(index, { action: "time", batch });
			}
			activeSide = undefined;
			return pair;
		}

		let wallUpperBound;
		function planBatch(probes, lowerOps = 0) {
			const plan = batchPlan(
				probes,
				window,
				batchLimit,
				report.policy.minBatchNs,
				wallUpperBound,
				lowerOps,
			);
			wallUpperBound = plan.wallUpperBound;
			return plan;
		}

		async function calibrate(ops, samples) {
			let lowerOps = 0;
			for (let i = 0; i < MAX_CALIBRATION_STEPS; i++) {
				const probes = [await takePair(ops, samples, calibrationSeed, true)];
				let plan = planBatch(probes, lowerOps);
				if (plan.nextOps <= ops) {
					while (probes.length < CALIBRATION_REPEATS) {
						probes.push(await takePair(ops, samples, calibrationSeed, true));
					}
					plan = planBatch(probes, lowerOps);
				}
				if (plan.nextOps > ops) {
					lowerOps = ops;
				} else {
					for (const pair of probes) {
						const side = SIDES.find((side) => pair[side].ns === 0);
						if (side) {
							activeSeed = pair.seed;
							activeSide = side;
							throw new Error("Nonpositive batch duration");
						}
					}
				}
				if (plan.nextOps === ops) return plan;
				ops = plan.nextOps;
			}
			throw new Error("Batch calibration did not converge");
		}

		phase = "pre-warmup calibration";
		const before = await calibrate(1, report.calibration.beforeWarmup);
		report.calibration.initial = before;
		ops = before.ops;

		phase = "warmup";
		const { batches } = report.warmup;
		let plan = before;
		while (batches.length < MAX_WARMUP_BATCHES) {
			await takePair(ops, batches, warmupSeed);
			if (batches.length % WARMUP_PLAN_EVERY === 0) {
				// Recalibration can change the count between planning checks.
				const probes = batches.slice(-CALIBRATION_REPEATS);
				if (probes.every((pair) => pair.candidate.ops === ops))
					plan = planBatch(probes);
			} else if (batches.length < MIN_WARMUP_BATCHES) continue;
			const progress = warmupEvidence(batches, plan.mode, ops);
			Object.assign(report.warmup, progress);
			const ready = plan.nextOps === ops && progress.unmet.length === 0;
			ops = plan.nextOps;
			const recheckBound =
				batches.length === MIN_WARMUP_BATCHES && wallUpperBound !== undefined;
			if (!recheckBound && !ready && batches.length < MAX_WARMUP_BATCHES)
				continue;
			if (recheckBound) wallUpperBound = undefined;
			phase = "post-warmup calibration";
			plan = await calibrate(ops, report.calibration.afterWarmup);
			report.calibration.final = plan;
			ops = plan.ops;
			const warmup = warmupEvidence(batches, plan.mode, ops);
			Object.assign(report.warmup, warmup);
			phase = "warmup";
			if (!recheckBound && warmup.unmet.length === 0) break;
		}
		if (report.warmup.unmet.length > 0) {
			activeSeed = undefined;
			throw new Error(`Insufficient warmup: ${report.warmup.unmet.join(", ")}`);
		}

		phase = "timing";
		for (let i = 0; i < pairCount; i++)
			await takePair(ops, report.pairs, timingSeed);
		report.timing = summarizePairs(report.pairs, seed);
		report.timing.resolution = Object.fromEntries(
			SIDES.map((side) => [
				side,
				timingResolution(report.pairs, side, clocks[side]),
			]),
		);
		const { candidate: candidateResolution, baseline: baselineResolution } =
			report.timing.resolution;
		const [low, high] = report.timing.ratio.ci95;
		report.timing.clockSensitivity = {
			low: low * Math.max(0, 1 - candidateResolution.maxClockShare),
			high:
				baselineResolution.maxClockShare < 1
					? high / (1 - baselineResolution.maxClockShare)
					: null,
		};
		activeSeed = undefined;
		for (const side of SIDES) {
			const { multiple } = report.timing.resolution[side];
			if (multiple !== null && multiple < MIN_CLOCK_MULTIPLE) {
				activeSide = side;
				throw new Error(
					"Median timing window is too close to the clock overhead",
				);
			}
		}

		const allocationWindow = Math.min(window, 4096);
		const { final } = report.calibration;
		const wallNs = Math.max(
			final.medians.candidate.wallNs,
			final.medians.baseline.wallNs,
		);
		const allocationBatch = {
			seed: allocationSeed,
			ops: Math.min(
				ops,
				allocationWindow * (quick ? 1 : 8),
				Math.max(1, Math.floor((ops * ALLOCATION_TARGET_WALL_NS) / wallNs)),
			),
			window: allocationWindow,
		};
		report.allocationSeed = allocationBatch.seed;
		report.allocationBatch = allocationBatch;
		phase = "allocations";
		activeSeed = allocationBatch.seed;
		for (const [index, side] of SIDES.entries()) {
			report.allocations[side] = await ask(index, {
				action: "allocations",
				batch: allocationBatch,
				quick,
			});
		}
		report.status = "ok";
	} catch (error) {
		if (phase === "warmup") {
			const { batches, mode = report.calibration.initial.mode } = report.warmup;
			const completed = batches.filter(
				(pair) => pair.candidate && pair.baseline,
			);
			Object.assign(report.warmup, warmupEvidence(completed, mode, ops));
		}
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
