import assert from "node:assert/strict";

const apis = ["countBy", "orderBy", "minBy", "maxBy"];

function row(api, shape, size, input, key = "value", extra = {}) {
	return { id: `projection/${api}/${shape}`, api, size, input, key, ...extra };
}

function errorRow(api, error, throws = "TypeError", input = "array") {
	return row(api, error, input === "generator" ? 3 : 8, input, "value", {
		error,
		throws,
	});
}

export const cases = [
	...apis.flatMap((api) => [
		row(api, "empty", 0, "array"),
		row(api, "null-source", 0, "null"),
		row(api, "undefined-source", 0, "undefined"),
		row(api, "singleton", 1, "array"),
		row(api, "small-shuffled", 8, "array"),
		row(api, "medium-ordered", 128, "array", "value", { layout: "ordered" }),
		row(api, "medium-reverse", 128, "array", "value", { layout: "reverse" }),
		row(api, "large-shuffled", 4096, "array"),
		row(api, "duplicate-rows", 128, "rows", "primary"),
		row(api, "float64", 128, "float64"),
		row(api, "unicode-string", 128, "string"),
		row(api, "map-values", 128, "map", "primary"),
		row(api, "native-set", 128, "set", api === "countBy" ? "set-key" : "value"),
		row(api, "mixed-record-values", 128, "record", "primary"),
		row(api, "plain-record", 128, "plain-record"),
		row(api, "class-instance", 3, "instance"),
		row(api, "generator", 128, "generator", "primary"),
		row(api, "sparse", 128, "sparse"),
		row(api, "large-sparse", 128, "sparse", "value", { slots: 100_001 }),
		row(api, "array-length-snapshot", 3, "array", "value", {
			effect: "length",
		}),
		row(api, "sparse-key-snapshot", 4, "sparse", "value", { effect: "sparse" }),
		row(api, "record-key-snapshot", 4, "record", "value", { effect: "record" }),
		errorRow(api, "invalid-callback"),
	]),
	row("countBy", "property-keys", 128, "rows", "property"),
	row("countBy", "map-key-buckets", 128, "map", "map-key"),
	row("countBy", "string-code-point-index", 128, "string", "index"),
	row("orderBy", "single-desc", 128, "rows", "primary", { orders: ["desc"] }),
	row("orderBy", "two-keys-asc-desc", 4096, "rows", "primary", {
		orders: ["asc", "desc"],
		secondary: true,
	}),
	row("orderBy", "two-keys-desc-asc", 128, "map", "primary", {
		orders: ["desc", "asc"],
		secondary: true,
	}),
	row("orderBy", "partial-directions", 128, "rows", "primary", {
		orders: ["desc"],
		secondary: true,
	}),
	row("orderBy", "zero-keys", 8, "rows", "none"),
	row("orderBy", "one-projection-per-key", 8, "rows", "primary", {
		orders: ["asc", "desc"],
		secondary: true,
		effect: "project-once",
	}),
	row("orderBy", "phase1-team-score", 2048, "team-score", "team", {
		orders: ["asc", "desc"],
		secondary: true,
	}),
	row("orderBy", "numeric-nullish-desc", 128, "numeric-keys", "primary", {
		orders: ["desc"],
	}),
	errorRow("orderBy", "invalid-key-list"),
	errorRow("orderBy", "invalid-order-list"),
	errorRow("orderBy", "extra-directions"),
	errorRow("orderBy", "invalid-direction"),
	...["orderBy", "minBy", "maxBy"].flatMap((api) => [
		row(api, "numeric-nullish", 128, "numeric-keys", "primary"),
		row(api, "all-nullish", 8, "numeric-keys", "primary", { allNullish: true }),
		row(api, "bigint-precision", 8, "precise-keys", "primary"),
		errorRow(api, "nan-key", "RangeError"),
		errorRow(api, "mixed-key-types"),
		errorRow(api, "unsupported-key-type"),
		errorRow(api, "stream-nan-key", "RangeError", "generator"),
	]),
];

const characters = ["A", "a", "z", "é", "𐐷", "😀"];
const mixedKeys = [
	-Infinity,
	-1n,
	0,
	0n,
	2.5,
	9007199254740992,
	9007199254740993n,
	Infinity,
	null,
	undefined,
];
const propertyKeys = ["__proto__", Symbol("group"), "2", 2, "constructor"];
const identity = (value) => value;
const primary = (value) => value?.primary;
const primaryOrNote = (value) =>
	typeof value === "string" ? value : value.primary;
