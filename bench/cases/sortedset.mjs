import assert from "node:assert/strict";

const sizes = [8, 128, 4096, 100000];
const lookups = ["has", "rank", "lower", "higher", "floor", "ceiling"];
const traversals = [
	"keys",
	"values",
	"entries",
	"valuesDescending",
	"Symbol.iterator",
	"forEach",
];
const mutations = new Set(["add", "delete", "clear", "removeRange"]);

function row(operation, shape, size, details = {}) {
	return {
		id: `sortedset/${operation}/${shape}`,
		api: `SortedSet.${operation}`,
		size,
		...details,
	};
}

export const cases = [
	row("constructor", "empty", 0),
	row("constructor", "null", 0, { input: "null" }),
	row("constructor", "singleton", 1),
	...sizes.flatMap((size) => [
		row("constructor", `ascending-${size}`, size, { order: "ascending" }),
		row("constructor", `shuffled-${size}`, size),
	]),
	row("constructor", "one-shot-reverse", 128, {
		order: "descending",
		input: "iterator",
	}),
	row("constructor", "duplicate-keys", 4096, { duplicates: true }),
	row("constructor", "duplicate-records", 128, {
		comparator: "records",
		duplicates: true,
	}),
	row("constructor", "signed-zero", 3, { comparator: "signed-zero" }),
	row("constructor", "invalid-iterable", 0, { throws: "TypeError" }),
	row("constructor", "nan", 8, { throws: "RangeError" }),
	...["size", "first", "last", "clear", ...traversals].flatMap((op) =>
		[0, 1, ...sizes].map((size) => row(op, `size-${size}`, size)),
	),
	row("Symbol.toStringTag", "empty", 0),
	row("Symbol.toStringTag", "populated", 128),
	row("forEach", "custom-records", 128, { comparator: "records" }),
	...lookups.flatMap((op) => [
		row(op, "empty", 0),
		row(op, "singleton", 1, { probe: "mixed" }),
		...[63, 64, 65].map((size) => row(op, `size-${size}`, size)),
		...sizes.map((size) => row(op, `mixed-${size}`, size, { probe: "mixed" })),
		row(op, "hit", 4096, { probe: "hit" }),
		row(op, "gap", 4096, { probe: "gap" }),
		row(op, "below", 128, { probe: "below" }),
		row(op, "above", 128, { probe: "above" }),
		row(op, "skewed-100000", 100000, { probe: "skewed" }),
		row(op, "custom-records", 128, { comparator: "records", probe: "mixed" }),
		row(op, "signed-zero", 3, { comparator: "signed-zero" }),
	]),
	...[0, 1, ...sizes].map((size) => row("at", `size-${size}`, size)),
	row("at", "negative", 4096, { index: "negative" }),
	row("at", "fractional", 128, { index: "fractional" }),
	row("at", "outside", 128, { index: "outside" }),
	...sizes.flatMap((size) => [
		row("add", `insert-${size}`, size, { probe: "gap" }),
		row("add", `duplicate-${size}`, size, { probe: "hit" }),
		row("delete", `hit-${size}`, size, { probe: "hit" }),
		row("delete", `miss-${size}`, size, { probe: "gap" }),
		row("clone", `size-${size}`, size),
	]),
	row("clone", "empty", 0),
	row("clone", "custom-records", 128, { comparator: "records" }),
	row("add", "empty", 0),
	row("add", "duplicate-record", 128, { comparator: "records", probe: "hit" }),
	row("add", "signed-zero", 3, { comparator: "signed-zero" }),
	row("add", "invalid-value", 8, { throws: "TypeError" }),
	row("delete", "empty", 0),
	row("delete", "signed-zero", 3, { comparator: "signed-zero" }),
	row("add", "clone-first-write", 100000, { firstWrite: true, probe: "gap" }),
	row("delete", "clone-first-write", 100000, {
		firstWrite: true,
		probe: "hit",
	}),
	...["valuesBetween", "removeRange"].flatMap((op) => [
		row(op, "empty", 0, { range: "full" }),
		row(op, "singleton-inclusive", 1, { range: "point-inclusive" }),
		...sizes.flatMap((size) =>
			["narrow", "wide", "full"].map((range) =>
				row(op, `${range}-${size}`, size, { range }),
			),
		),
		row(op, "same-bound-exclusive", 128, { range: "point-exclusive" }),
		row(op, "reversed", 128, { range: "reversed" }),
		row(op, "custom-records", 128, { comparator: "records", range: "wide" }),
		row(op, "signed-zero", 3, {
			comparator: "signed-zero",
			range: "signed-zero",
		}),
	]),
	row("valuesBetween", "limited", 4096, { range: "limited" }),
	row("valuesBetween", "zero-limit", 4096, { range: "zero-limit" }),
	row("valuesBetween", "zero-limit-nan-default", 128, {
		range: "zero-limit-nan",
		throws: "RangeError",
	}),
	row("valuesBetween", "zero-limit-nan-custom", 128, {
		range: "zero-limit-nan",
		comparator: "reject-bound",
	}),
	row("valuesBetween", "invalid-limit", 128, {
		range: "invalid-limit",
		throws: "RangeError",
	}),
	row("removeRange", "comparison-error", 128, {
		comparator: "reject-interior",
		range: "full",
		throws: "TypeError",
	}),
	row("forEach", "invalid-callback", 8, { throws: "TypeError" }),
];

