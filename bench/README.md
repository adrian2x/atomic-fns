# Paired benchmarks

Run on Node 26.15.0 on an idle host, one pair at a time. Each contender
loads its adapter in a separate V8 worker, and the runner dispatches batches
serially.

## Collect raw data for two local builds

This example collects raw data only. It does not rank builds or enforce
performance thresholds. A run with `status: "ok"` exits zero even if the
candidate regresses.

Run `npm run build` in each checkout. From the candidate checkout, use its
fixture for both builds so the inputs and expected outputs match. Save this
driver as `/tmp/compare-local.mjs`.

```js
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [baselineRoot, mode] = process.argv.slice(2);
const fileUrl = (...segments) => pathToFileURL(resolve(...segments)).href;
const fixtureUrl = fileUrl("bench/cases/array.mjs");
const caseId = "array/chunk/small-tail";
const descriptor = (implementationUrl) => ({
	module: fixtureUrl,
	exportName: "create",
	config: { caseId, implementationUrl },
});
const candidate = descriptor(fileUrl("dist/index.js"));
const baseline = descriptor(fileUrl(baselineRoot, "dist/index.js"));

if (mode === "--validate-only") {
	const { create } = await import(fixtureUrl);
	for (const { config } of [candidate, baseline]) {
		const adapter = await create(config);
		for (const seed of [42, 305419896, 4294967295])
			await adapter.validate(seed);
	}
} else {
	const { measurePair } = await import(fileUrl("bench/runner.mjs"));
	const report = await measurePair(candidate, baseline, {
		caseId,
		candidate: { label: "candidate", version: process.env.CANDIDATE_SHA },
		baseline: { label: "baseline", version: process.env.BASELINE_SHA },
		gitSha: process.env.CANDIDATE_SHA,
		seed: 42,
	});
	console.log(JSON.stringify(report));
	if (report.status !== "ok") process.exitCode = 1;
}
```

```sh
baseline=/absolute/path/to/baseline-checkout
node /tmp/compare-local.mjs "$baseline" --validate-only
CANDIDATE_SHA="$(git rev-parse HEAD)" BASELINE_SHA="$(git -C "$baseline" rev-parse HEAD)" \
	node /tmp/compare-local.mjs "$baseline" >> /tmp/atomic-fns-results.jsonl
```

`--validate-only` checks both builds with three seeds without timing.
Choose another fixture and case ID from its exported `cases` array to change
the workload. `caseId`, `gitSha`, and both `label`
and `version` fields are required nonempty strings. `seed` is an unsigned
32-bit integer. `quick` defaults to `false`. `requestTimeoutMs` is an
integer from 1 to 2,147,483,647 and defaults to 60,000.

## Fixture contract

Each descriptor takes an absolute `module` URL (a URL or string),
`exportName` naming a factory, and a structured-cloneable `config` object.
Both descriptors must set `config.caseId` to the report's `caseId`.
`measurePair` rejects missing or mismatched IDs before starting workers.
The worker calls `factory(config)` once and awaits its adapter. Each fixture
exports `cases`, `create({ caseId, implementationUrl })` for loading a build,
and `makeCase(entry, apiObject)` for supplying an equivalent API.

- `prepare({ seed, offset, count })` returns an indexable batch of exactly
  `count` inputs. Each input must depend only on the batch seed and its
  absolute index `offset + i`, regardless of how the batch is split. Both
  contenders must get equivalent inputs. Reuse read-only fixtures and
  prebuild a fresh receiver or one-shot iterable for each destructive call.
  Async preparation is supported.
- `run(input)` performs one operation and returns its result. Set `async`
  to `true` to await completion of each operation. Include required conversions
  and full iterator consumption in end-to-end adapters. Give iterator
  creation or timer scheduling its own case when it matters. For an expected
  exception, catch it in both adapters and return an outcome the validator
  can check.
- Optional `after(inputs, outputs, { seed, offset, count })` checks results or
  cleans up after a window, outside timing and allocation sampling. It can
  return a promise. Use it to settle or cancel background work before the
  next window when timing scheduling alone. The engine sinks every result
  even when this hook is absent. The array fixture checks the first input
  and result of each batch against an independently regenerated input at
  offset zero, including the expected error for invalid chunk width.
