# Paired benchmarks

Run on Node 26.15.0 on an idle host, one pair at a time. Each contender
loads its adapter in a separate V8 worker, and the runner dispatches batches
serially.

## Compare two local builds

Run `npm run build` in each checkout. From the candidate checkout, use its
fixture for both builds so the inputs and expected outputs match. Save this
driver as `/tmp/compare-local.mjs`.

```js
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [baselineRoot, mode] = process.argv.slice(2);
const fileUrl = (...segments) => pathToFileURL(resolve(...segments)).href;
const fixtureUrl = fileUrl("bench/cases/decimal.mjs");
const caseId = "decimal/divide/phase1-precision-500";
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
`exportName` naming a factory, and optional structured-cloneable `config`.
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
  even when this hook is absent.
- Optional `maxBatchSize` limits inputs and outputs held in one window.
  It must be a positive safe integer and defaults to 4,096. Set a smaller cap for large fresh structures using
  their expected peak live size. Both sides use the smaller cap. A logical
  batch may span several windows. The engine sums the measured windows,
  excluding preparation, cleanup and worker traffic. Tiny windows increase
  clock overhead. A case that cannot calibrate within 4,096 windows or
  4,194,304 operations reports a calibration failure.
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

Time and allocation per operation are reported per `run` call. For historical
growth cases, that means the whole build (up to one million inserts), full
traversal, or batch of 512 lookups. Decimal batch cases also report the whole
call, with `operationsPerCall` in the case metadata describing its member
operations where applicable.

The engine calibrates both sides to at least 5 ms, using matching operation
counts. Warmup checks the latest two five-batch medians in ns/op after at
least 10 batches and 100 ms of measured work per contender. It stops when
both differ by at most 5%, or reaches the 50-batch cap. At the cap,
`warmup.stable` records `false` for drift and `null` for insufficient
warmup on each side. Insufficient warmup invalidates the run.
After recalibration it records 31 adjacent pairs in alternating AB/BA order.
The low bit of the seed chooses the first order. Timing seeds stay fixed
when the number of warmup or calibration batches changes.

Save one JSON line per result in the caller's output directory. Each result
includes the case, commit, seed, versions, CPU and runtime, seeds validated
by both workers, raw warmup, calibration and
timing samples, medians, quartiles, IQR and paired candidate/baseline ratios.
The 95% interval uses 10,000 seeded bootstrap resamples of the paired ratios.
Keep every timing sample from valid runs. An invalid result carries its
failure phase, side and seed when applicable, error name and message, and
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
subtraction. Sample counts are statistical observations. External memory and
retained heap require separate measurements.

The comparison driver rotates reference order, records missing or
incomparable coverage, and confirms winning references and borderline or
noisy results in two fresh process pairs. Use the same policy and pass
complete pairs from valid `report.pairs` arrays to `summarizePairs(pairs, seed)`
to recompute the timing statistics and seeded interval. Apply 1.05 against 2.1
and 1.10 against the fastest matching reference per shape, with unresolved
intervals marked inconclusive.