function mix(value) {
	value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
	value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
	return (value ^ (value >>> 16)) >>> 0;
}

function shuffle(values, seed) {
	for (let i = values.length - 1; i > 0; i--) {
		seed = mix(seed + 0x9e3779b9);
		const j = seed % (i + 1);
		[values[i], values[j]] = [values[j], values[i]];
	}
}

function compareRecords(a, b) {
	return b.score - a.score;
}

function compareSignedZero(a, b) {
	if (a === 0 && b === 0)
		return Number(Object.is(b, -0)) - Number(Object.is(a, -0));
	return a - b;
}

function fixture(entry, seed) {
	const { size, comparator, order, duplicates } = entry;
	const base = comparator === "signed-zero" ? 0 : (seed % 65521) * 2;
	const key = (position) => {
		const value = base + position * 2;
		return comparator === "records" ? { score: -value } : value;
	};
	const ordered = Array.from({ length: size }, (_, i) => key(i));
	const values = ordered.slice();
	if (order === "descending") values.reverse();
	else if (order !== "ascending") shuffle(values, seed);
	let compare;
	const data = { ordered, values, key, comparisons: 0 };
	switch (comparator) {
		case "records":
			compare = compareRecords;
			break;
		case "signed-zero":
			compare = compareSignedZero;
			values.unshift(-0);
			break;
		case "reject-bound":
			compare = (a, b) => {
				data.comparisons++;
				if (Number.isNaN(a) || Number.isNaN(b))
					throw new TypeError("Invalid bound");
				return a - b;
			};
			break;
		case "reject-interior": {
			const interior = key(Math.floor(size / 2));
			const upper = key(size);
			const failure = new TypeError(
				"Cannot compare interior key to upper bound",
			);
			data.failure = failure;
			compare = (a, b) => {
				if ((a === interior && b === upper) || (a === upper && b === interior))
					throw failure;
				return a - b;
			};
			break;
		}
	}
	if (duplicates) {
		for (let i = seed % 3; i < size; i += 3) values.push(key(i));
	}
	data.compare = compare;
	return data;
}

function probePosition(preset, size, draw, index) {
	const position = draw % Math.max(1, size);
	switch (preset) {
		case "gap":
			return position + 0.5;
		case "mixed":
			return position + (index % 2) * 0.5;
		case "skewed":
			return index % 8 ? draw % 8 : position + 0.5;
		case "below":
			return -1;
		case "above":
			return size;
		default:
			return position;
	}
}

function rangeBounds(preset, size, draw) {
	const pivot = draw % Math.max(1, size);
	switch (preset) {
		case "narrow": {
			const start = draw % Math.max(1, size - 2);
			return [start, start + 2, { inclusiveEnd: true }];
		}
		case "wide": {
			const width = Math.ceil(size / 2);
			const start = draw % (size - width + 1);
			return [start, start + width, undefined];
		}
		case "point-inclusive":
			return [pivot, pivot, { inclusiveEnd: true }];
		case "point-exclusive":
			return [pivot, pivot, undefined];
		case "reversed":
			return [size, -1, undefined];
		case "signed-zero":
			return [0, 0, { inclusiveEnd: true }];
		case "limited":
			return [draw % (size - 7), size, { limit: 3 + (draw % 5) }];
		case "zero-limit":
			return [-1, size, { limit: 0 }];
		case "zero-limit-nan":
			return [0, size, { limit: 0 }];
		case "invalid-limit":
			return [-1, size, { limit: -1 }];
		default:
			return [-1, size, undefined];
	}
}

