import assert from "node:assert/strict";

const sizes = [8, 128, 4096];

function row(operation, shape, size, options) {
	return {
		id: ["heap", operation, shape].join("/"),
		api: `Heap.${operation}`,
		size,
		...options,
	};
}

export const cases = [
	row("constructor", "empty", 0),
	row("constructor", "null", 0, { source: "null" }),
	row("constructor", "singleton", 1),
	...sizes.flatMap((size) => [
		row("constructor", `bulk-${size}`, size),
		row("push", `incremental-${size}`, size, { scenario: "raise-priority" }),
		row("pop", `number-${size}`, size),
		row("peek", `number-${size}`, size),
		row("clear", `number-${size}`, size),
		row("has", `late-hit-${size}`, size, {
			data: "ascending",
			scenario: "tail",
		}),
		row("has", `miss-${size}`, size, { scenario: "miss" }),
		row("delete", `late-hit-${size}`, size, {
			data: "ascending",
			scenario: "tail",
		}),
		row("delete", `miss-${size}`, size, { scenario: "miss" }),
		...["keys", "values", "entries", "forEach", "Symbol.iterator"].map(
			(operation) =>
				row(operation, `duplicates-${size}`, size, { data: "duplicates" }),
		),
	]),
	...["keys", "values", "entries", "forEach", "Symbol.iterator"].map(
		(operation) =>
			row(operation, "custom-priority-128", 128, { data: "priority" }),
	),
	row("constructor", "ascending-128", 128, { data: "ascending" }),
	row("constructor", "descending-128", 128, { data: "descending" }),
	row("constructor", "iterable-128", 128, { source: "iterator" }),
	row("constructor", "typed-array-128", 128, { source: "typed-array" }),
	row("constructor", "set-128", 128, { source: "set" }),
	row("constructor", "sparse-custom-order", 3, {
		data: "undefined-first",
		source: "sparse",
	}),
	row("constructor", "duplicates-128", 128, { data: "duplicates" }),
	row("constructor", "custom-priority-128", 128, { data: "priority" }),
	row("constructor", "custom-nan-ties-128", 128, { data: "nan-ties" }),
	row("constructor", "strings-128", 128, { data: "strings" }),
	row("constructor", "bigints-128", 128, { data: "bigints" }),
	row("push", "empty-receiver", 0, { scenario: "raise-priority" }),
	row("push", "no-items", 8),
	row("push", "tail-insert-128", 128, { scenario: "miss" }),
	row("push", "variadic-32-into-128", 128, { scenario: "variadic" }),
	row("push", "custom-priority-128", 128, {
		data: "priority",
		scenario: "raise-priority",
	}),
	row("pop", "empty", 0),
	row("pop", "singleton", 1),
	row("pop", "duplicates-128", 128, { data: "duplicates" }),
	row("pop", "custom-priority-128", 128, { data: "priority" }),
	row("peek", "empty", 0),
	row("peek", "custom-priority-128", 128, { data: "priority" }),
	row("size", "empty", 0),
	row("size", "number-128", 128),
	row("Symbol.toStringTag", "number-8", 8),
	row("clear", "empty", 0),
	row("has", "root-hit-128", 128, { data: "ascending", scenario: "root" }),
	row("delete", "root-hit-128", 128, { data: "ascending", scenario: "root" }),
	row("delete", "interior-hit-128", 128, {
		data: "ascending",
		scenario: "interior",
	}),
	row("delete", "duplicates-128", 128, {
		data: "duplicates",
		scenario: "root",
	}),
	...["has", "delete"].flatMap((operation) => [
		row(operation, "signed-zero", 8, {
			data: "negative-zero",
			scenario: "positive-zero",
		}),
		row(operation, "nan", 8, { data: "nan", scenario: "nan" }),
		row(operation, "comparator-tie-miss", 8, {
			data: "priority",
			scenario: "distinct-tie",
		}),
		row(operation, "comparator-tie-hit", 8, {
			data: "priority",
			scenario: "root",
		}),
	]),
	row("constructor", "non-iterable-error", 0, {
		scenario: "non-iterable",
		throws: "TypeError",
	}),
	row("constructor", "non-function-comparator-error", 0, {
		scenario: "non-function",
		throws: "TypeError",
	}),
	row("constructor", "invalid-item-error", 1, {
		data: "invalid",
		throws: "TypeError",
	}),
	row("constructor", "mixed-order-error", 2, {
		data: "mixed-order",
		throws: "TypeError",
	}),
	row("constructor", "nan-error", 1, {
		data: "default-nan",
		throws: "RangeError",
	}),
	row("constructor", "sparse-item-error", 3, {
		source: "sparse",
		throws: "TypeError",
	}),
	row("constructor", "sparse-error", 1, {
		source: "huge-sparse",
		throws: "RangeError",
	}),
	row("constructor", "first-comparison-error", 8, {
		scenario: "throw-first-comparison",
		throws: "sentinel",
	}),
	row("push", "invalid-item-error", 8, {
		scenario: "invalid-item",
		throws: "TypeError",
	}),
	row("push", "nan-error", 8, { scenario: "nan", throws: "RangeError" }),
	row("push", "variadic-invalid-item-rollback", 8, {
		scenario: "variadic-invalid-item",
		throws: "TypeError",
	}),
	row("push", "comparator-rollback", 128, {
		scenario: "throw-comparator",
		throws: "sentinel",
	}),
	row("push", "variadic-comparator-rollback", 128, {
		scenario: "variadic-throw-comparator",
		throws: "sentinel",
	}),
	...["pop", "delete"].map((operation) =>
		row(operation, "first-comparison-rollback", 128, {
			data: "ascending",
			scenario: "throw-first-comparison",
			throws: "sentinel",
		}),
	),
	...["push", "pop", "delete", "clear"].map((reenter) =>
		row("push", `reentrant-${reenter}-error`, 8, {
			reenter,
			throws: "TypeError",
		}),
	),
	row("forEach", "non-function-error", 8, {
		scenario: "non-function",
		throws: "TypeError",
	}),
	row("forEach", "callback-error", 8, {
		scenario: "throw-callback",
		throws: "sentinel",
	}),
];