const secondary = (value) => value.secondary;
const team = (value) => value.team;
const score = (value) => value.score;
const mapBucket = (_, key) => key % 7;
const setBucket = (_, key) => `id:${key}`;
const propertyBucket = (value) => propertyKeys[value.primary % 5];

class Scorecard {
	constructor(home, away, overtime) {
		this.home = home;
		this.away = away;
		this.overtime = overtime;
	}
}

function random(seed, index) {
	let state = (seed ^ Math.imul(index, 0x85ebca6b)) >>> 0;
	return () => {
		state = (state + 0x9e3779b9) >>> 0;
		const mixed = Math.imul(state ^ (state >>> 16), 0x21f0aaad);
		const bits = Math.imul(mixed ^ (mixed >>> 15), 0x735a2d97);
		return (bits ^ (bits >>> 15)) >>> 0;
	};
}

function* stream(values, state) {
	try {
		yield* values;
		state.exhausted = true;
	} finally {
		state.closed = true;
	}
}

function sparseSlots(entry) {
	if (entry.effect === "sparse") return 4097;
	return entry.slots ?? (entry.size - 1) * 32 + 1;
}

function fixture(entry, seed, index) {
	const draw = random(seed, index);
	const base = draw() % 8192;
	const { size, input, effect, error, layout } = entry;
	if (input === "null") return { source: null };
	if (input === "undefined") return { source: undefined };
	if (effect === "length") return { source: [base + 4, base + 2, base + 6] };
	if (effect === "sparse") {
		const source = [];
		source[1024] = base + 4;
		source[2048] = base + 2;
		source[3072] = base + 6;
		source[4096] = base + 3;
		return { source };
	}
	if (effect === "record") {
		return {
			source: {
				first: base + 4,
				second: base + 2,
				third: base + 6,
				last: base + 3,
			},
		};
	}
	if (input === "precise-keys") {
		const lower = 2 ** 53 + base * 4;
		const keys = [lower, BigInt(lower) + 1n, null, undefined];
		// Numbers round the adjacent bigint down. Visit the wrong winner first.
		const firstRank = entry.api === "maxBy" ? 0 : 1;
		return {
			source: Array.from({ length: size }, (_, id) => {
				const rank = id < 2 ? firstRank ^ id : draw() % keys.length;
				return { id, rank, primary: keys[rank] };
			}),
		};
	}
	const values = Array.from({ length: size }, (_, i) => {
		switch (input) {
			case "string":
				return characters[draw() % characters.length];
			case "set":
				return base + ((i * 73) % size) * size + (draw() % size);
			case "rows":
			case "map":
			case "record":
				return { id: i, primary: draw() % 8, secondary: draw() % 4 };
			case "generator":
				if (error) return i === 1 ? NaN : base + i;
				return { id: i, primary: draw() % 8, secondary: draw() % 4 };
			case "numeric-keys": {
				const slot = entry.allNullish
					? 8 + (draw() % 2)
					: i < mixedKeys.length
						? i
						: draw() % mixedKeys.length;
				return { id: i, slot, primary: mixedKeys[slot] };
			}
			case "team-score": {
				// The fixed rows from the phase 1 orderBy comparison.
				const score = (i * 7919) % 100003;
				const id = score % 1600;
				return { id, team: id % 32, score };
			}
			default:
				return (
					base +
					(layout === "ordered"
						? i
						: layout === "reverse"
							? size - 1 - i
							: draw() % (size * 2))
				);
		}
	});
	switch (input) {
		case "float64":
			return { source: Float64Array.from(values, (value) => value / 4) };
		case "string":
			return { source: values.join("") };
		case "map":
			return {
				source: new Map(values.map((value, i) => [base + 3 * i, value])),
			};
		case "set":
			return { source: new Set(values) };
		case "record": {
			const source = Object.create(null);
			for (const [i, value] of values.entries())
				source[`row${i}`] = i % 4 === 0 ? `note${i}` : value;
			return { source };
		}
		case "plain-record":
			return {
				source: Object.fromEntries(
					values.map((value, i) => [`row${i}`, value]),
				),
			};
		case "instance":
			return { source: new Scorecard(...values) };
		case "sparse": {
			const slots = sparseSlots(entry);
			const stride = Math.floor((slots - 1) / (size - 1));
			const source = [];
			for (const [i, value] of values.entries()) source[i * stride] = value;
			source.length = slots;
			return { source };
		}
		case "generator": {
			const state = { closed: false, exhausted: false };
			return { source: stream(values, state), streamValues: values, state };
		}
		default:
			return { source: values };
	}
}

function changeArrayLength(value, key, source) {
	if (key === 0) {
		source[2] = value - 5;
		source.push(value - 14);
	}
	return value;
}