- Optional `maxBatchSize` limits inputs and outputs held in one window.
  It must be a positive safe integer and defaults to 4,096. Set a smaller cap for large fresh structures using
  their expected peak live size. Both sides use the smaller cap. A logical
  batch may span several windows. The engine sums the measured windows,
  excluding preparation, cleanup and worker traffic. Tiny windows increase
  clock overhead. A batch can use up to 4,096 windows and 4,194,304
  operations within the wall-time budget.
- Optional `minBatchNs` sets the active-time target per batch. Only
  `5_000_000` (the default) and `15_000_000` are valid. Both sides use the
  larger request. Declare it in the shared fixture by workload, independent
  of the contender, pass and timing results. Every `fromHex` and `fromBase64`
  case requests 15 ms to spread GC costs over more decode operations.
- Required `validate(seed)` runs on each worker's loaded adapter before
  calibration. Both workers get the same three distinct seeds. Use
  `this.prepare` to produce equivalent inputs and `this.run` to exercise
  the timed operation. Check the output and observable effects against a
  fixture oracle, including relevant order, mutation, errors, rollback and
  randomized invariants. Throw or reject on failure. Await validation work
  and settle or clean up any background work before returning. Results
  and effects can be inspected in the worker without serializing outputs.
  Use separate case IDs for narrower contracts.

## Results

Time and allocation per operation are reported per `run` call.

Calibration targets 5 or 15 ms of active time per side at a shared
operation count. It includes preparation and `after` in worker wall time
and grows by at most fourfold per step. When the target projects beyond 30 ms of
wall time, the proportional growth estimate targets 25 ms. Within the
current window, a probe can add more calls by treating setup as fixed and
estimating how many calls fit in the remaining time before 30 ms. The
smallest count above one with a confirmed wall median over 30 ms is an
exclusive upper bound. After ten warmup pairs the runner drops any cold
bound, recalibrates and continues warming up. Three probes at the same
count confirm any decision to shrink or stop. A calibration step with a
zero duration must grow to a measurable count. Warmup and timing require
positive batch durations. The runner stops before
starting another window if a batch has spent over 250 ms in a worker.
The request deadline covers any single window, including cleanup.

Each calibration has its own 64-step limit. Confirmation probes count
as part of the same step. If the operation count has not converged after
64 steps, the runner marks the run invalid with `Batch calibration did not converge`.

Nominal warmup requires 10 pairs and 100 ms of active time per side. Capped
warmup requires 10 pairs, 32 operations per side and 100 ms of summed
worker wall time across the two sides. A cap must come from an operation
or window limit, or setup or asymmetric active cost that prevents reaching
the active-time target within the wall budget. The runner first checks the
batch plan after five pairs. Starting at pair ten, both modes check stability
after every complete pair. The last ten consecutive pairs must all use the
final operation count. On each side the two adjacent five-pair medians in
ns/op must differ by at most 5%. The runner recalibrates
before timing and checks the minimums against the final mode. If the count
changes, warmup continues at the new count within the same 250-pair limit.
At the limit, any unmet minimum or stability requirement invalidates the
run before timing. The report sets `failure.phase` to `"warmup"` and lists
the reasons from `warmup.unmet` after `Insufficient warmup: ` in `failure.message`.

A five-pair check interval can miss stable windows between checks, especially
when allocating decoders alternate between faster and slower batches.

Timing records 31 adjacent pairs in alternating AB/BA order with the same
operation count in both sides of every pair. The low bit of the seed
chooses the first order. Timing seeds stay fixed when the number of warmup
or calibration batches changes. Each worker measures its clock with empty
timing brackets. With a positive empty-bracket median, median active time
per window below three times that worker's empty median invalidates the
comparison. The raw timing includes clock and loop overhead, which matter
most with small windows.

Save one JSON line per result in the caller's output directory. Each result
includes the case, commit, seed, versions, CPU and runtime, seeds validated
by both workers and the following fields in report schema 2.

- `policy.minBatchNs` records the shared active-time target in nanoseconds.
  `policy.warmupPlanEvery` gives the batch planning interval (five pairs)
  and `policy.warmupCheckEvery` gives the stability check interval (one
  pair) starting at `policy.minWarmupBatches`. `window` is the shared
  capacity and `batchLimit` records its combined operation/window cap as
  `{ ops, reason }`. `clockNs` has the two empty bracket medians.
- `calibration.beforeWarmup`, `calibration.afterWarmup`, `warmup.batches`
  and `pairs` hold raw `{ seed, order, candidate, baseline }` pairs.
  Each side has `{ ns, ops, wallNs, windows }`. The last pair in a failed
  phase can be partial.