function lookupIndex(preset, size, draw) {
	const index = draw % Math.max(1, size);
	switch (preset) {
		case "negative":
			return -1 - index;
		case "fractional":
			return index + 0.5;
		case "outside":
			return draw % 2 ? size : -size - 1;
		default:
			return index;
	}
}

function collect(value, _key, _receiver) {
	this.values[this.count++] = value;
}

function checkCallback(receiver, ordered) {
	const context = {};
	let index = 0;
	receiver.forEach(function (value, key, set) {
		assert.equal(this, context);
		assert.equal(value, ordered[index++]);
		assert.equal(key, value);
		assert.equal(set, receiver);
	}, context);
	assert.equal(index, ordered.length);
}

const runOperation = {
	size: ({ receiver }) => receiver.size,
	add: ({ receiver, probe }) => receiver.add(probe),
	has: ({ receiver, probe }) => receiver.has(probe),
	delete: ({ receiver, probe }) => receiver.delete(probe),
	clear: ({ receiver }) => receiver.clear(),
	first: ({ receiver }) => receiver.first(),
	last: ({ receiver }) => receiver.last(),
	lower: ({ receiver, probe }) => receiver.lower(probe),
	higher: ({ receiver, probe }) => receiver.higher(probe),
	floor: ({ receiver, probe }) => receiver.floor(probe),
	ceiling: ({ receiver, probe }) => receiver.ceiling(probe),
	at: ({ receiver, index }) => receiver.at(index),
	rank: ({ receiver, probe }) => receiver.rank(probe),
	valuesBetween: ({ receiver, from, to, options }) =>
		receiver.valuesBetween(from, to, options),
	removeRange: ({ receiver, from, to, options }) =>
		receiver.removeRange(from, to, options),
	clone: ({ receiver }) => receiver.clone(),
	valuesDescending: ({ receiver }) => Array.from(receiver.valuesDescending()),
	values: ({ receiver }) => Array.from(receiver.values()),
	keys: ({ receiver }) => Array.from(receiver.keys()),
	entries: ({ receiver }) => Array.from(receiver.entries()),
	forEach: ({ receiver, callback, context }) =>
		receiver.forEach(callback, context),
	"Symbol.toStringTag": ({ receiver }) => receiver[Symbol.toStringTag],
	"Symbol.iterator": ({ receiver }) => Array.from(receiver[Symbol.iterator]()),
};

function assertValues(actual, expected) {
	assert.ok(Array.isArray(actual));
	assert.equal(actual.length, expected.length, "value count");
	for (let i = 0; i < expected.length; i++) {
		if (!Object.is(actual[i], expected[i])) {
			assert.equal(actual[i], expected[i], `value at index ${i}`);
		}
	}
}

function assertSet(receiver, ordered) {
	assert.equal(receiver.size, ordered.length, "set size");
	assertValues(Array.from(receiver), ordered);
}