const reversePriority = (a, b) => b.priority - a.priority;
const reversePriorityNaNTies = (a, b) => reversePriority(a, b) || NaN;
const nanFirst = (a, b) =>
	(Number.isNaN(a) ? -1 : a) - (Number.isNaN(b) ? -1 : b);
const undefinedFirst = (a, b) => (a ?? -1) - (b ?? -1);
const sentinel = new Error("Heap benchmark callback failure");
const readOnly = new Set(["size", "peek", "has", "Symbol.toStringTag"]);
const traversal = new Set([
	"keys",
	"values",
	"entries",
	"forEach",
	"Symbol.iterator",
]);
const errorTypes = { TypeError, RangeError };

function random(seed, index) {
	let value = (seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0;
	return () => {
		value = (value + 0x9e3779b9) >>> 0;
		let mixed = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
		mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
		return (mixed ^ (mixed >>> 16)) >>> 0;
	};
}

function valuesFor(data, size, base, draw) {
	const items = Array.from({ length: size }, (_, i) => base + i);
	if (data === "ascending") return items;
	if (data === "descending") return items.reverse();
	for (let i = items.length - 1; i > 0; i--) {
		const j = draw() % (i + 1);
		[items[i], items[j]] = [items[j], items[i]];
	}
	switch (data) {
		case "duplicates":
			return items.map((item) => base + ((item - base) % 4));
		case "priority":
		case "nan-ties":
			return items.map((id) => ({ id, priority: (id - base) % 4 }));
		case "strings":
			return items.map(String);
		case "bigints":
			return items.map(BigInt);
		case "negative-zero":
			items[0] = -0;
			break;
		case "nan":
		case "default-nan":
			items[0] = NaN;
			break;
		case "invalid":
			items[0] = null;
			break;
		case "mixed-order":
			items[0] = String(items[0]);
			break;
	}
	return items;
}

function* stream(items) {
	yield* items;
}

function recordVisit(value, key, heap) {
	this.push([value, key, heap]);
}

function fail() {
	throw sentinel;
}

function prepareInput(entry, operation, Heap, seed, index, inspectSource) {
	const { data, scenario, size, source, reenter } = entry;
	const draw = random(seed, index);
	const base = 1 + (draw() % 100_000);
	const items = valuesFor(data, size, base, draw);
	let compare;
	if (data === "priority") compare = reversePriority;
	if (data === "nan-ties") compare = reversePriorityNaNTies;
	if (data === "nan") compare = nanFirst;
	if (data === "undefined-first") compare = undefinedFirst;
	let heap;
	let armed = false;
	let args = [];
	let visits;
	const trigger = base - 3;
	const comparatorFailure =
		scenario === "throw-comparator" ||
		scenario === "variadic-throw-comparator" ||
		scenario === "throw-first-comparison";
	if (scenario === "throw-first-comparison") {
		compare = (a, b) => {
			if (armed) fail();
			return a - b;
		};
	} else if (comparatorFailure) {
		compare = (a, b) => {
			if (armed && (a === trigger || b === trigger)) fail();
			return a - b;
		};
	}
	if (reenter) {
		compare = (a, b) => {
			if (armed) {
				armed = false;
				switch (reenter) {
					case "push":
						heap.push(base - 2);
						break;
					case "pop":
						heap.pop();
						break;
					case "delete":
						heap.delete(base);
						break;
					case "clear":
						heap.clear();
						break;
				}
			}
			return a - b;
		};
	}
	if (operation === "constructor") {
		if (scenario === "non-iterable") args = [{ length: size }];
		else if (scenario === "non-function") args = [items, base];
		else if (source === "null") args = [null, null];
		else if (source === "iterator") args = [stream(items)];
		else if (source === "typed-array") args = [Uint32Array.from(items)];
		else if (source === "set") args = [new Set(items)];
		else if (source === "sparse") {
			delete items[1];
			args = compare ? [items, compare] : [items];
		} else if (source === "huge-sparse") {
			const sparse = [base];
			sparse.length = 2 ** 24 + 1;
			args = [sparse];
		} else if (compare) args = [items, compare];
		else if (size > 0) args = [items];
	} else {
		const assertSource = inspectSource?.(items);
		heap = compare ? new Heap(items, compare) : new Heap(items);
		assertSource?.();
		if (entry.throws && typeof heap[operation] !== "function") {
			throw new TypeError(`Missing Heap method ${operation}`);
		}
		if (operation === "forEach") {
			visits = [];
			args =
				scenario === "non-function"
					? [base]
					: [scenario === "throw-callback" ? fail : recordVisit, visits];
		} else {
			switch (scenario) {
				case "raise-priority":
					args = [
						data === "priority"
							? { id: base - 1, priority: 4 + (draw() % 4) }
							: base - 1,
					];
					break;
				case "variadic":
					args = Array.from({ length: 32 }, (_, i) => base + size + 8 - i);
					break;
				case "root":
					args = [data === "priority" ? items[0] : base];
					break;
				case "interior":
					args = [base + 1];
					break;
				case "tail":
					args = [base + size - 1];
					break;
				case "miss":
					args = [base + size];
					break;
				case "positive-zero":
					args = [0];
					break;
				case "nan":
					args = [NaN];
					break;
				case "distinct-tie":
					args = [{ ...items[0] }];
					break;
				case "invalid-item":
					args = [undefined];
					break;
				case "variadic-invalid-item":
					args = [base - 1, base - 2, null];
					break;
				case "throw-comparator":
					args = [trigger];
					break;
				case "throw-first-comparison":
					if (operation === "delete") args = [base + 1];
					break;
				case "variadic-throw-comparator":
					args = [base - 1, base - 2, trigger];
					break;
			}
		}
		if (reenter) args = [base - 1];
	}
	armed = comparatorFailure || Boolean(reenter);
	return {
		args,
		items,
		heap,
		visits,
		disarm: () => {
			armed = false;
		},
	};
}

function oracleKey(data) {
	if (data === "priority" || data === "nan-ties")
		return (item) => -item.priority;
	if (data === "nan") return (item) => (Number.isNaN(item) ? -1 : item);
	if (data === "undefined-first") return (item) => item ?? -1;
	return (item) => item;
}

function order(a, b) {
	return a < b ? -1 : a > b ? 1 : 0;
}

const negativeZero = Symbol("negative zero");
function assertMembers(actual, expected) {
	const counts = new Map();
	const key = (item) => (Object.is(item, -0) ? negativeZero : item);
	for (const item of expected)
		counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
	assert.equal(actual.length, expected.length);
	for (const item of actual) {
		const remaining = counts.get(key(item));
		assert.ok(remaining > 0, "unexpected heap item or multiplicity");
		if (remaining === 1) counts.delete(key(item));
		else counts.set(key(item), remaining - 1);
	}
	assert.equal(counts.size, 0);
}

function assertSequence(actual, expected, message) {
	assert.equal(actual.length, expected.length, message);
	for (const [index, item] of expected.entries()) {
		assert.equal(actual[index], item, message);
	}
}

function snapshotSource(source) {
	const keyed = !(source instanceof Set);
	const keys = keyed ? Object.keys(source) : undefined;
	const length = source.length;
	const items = keyed ? keys.map((key) => source[key]) : [...source];
	const records = items
		.filter((item) => item !== null && typeof item === "object")
		.map((item) => [item, { ...item }]);
	return () => {
		if (keyed) {
			assert.equal(source.length, length, "source length");
			assert.deepEqual(Object.keys(source), keys, "source keys");
		}
		assertSequence(
			keyed ? keys.map((key) => source[key]) : [...source],
			items,
			"source values",
		);
		for (const [item, fields] of records) {
			assert.deepEqual(item, fields, "source record fields");
		}
	};
}

function constructorSource(entry, { args, items }) {
	return entry.source === "iterator" ? items : (args[0] ?? items);
}

function assertTop(actual, sortedKeys, expected, key) {
	if (expected.length === 0) assert.equal(actual, undefined);
	else {
		assert.ok(
			expected.some((item) => Object.is(item, actual)),
			"top must be a fixture item",
		);
		assert.equal(order(key(actual), sortedKeys[0]), 0, "top priority");
	}
}

function assertTraversal(items, expected, key) {
	assertMembers(items, expected);
	for (let i = 1; i < items.length; i++) {
		assert.ok(
			order(key(items[Math.floor((i - 1) / 2)]), key(items[i])) <= 0,
			"heap iteration order",
		);
	}
}

function assertHeap(heap, expected, key) {
	assert.equal(heap.size, expected.length);
	assertTraversal([...heap], expected, key);
	const sortedKeys = expected.map(key).sort(order);
	assertTop(heap.peek(), sortedKeys, expected, key);
	const popped = sortedKeys.map(() => heap.pop());
	assertMembers(popped, expected);
	assert.ok(
		popped.every((item, i) => order(key(item), sortedKeys[i]) === 0),
		"ordered extraction",
	);
	assert.equal(heap.size, 0);
}

const runs = {
	size: ({ heap }) => heap.size,
	"Symbol.toStringTag": ({ heap }) => heap[Symbol.toStringTag],
	push: ({ heap, args }) => heap.push(args[0]),
	pop: ({ heap }) => heap.pop(),
	peek: ({ heap }) => heap.peek(),
	has: ({ heap, args }) => heap.has(args[0]),
	delete: ({ heap, args }) => heap.delete(args[0]),
	clear: ({ heap }) => heap.clear(),
	keys: ({ heap }) => [...heap.keys()],
	values: ({ heap }) => [...heap.values()],
	entries: ({ heap }) => [...heap.entries()],
	forEach: ({ heap, args }) => heap.forEach(args[0], args[1]),
	"Symbol.iterator": ({ heap }) => [...heap],
};

function runFor(entry, operation, Heap) {
	let run = runs[operation];
	if (operation === "constructor") {
		run =
			entry.size === 0 && !entry.source && !entry.scenario
				? () => new Heap()
				: ({ args }) => new Heap(...args);
	} else if (operation === "push") {
		if (!entry.scenario && !entry.reenter) run = ({ heap }) => heap.push();
		else if (entry.scenario?.startsWith("variadic"))
			run = ({ heap, args }) => heap.push(...args);
	}
	if (!entry.throws) return run;
	return (input) => {
		try {
			return { value: run(input) };
		} catch (error) {
			if (entry.throws === "sentinel") {
				if (error !== sentinel) throw error;
			} else if (error?.constructor !== errorTypes[entry.throws]) throw error;
			return { error };
		}
	};
}

function validateResult(entry, operation, input, expected, before, result) {
	const { heap, args, visits } = input;
	const key = oracleKey(entry.data);
	if (entry.throws) {
		assert.ok(
			Object.hasOwn(result, "error"),
			`expected ${entry.throws} to be thrown`,
		);
		if (entry.scenario === "throw-callback") {
			assert.equal(visits.length, 1, "callback must stop at the sentinel");
			assertSequence(
				visits[0],
				[before[0], before[0], heap, visits],
				"throwing callback arguments and thisArg",
			);
		}
		if (heap) {
			assertSequence(
				[...heap],
				before,
				"failed operation must preserve heap iteration order",
			);
			assertHeap(heap, expected, key);
		}
		return;
	}
	switch (operation) {
		case "constructor":
			if (entry.source === "set") args[0].clear();
			else if (entry.source === "typed-array") args[0].fill(0);
			else input.items.length = 0;
			assertHeap(result, expected, key);
			return;
		case "push":
			expected.push(...args);
			assert.equal(result, expected.length);
			break;
		case "pop":
		case "peek":
			assertTop(result, expected.map(key).sort(order), expected, key);
			if (operation === "pop" && expected.length > 0) {
				expected.splice(
					expected.findIndex((item) => Object.is(item, result)),
					1,
				);
			}
			break;
		case "has":
			assert.equal(result, expected.includes(args[0]));
			break;
		case "delete": {
			const index = expected.findIndex(
				(item) =>
					item === args[0] || (Number.isNaN(item) && Number.isNaN(args[0])),
			);
			assert.equal(result, index >= 0);
			if (index >= 0) expected.splice(index, 1);
			break;
		}
		case "clear":
			assert.equal(result, undefined);
			expected.length = 0;
			break;
		case "size":
			assert.equal(result, expected.length);
			break;
		case "Symbol.toStringTag":
			assert.equal(result, "Heap");
			break;
		case "entries":
			for (const pair of result) {
				assert.equal(pair.length, 2);
				assert.equal(pair[1], pair[0]);
			}
			assertSequence(
				result.map(([item]) => item),
				before,
				"entries order must match the public iterator",
			);
			break;
		case "keys":
		case "values":
		case "Symbol.iterator":
			assertSequence(
				result,
				before,
				"traversal must match the public iterator",
			);
			break;
		case "forEach":
			assert.equal(result, undefined);
			for (const [value, callbackKey, receiver] of visits) {
				assert.equal(callbackKey, value);
				assert.equal(receiver, heap);
			}
			assertSequence(
				visits.map(([value]) => value),
				before,
				"callback order must match the public iterator",
			);
			break;
	}
	if (readOnly.has(operation) || traversal.has(operation)) {
		assertSequence(
			[...heap],
			before,
			"read must preserve heap iteration order",
		);
	}
	assertHeap(heap, expected, key);
}

export function makeCase(entry, { Heap }) {
	if (!entry) throw new RangeError("Unknown Heap benchmark case");
	if (typeof Heap !== "function")
		throw new TypeError("Heap export is required");
	const operation = entry.api.slice("Heap.".length);
	const reusable = readOnly.has(operation);
	// Budget live fixture and result slots, including traversal tuples.
	const slotsPerItem =
		operation === "entries" || operation === "forEach" ? 8 : 4;
	const requestedSlots = slotsPerItem * Math.max(entry.size, 8);
	const maxBatchSize =
		entry.source === "huge-sparse"
			? 1
			: reusable
				? 4096
				: Math.min(4096, Math.floor(2 ** 21 / requestedSlots));
	return {
		maxBatchSize,
		prepare({ seed, offset, count }) {
			const pool = reusable ? new Array(16) : undefined;
			return Array.from({ length: count }, (_, i) => {
				const index = offset + i;
				if (pool) {
					const slot = index % pool.length;
					return (pool[slot] ??= prepareInput(
						entry,
						operation,
						Heap,
						seed,
						slot,
					));
				}
				return prepareInput(entry, operation, Heap, seed, index);
			});
		},
		run: runFor(entry, operation, Heap),
		validate(seed) {
			for (let index = 19; index < 22; index++) {
				let expected;
				let assertSource;
				const inspectSource = (source) => {
					if (operation !== "constructor" || !entry.throws) {
						expected = [...source];
					}
					assertSource = snapshotSource(source);
					return assertSource;
				};
				const input = prepareInput(
					entry,
					operation,
					Heap,
					seed,
					index,
					inspectSource,
				);
				if (operation === "constructor") {
					inspectSource(constructorSource(entry, input));
				}
				const before = input.heap ? [...input.heap] : undefined;
				if (entry.scenario === "throw-callback") {
					input.args[0] = function (value, key, heap) {
						input.visits.push([value, key, heap, this]);
						fail();
					};
				}
				const result = this.run(input);
				input.disarm();
				assertSource();
				validateResult(entry, operation, input, expected, before, result);
			}
		},
	};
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