function changeSparseKeys(value, key, source) {
	if (key === 1024) {
		source[1536] = value - 14;
		delete source[2048];
		source[3072] = value - 5;
	}
	return value;
}

function changeRecordKeys(value, key, source) {
	if (key === "first") {
		source.inserted = value - 14;
		delete source.second;
		source.third = value - 5;
	}
	return value;
}

function countRecordKeys(value, key, source) {
	return changeRecordKeys(value, key, source) ?? key;
}

function argumentsFor(entry) {
	const { api, error, key, effect, input } = entry;
	const keyOf =
		{
			length: changeArrayLength,
			sparse: changeSparseKeys,
			record: api === "countBy" ? countRecordKeys : changeRecordKeys,
		}[effect] ??
		{
			primary:
				api === "countBy" && input === "record" ? primaryOrNote : primary,
			property: propertyBucket,
			"map-key": mapBucket,
			"set-key": setBucket,
			index: mapBucket,
			team,
		}[key] ??
		identity;
	let callback = keyOf;
	if (error === "invalid-callback") callback = false;
	if (error === "nan-key") callback = () => NaN;
	if (error === "mixed-key-types")
		callback = (value, index) => (index === 0 ? value : "string");
	if (error === "unsupported-key-type") callback = () => false;
	if (api !== "orderBy") return [callback];
	let keys = key === "none" ? [] : [callback];
	if (entry.secondary) keys.push(key === "team" ? score : secondary);
	if (error === "invalid-key-list") keys = callback;
	const orders =
		{
			"invalid-order-list": "asc",
			"extra-directions": ["asc", "desc"],
			"invalid-direction": ["down"],
		}[error] ?? entry.orders;
	return orders === undefined ? [keys] : [keys, orders];
}

function sourceEntries(entry, { source, streamValues }) {
	if (streamValues) return Array.from(streamValues.entries());
	if (source == null) return [];
	switch (entry.input) {
		case "map":
		case "set":
			return Array.from(source.entries());
		case "record":
		case "plain-record":
		case "instance":
			return Object.entries(source);
		case "sparse":
			return Object.entries(source).map(([key, value]) => [Number(key), value]);
		default:
			return Array.from(source, (value, i) => [i, value]);
	}
}

function expectedEffects(entry, before) {
	if (!entry.effect || entry.effect === "project-once")
		return { visits: before, final: before };
	const first = before[0][1];
	const replacement = first - 5;
	const addition = first - 14;
	switch (entry.effect) {
		case "length": {
			const final = [before[0], before[1], [2, replacement], [3, addition]];
			return { visits: final.slice(0, 3), final };
		}
		case "sparse":
			return {
				visits: [before[0], [3072, replacement], before[3]],
				final: [before[0], [1536, addition], [3072, replacement], before[3]],
			};
		case "record":
			return {
				visits: [
					before[0],
					["second", undefined],
					["third", replacement],
					before[3],
				],
				final: [
					before[0],
					["third", replacement],
					before[3],
					["inserted", addition],
				],
			};
		default:
			throw new RangeError(`Unknown projection effect: ${entry.effect}`);
	}
}

function expectedKey(entry, key, value) {
	if (entry.input === "numeric-keys") {
		// Slots are already ranked. Number and bigint zero share a rank.
		if (value.slot >= 8) return undefined;
		return value.slot >= 3 ? value.slot - 1 : value.slot;
	}
	if (entry.input === "precise-keys")
		return value.rank < 2 ? value.rank : undefined;
	switch (entry.key) {
		case "primary":
			if (entry.api === "countBy" && typeof value === "string") return value;
			return typeof value === "object" ? value.primary : undefined;
		case "team":
			return value.team;
		case "property":
			return propertyKeys[value.primary % propertyKeys.length];
		case "map-key":
		case "index":
			return key % 7;
		case "set-key":
			return `id:${key}`;
		default:
			if (entry.api === "countBy" && entry.effect === "record")
				return value ?? key;
			return value;
	}
}

function compare(a, b, order) {
	if (a === undefined) return b === undefined ? 0 : 1;
	if (b === undefined) return -1;
	const direction = order === "desc" ? -1 : 1;
	return a < b ? -direction : a > b ? direction : 0;
}