function checkResult(entry, operation, input, result) {
	const { ordered, key } = input.data;
	if (operation === "constructor" && Array.isArray(input.values)) {
		const expected = entry.throws
			? [...input.data.values, NaN]
			: input.data.values;
		assertValues(input.values, expected);
	}
	if (entry.throws) {
		assert.equal(
			result.error?.constructor,
			globalThis[entry.throws],
			entry.throws,
		);
		if (input.data.failure) assert.equal(result.error, input.data.failure);
		if (input.receiver) assertSet(input.receiver, ordered);
		return;
	}
	const { receiver, position, index, rangeStart, rangeEnd, options, probe } =
		input;
	const size = ordered.length;
	const rank = Math.min(size, Math.max(0, Math.ceil(position)));
	const customSignedZero = entry.comparator === "signed-zero";
	// This fixture stores +0 (insert normalizes -0) and probes with -0. Under
	// the custom comparator -0 sorts before +0, so lookups and delete miss;
	// add normalizes its argument to +0 and matches the stored +0.
	const hit = customSignedZero
		? operation === "add"
		: Number.isInteger(position) && position >= 0 && position < size;
	switch (operation) {
		case "constructor":
			assertSet(result, ordered);
			return;
		case "size":
			assert.equal(result, size);
			return;
		case "Symbol.toStringTag":
			assert.equal(result, "SortedSet");
			return;
		case "first":
			assert.equal(result, ordered[0]);
			return;
		case "last":
			assert.equal(result, ordered.at(-1));
			return;
		case "at":
			assert.equal(result, ordered.at(index));
			return;
		case "has":
			assert.equal(result, hit);
			if (customSignedZero) assertSet(receiver, ordered);
			return;
		case "rank":
			assert.equal(result, rank);
			if (customSignedZero) assertSet(receiver, ordered);
			return;
		case "lower":
			assert.equal(result, ordered[rank - 1]);
			if (customSignedZero) assertSet(receiver, ordered);
			return;
		case "higher":
			assert.equal(result, ordered[rank + Number(hit)]);
			if (customSignedZero) assertSet(receiver, ordered);
			return;
		case "floor":
			assert.equal(result, ordered[hit ? rank : rank - 1]);
			if (customSignedZero) assertSet(receiver, ordered);
			return;
		case "ceiling":
			assert.equal(result, ordered[rank]);
			if (customSignedZero) assertSet(receiver, ordered);
			return;
		case "add":
			assert.equal(result, receiver);
			assertSet(receiver, hit ? ordered : ordered.toSpliced(rank, 0, probe));
			break;
		case "delete":
			assert.equal(result, hit);
			assertSet(receiver, hit ? ordered.toSpliced(rank, 1) : ordered);
			break;
		case "clear":
			assert.equal(result, undefined);
			assertSet(receiver, []);
			return;
		case "valuesBetween":
		case "removeRange": {
			// The signed-zero bounds +0 through -0 are reversed under the custom
			// comparator (-0 precedes +0), so the range is empty.
			const reversedSignedZero =
				customSignedZero && input.data.compare(input.from, input.to) > 0;
			const start = reversedSignedZero ? 0 : Math.max(0, rangeStart);
			const end = reversedSignedZero
				? 0
				: Math.min(
						size,
						Math.max(start, rangeEnd + Number(options?.inclusiveEnd === true)),
						start + (options?.limit ?? size),
					);
			if (operation === "valuesBetween") {
				if (entry.comparator === "reject-bound")
					assert.equal(input.data.comparisons, input.comparisons);
				assertValues(result, ordered.slice(start, end));
				assertSet(receiver, ordered);
			} else {
				assert.equal(result, end - start);
				assertSet(receiver, ordered.toSpliced(start, end - start));
			}
			return;
		}
		case "clone": {
			assert.notEqual(result, receiver);
			assertSet(result, ordered);
			const extra = key(size + 0.5);
			result.add(extra);
			assertSet(result, [...ordered, extra]);
			assertSet(receiver, ordered);
			return;
		}
		case "entries":
			assert.ok(Array.isArray(result));
			assert.equal(result.length, size);
			for (let i = 0; i < size; i++)
				assertValues(result[i], [ordered[i], ordered[i]]);
			return;
		case "valuesDescending":
			assertValues(result, ordered.toReversed());
			return;
		case "forEach":
			assert.equal(result, undefined);
			assert.equal(input.context.count, size);
			assertValues(input.context.values, ordered);
			checkCallback(receiver, ordered);
			return;
		case "keys":
		case "values":
		case "Symbol.iterator":
			assertValues(result, ordered);
			return;
	}
	if (input.source) assertSet(input.source, ordered);
}

function windowCapacity(entry, operation, fixtureCount) {
	const retainsElements =
		(operation === "constructor" && !entry.throws) ||
		mutations.has(operation) ||
		operation === "clone" ||
		(traversals.includes(operation) && !entry.throws) ||
		operation === "valuesBetween";
	if (!retainsElements) return 4096;
	let elements = entry.size;
	if (operation === "valuesBetween") {
		if (entry.range === "narrow") elements = 3;
		else if (entry.range === "limited") elements = 7;
		else if (entry.range.startsWith("zero-limit")) elements = 0;
	}
	// Estimate two cached arrays and a tree, plus an input copy and a tree per call.
	const cachedBytes = fixtureCount * entry.size * (2 * 8 + 128);
	const callBytes = Math.max(1, elements) * (8 + 128);
	return Math.min(
		4096,
		Math.floor((32 * 1024 * 1024 - cachedBytes) / callBytes),
	);
}