- `calibration.initial` and `calibration.final` give the selected plans
  with `ops`, `nextOps`, `mode`, `reasons`, per-side `medians` of `ns`
  and `wallNs`, plus `projectedWallNs` and `projectedActiveNs`. The
  projections scale the larger wall and active medians, respectively,
  by `ceil(ops * policy.minBatchNs / fasterActiveMedian) / ops`.
  `mode` is `nominal` or `capped`. The structural cap reasons are
  `window-limit` and `operation-limit`. A wall-budget cap is `asymmetry`
  when the projected active time alone exceeds 30 ms at that target
  count, and `setup` otherwise. When calibration has an observed upper
  bound, `wallUpperBound` records its `{ ops, wallNs }`, using the larger
  of the two per-side wall medians from the three confirmation probes.
- `warmup` has `mode`, per-side `totals` of `ns`, `wallNs` and `ops`,
  `pairedWallNs`, and `unmet` with the criteria that fell short. The
  aggregates include every complete warmup pair, including on failure.
  Each side's `drift` contains `beforeNsPerOp`, `afterNsPerOp` and `fraction`.
  `stable` records each side's drift test. Drift and stability are null
  unless the last ten warmup pairs all use the selected operation count.
  `unmet` lists each side whose stability is `false` or `null` as
  `candidate.stable`, `baseline.stable` or both.
- `timing.candidateNsPerOp` and `timing.baselineNsPerOp` contain
  `median`, `q1`, `q3` and `iqr`. `timing.ratio` adds `samples` and
  `ci95` to those fields for paired candidate/baseline ratios. The interval
  uses 10,000 seeded bootstrap resamples. `timing.resolution` reports
  `clockNs`, `medianNsPerWindow`, `multiple`, `belowFloorPairs` and
  `maxClockShare` for each side. `multiple` is the active-window median
  divided by the empty-bracket median, or null if the empty median is
  zero. `maxClockShare` divides the empty median by the smallest active
  time per window across that side's pairs. With shares `a` (candidate)
  and `b` (baseline), `timing.clockSensitivity.low` is the raw lower
  confidence bound times `max(0, 1 - a)`, and `high` is the raw upper
  confidence bound divided by `1 - b`, or null for `b >= 1`. This varies
  only the contribution of the observed empty clock brackets. It tests
  the ratio for the end-to-end timed fixture, which includes loop work,
  adapter dispatch, input reads, output writes and any cost common to
  both sides. Common cost can pull the measured ratio toward one.
- `allocationBatch` gives the `seed`, `ops` and `window` used for both
  contenders. `allocations` contains each side's `operation`, `empty` and
  `calibration` samples.

Keep every timing sample from valid runs. A report has `status: "ok"` or
`"invalid"`. An invalid result carries `failure.phase`, `failure.side` and
`failure.seed` when applicable, `failure.name`, `failure.message` and
samples collected so far. Every worker request has its own deadline,
including adapter loading, validation and batches. On failure, the runner
requests termination of both workers and returns without waiting for blocked
native calls. Discard that process before measuring again. Record interruptions that prevent
JSON output. `quick: true` takes three timing pairs and reduces allocation
sampling for smoke checks. Calibration and warmup requirements apply in
both modes.

After timing, `node:inspector` separately samples allocations, including
objects collected by both minor and major GC. It reports raw window counts
of sampled events, V8's estimated bytes and both quantities per operation.
The empty loop uses the same sync or async mode, and calibration allocates a
256-slot dense array per operation. These are separate readings with no
subtraction. The pass limits operations using the final calibration's
observed cost and a 15 ms estimate for unsampled work per side. The
inspector adds overhead and each sample batch records its actual worker
wall time. Sample counts are statistical observations. External memory
and retained heap require separate measurements.

## Evaluate results manually

Rotate reference order, record missing or incomparable coverage, and
confirm winning references and borderline or noisy results in two fresh
process pairs. Use the same policy and pass
complete pairs from valid `report.pairs` arrays to `summarizePairs(pairs, seed)`
to recompute the timing statistics and seeded interval. Use full runs for
ranking. Apply 1.05 against 2.1 and 1.10 against the fastest matching
reference per shape in both modes. Keep invalid reports out of the
rankings. For a passing result, require `warmup.stable` to be `true` for
both sides and a non-null
`timing.clockSensitivity.high` at or below the threshold for the measured
fixture. Keep above-threshold estimates visible as regression signals and mark
unresolved results as inconclusive pending confirmation.