function expectedResult(entry, visits) {
	const { api, orders = [], secondary: hasSecondary } = entry;
	if (api === "countBy") {
		const groups = Object.groupBy(visits, ([key, value]) => {
			const group = expectedKey(entry, key, value);
			assert.ok(["string", "symbol", "number"].includes(typeof group));
			return group;
		});
		for (const group of Reflect.ownKeys(groups))
			groups[group] = groups[group].length;
		return groups;
	}
	if (entry.key === "none") return visits.map(([, value]) => value);
	const ranked = visits.map(([key, value]) => ({
		value,
		first: expectedKey(entry, key, value),
		second: hasSecondary
			? entry.key === "team"
				? value.score
				: value.secondary
			: undefined,
	}));
	if (api === "orderBy") {
		return ranked
			.toSorted(
				(a, b) =>
					compare(a.first, b.first, orders[0]) ||
					compare(a.second, b.second, orders[1]),
			)
			.map(({ value }) => value);
	}
	return ranked
		.filter(({ first }) => first !== undefined)
		.toSorted((a, b) =>
			compare(a.first, b.first, api === "maxBy" ? "desc" : "asc"),
		)[0]?.value;
}

export function makeCase(entry, apiObject) {
	if (!entry) throw new RangeError("Unknown projection benchmark case");
	const operation = apiObject[entry.api];
	if (typeof operation !== "function") {
		throw new TypeError(`Missing projection benchmark operation: ${entry.api}`);
	}
	const args = argumentsFor(entry);
	const ErrorType = entry.throws === "RangeError" ? RangeError : TypeError;
	const run = entry.throws
		? ({ args }) => {
				try {
					return { returned: operation(...args) };
				} catch (error) {
					if (!(error instanceof ErrorType)) throw error;
					return { thrown: error };
				}
			}
		: ({ args }) => operation(...args);
	// Bound live inputs and retained outputs to roughly 4 MiB per window.
	const bytesPerCall =
		512 +
		entry.size * 256 +
		(entry.input === "sparse" ? sparseSlots(entry) * 8 : 0);
	return {
		maxBatchSize: Math.min(4096, Math.floor((4 * 1024 ** 2) / bytesPerCall)),
		prepare({ seed, offset, count }) {
			return Array.from({ length: count }, (_, i) => {
				const prepared = fixture(entry, seed, offset + i);
				const callArgs = args.map((arg) =>
					Array.isArray(arg) ? arg.slice() : arg,
				);
				if (entry.effect === "project-once") {
					const calls = [];
					callArgs[0] = callArgs[0].map(
						(project, column) => (value, key, source) => {
							calls.push([column, value, key, source]);
							return project(value);
						},
					);
					return { ...prepared, calls, args: [prepared.source, ...callArgs] };
				}
				return { ...prepared, args: [prepared.source, ...callArgs] };
			});
		},
		run,
		validate(seed) {
			for (const prepared of this.prepare({ seed, offset: 7, count: 3 })) {
				const before = sourceEntries(entry, prepared);
				const sparseLength =
					entry.input === "sparse" ? prepared.source.length : undefined;
				const { visits, final } = expectedEffects(entry, before);
				const snapshot = structuredClone(final);
				const expected = entry.throws
					? undefined
					: expectedResult(entry, visits);
				const options = prepared.args
					.slice(1)
					.map((arg) => (Array.isArray(arg) ? arg.slice() : arg));
				const result = this.run(prepared);
				assert.deepEqual(prepared.args.slice(1), options);
				const remaining = sourceEntries(entry, prepared);
				assert.deepEqual(remaining, snapshot);
				if (sparseLength !== undefined)
					assert.equal(prepared.source.length, sparseLength);
				for (const [i, [, value]] of remaining.entries())
					assert.strictEqual(value, final[i][1]);
				if (prepared.calls) {
					assert.equal(prepared.calls.length, before.length * 2);
					const seen = new Set();
					for (const [column, value, key, source] of prepared.calls) {
						assert.strictEqual(source, prepared.source);
						assert.strictEqual(value, before[key][1]);
						seen.add(key * 2 + column);
					}
					assert.equal(seen.size, before.length * 2);
				}
				if (prepared.state) {
					assert.deepEqual(prepared.state, {
						closed: true,
						exhausted: !entry.throws,
					});
				}
				if (entry.throws) {
					assert.equal(result.thrown?.constructor, ErrorType);
				} else if (entry.api === "countBy") {
					assert.deepEqual(result, expected);
					assert.deepEqual(Reflect.ownKeys(result), Reflect.ownKeys(expected));
				} else if (entry.api === "orderBy") {
					assert.notStrictEqual(result, prepared.source);
					assert.deepEqual(result, expected);
					for (const [i, value] of result.entries())
						assert.strictEqual(value, expected[i]);
				} else {
					assert.strictEqual(result, expected);
				}
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	return makeCase(
		cases.find(({ id }) => id === caseId),
		await import(implementationUrl),
	);
}