export function makeCase(entry, { SortedSet }) {
	if (!entry) throw new RangeError("Unknown SortedSet benchmark case");
	if (typeof SortedSet !== "function")
		throw new TypeError("SortedSet is required");
	const operation = entry.api.slice("SortedSet.".length);
	const construct = operation === "constructor";
	const fresh = mutations.has(operation);
	const run = construct
		? ({ values, compare }) => new SortedSet(values, compare)
		: runOperation[operation];
	if (typeof run !== "function")
		throw new RangeError(`Unknown operation: ${operation}`);

	let cachedSeed;
	const fixtures = [];
	const fixtureCount = entry.size === 100000 ? 1 : 4;
	function prepare({ seed, offset, count }) {
		if (cachedSeed !== seed) {
			fixtures.length = 0;
			cachedSeed = seed;
		}
		return Array.from({ length: count }, (_, i) => {
			const absoluteIndex = offset + i;
			const draw = mix(seed + Math.imul(absoluteIndex + 1, 0x9e3779b9));
			const bucket = draw % fixtureCount;
			const data = (fixtures[bucket] ??= fixture(entry, mix(seed + bucket)));
			const { values, key, compare } = data;
			if (construct) {
				let items;
				if (entry.input === "iterator") items = values.values();
				else if (entry.input === "null") items = null;
				else if (entry.throws === "TypeError") items = 1;
				else if (entry.throws === "RangeError") items = [...values, NaN];
				else if (entry.size !== 0) items = values.slice();
				return { data, values: items, compare };
			}

			const shared = !fresh || entry.firstWrite;
			const base = shared
				? (data.receiver ??= new SortedSet(values.slice(), compare))
				: new SortedSet(values.slice(), compare);
			const receiver = entry.firstWrite ? base.clone() : base;
			const input = {
				data,
				receiver,
				source: entry.firstWrite ? base : undefined,
			};
			if (entry.range) {
				const [start, end, options] = rangeBounds(
					entry.range,
					entry.size,
					draw,
				);
				input.rangeStart = start;
				input.rangeEnd = end;
				input.from = key(start);
				input.to = entry.range === "signed-zero" ? -0 : key(end);
				if (entry.range === "zero-limit-nan") {
					input.from = 0;
					input.to = NaN;
					input.comparisons = data.comparisons;
				}
				input.options = options;
			} else if (operation === "at") {
				input.index = lookupIndex(entry.index, entry.size, draw);
			} else if (operation === "forEach") {
				input.callback = entry.throws ? null : collect;
				input.context = {
					values: new Array(entry.size),
					count: 0,
				};
			} else if (
				lookups.includes(operation) ||
				operation === "add" ||
				operation === "delete"
			) {
				const signedZero = entry.comparator === "signed-zero";
				input.position = signedZero
					? 0
					: probePosition(entry.probe, entry.size, draw, absoluteIndex);
				input.probe = entry.throws
					? undefined
					: signedZero
						? -0
						: key(input.position);
			}
			return input;
		});
	}

	return {
		maxBatchSize: windowCapacity(entry, operation, fixtureCount),
		prepare,
		run: entry.throws
			? (input) => {
					try {
						return { returned: run(input) };
					} catch (error) {
						if (error?.constructor !== globalThis[entry.throws]) throw error;
						return { error };
					}
				}
			: run,
		validate(seed) {
			const count = Math.min(8, this.maxBatchSize);
			for (let offset = 0; offset < 8; offset += count) {
				const inputs = this.prepare({
					seed,
					offset,
					count: Math.min(count, 8 - offset),
				});
				for (const input of inputs) {
					const result = this.run(input);
					checkResult(entry, operation, input, result);
				}
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find((candidate) => candidate.id === caseId);
	if (!entry)
		throw new RangeError(`Unknown SortedSet benchmark case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
