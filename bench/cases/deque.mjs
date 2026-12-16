import assert from "node:assert/strict";

const sizes = [8, 128, 4096];
const expectedThrow = Symbol("expected throw");
const iteratorOperations = ["keys", "values", "entries", "iterator"];
const members = {
	iterator: "Symbol.iterator",
	"to-string-tag": "Symbol.toStringTag",
};

function row(operation, shape, size, options) {
	const member = Object.hasOwn(members, operation)
		? members[operation]
		: operation;
	return {
		id: `deque/${operation}/${shape}`,
		api: `Deque.${member}`,
		size,
		...options,
	};
}

export const cases = [
	...sizes.flatMap((size) => [
		row("constructor", `array-${size}`, size),
		row("constructor", `iterable-${size}`, size, { source: "iterator" }),
		row("clear", `wrapped-${size}`, size, { wrapped: true }),
		row("at", `wrapped-negative-${size}`, size, {
			wrapped: true,
			position: "negative",
		}),
		row("set", `wrapped-negative-${size}`, size, {
			wrapped: true,
			position: "negative",
		}),
		row("includes", `late-hit-${size}`, size, { position: "late" }),
		row("includes", `wrapped-miss-${size}`, size, {
			wrapped: true,
			position: "missing",
		}),
		row("forEach", `wrapped-${size}`, size, { wrapped: true }),
		...iteratorOperations.map((operation) =>
			row(operation, `wrapped-${size}`, size, { wrapped: true }),
		),
	]),
	row("constructor", "empty", 0, { source: "omitted" }),
	row("constructor", "sparse-array-8", 8, { source: "sparse" }),
	row("constructor", "generator-128", 128, { source: "generator" }),
	row("constructor", "unbounded-infinity", 8, { maxlen: "Infinity" }),
	row("constructor", "bounded-overflow", 128, { maxlen: 11 }),
	row("constructor", "bounded-zero", 8, { maxlen: 0 }),
	row("constructor", "uint8-storage", 128, { storage: "uint8" }),
	row("constructor", "non-iterable", 0, {
		source: "scalar",
		error: "TypeError",
	}),
	row("constructor", "invalid-maxlen", 0, { maxlen: -1, error: "RangeError" }),
	row("size", "empty", 0),
	row("size", "bounded-wrapped", 128, { wrapped: true, maxlen: 128 }),
	row("maxlen", "unbounded", 8),
	row("maxlen", "bounded", 8, { maxlen: 11 }),
	row("maxlen", "bounded-zero", 0, { maxlen: 0 }),
	row("to-string-tag", "small", 8),
	row("clear", "empty", 0),
	...["push", "unshift"].flatMap((operation) => [
		row(operation, "empty", 0),
		row(operation, "spare-small", 5),
		row(operation, "spare-large", 4095),
		row(operation, "wrapped-grow", 128, { wrapped: true }),
		row(operation, "wrapped-grow-clamped", 8, { wrapped: true, maxlen: 11 }),
		row(operation, "bounded-evict-small", 5, { maxlen: 5 }),
		row(operation, "bounded-evict", 128, { wrapped: true, maxlen: 128 }),
		row(operation, "bounded-evict-two", 8, {
			wrapped: true,
			maxlen: 8,
			argumentCount: 2,
		}),
		row(operation, "bounded-zero", 0, { maxlen: 0 }),
		row(operation, "uint8-reject-eviction", 8, {
			wrapped: true,
			maxlen: 8,
			storage: "uint8",
			error: "TypeError",
		}),
	]),
	...["pop", "shift"].flatMap((operation) => [
		row(operation, "empty", 0),
		row(operation, "singleton", 1),
		row(operation, "wrapped-large", 4096, { wrapped: true, maxlen: 4096 }),
	]),
	row("at", "present", 8),
	row("at", "missing", 128, { position: "missing" }),
	row("at", "empty", 0),
	row("at", "nan-index", 8, { position: "nan" }),
	row("set", "present", 8),
	row("set", "uint8-coercion", 8, { storage: "uint8" }),
	row("set", "missing", 128, { position: "missing", error: "RangeError" }),
	row("includes", "first-hit", 8, { position: "first" }),
	row("includes", "nan-hit", 8, { position: "nan" }),
	row("includes", "empty", 0, { position: "missing" }),
	row("forEach", "empty", 0),
	row("forEach", "invalid-callback", 8, { error: "TypeError" }),
	...iteratorOperations.map((operation) => row(operation, "empty", 0)),
	...iteratorOperations.map((operation) =>
		row(operation, "live-mutation", 3, { live: true }),
	),
];

function wordAt(seed, index) {
	let value = (seed + Math.imul(index + 1, 0x9e3779b9)) >>> 0;
	value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
	return (value ^ (value >>> 15)) >>> 0;
}

function* generate(items) {
	yield* items;
}

function fixture(entry, operation, seed, index) {
	const { size, position, source, storage, maxlen, error, wrapped } = entry;
	const word = wordAt(seed, index);
	const base = 256 + (word % 1_000_000);
	const stride = 1 + (word % 7);
	const items = Array.from({ length: size }, (_, i) => base + i * stride);
	if (operation === "includes" && position === "nan") items[word % size] = NaN;
	if (source === "sparse") delete items[1 + (word % (size - 2))];
	const values =
		storage === "uint8"
			? items.map((value) => value & 255)
			: source === "sparse"
				? Array.from(items)
				: items;
	const head = wrapped ? 1 + (word % 7) : 0;
	const value = error === "TypeError" && storage === "uint8" ? 1n : -base;
	let offset = size === 0 ? 0 : word % size;
	if (position === "missing") offset = size + 1 + (word % 8);
	if (position === "negative") offset -= size;
	if (position === "nan") offset = NaN;

	let needle = value;
	if (position === "late") needle = values[size - 1 - (word % 4)];
	if (position === "first") needle = values[0];
	if (position === "nan") needle = NaN;

	let options;
	if (maxlen !== undefined) {
		options = { maxlen: maxlen === "Infinity" ? Infinity : maxlen };
	}
	if (storage === "uint8") options = { maxlen, arrType: Uint8Array };

	let initial = items;
	if (source === "omitted") initial = undefined;
	if (source === "scalar") initial = base;
	if (source === "iterator") initial = items.values();
	if (source === "generator") initial = generate(items);

	return {
		initial,
		items,
		values,
		head,
		offset,
		options,
		value,
		other: -base - 1,
		needle,
	};
}

function sumValue(value) {
	this.sum += value;
}

function prepareInput(Deque, entry, operation, data) {
	const { initial, options, items, head, offset, value, other, needle } = data;
	if (operation === "constructor") return { initial, options };

	// Fill the ring, advance its head, then refill across the boundary.
	const deque =
		head === 0
			? new Deque(initial, options)
			: new Deque([...items.slice(-head), ...items.slice(0, -head)], options);
	for (let i = 0; i < head; i++) deque.shift();
	for (let i = items.length - head; i < items.length; i++) deque.push(items[i]);

	if (entry.error && typeof deque[operation] !== "function") {
		throw new TypeError(`Expected Deque.${operation} to be callable`);
	}
	if (operation === "forEach") {
		return {
			deque,
			callback: entry.error ? null : sumValue,
			state: { sum: 0 },
		};
	}
	return { deque, offset, value, other, needle };
}

const operations = {
	size: ({ deque }) => deque.size,
	maxlen: ({ deque }) => deque.maxlen,
	"to-string-tag": ({ deque }) => deque[Symbol.toStringTag],
	clear: ({ deque }) => deque.clear(),
	push: ({ deque, value }) => deque.push(value),
	unshift: ({ deque, value }) => deque.unshift(value),
	pop: ({ deque }) => deque.pop(),
	shift: ({ deque }) => deque.shift(),
	at: ({ deque, offset }) => deque.at(offset),
	set: ({ deque, offset, value }) => deque.set(offset, value),
	includes: ({ deque, needle }) => deque.includes(needle),
	forEach: ({ deque, callback, state }) => deque.forEach(callback, state),
	keys: ({ deque }) => [...deque.keys()],
	values: ({ deque }) => [...deque.values()],
	entries: ({ deque }) => [...deque.entries()],
	iterator: ({ deque }) => [...deque],
};

function operationFor(Deque, entry, operation) {
	if (operation === "constructor") {
		if (entry.source === "omitted") return () => new Deque();
		if (entry.maxlen === undefined && entry.storage === undefined) {
			return ({ initial }) => new Deque(initial);
		}
		return ({ initial, options }) => new Deque(initial, options);
	}
	if (entry.argumentCount === 2) {
		return operation === "push"
			? ({ deque, value, other }) => deque.push(value, other)
			: ({ deque, value, other }) => deque.unshift(value, other);
	}
	if (entry.live) {
		const member = operation === "iterator" ? Symbol.iterator : operation;
		return ({ deque, value, other }) => {
			const iterator = deque[member]();
			const first = iterator.next();
			deque.shift();
			deque.set(-1, value);
			deque.push(other, other - 1);
			return { first, rest: [...iterator] };
		};
	}
	return operations[operation];
}

function assertDeque(deque, values) {
	assert.equal(deque.size, values.length);
	assert.deepEqual([...deque], values);
}

function bounded(values, maxlen, front = false) {
	if (maxlen === undefined) return values;
	return front
		? values.slice(0, maxlen)
		: values.slice(Math.max(0, values.length - maxlen));
}

function checkLiveIteration(operation, data, deque, { first, rest }) {
	const { values, value, other } = data;
	const updated = [values[1], value, other, other - 1];
	assert.ok(!first.done, "expected the iterator to yield before mutation");
	switch (operation) {
		case "keys":
			assert.equal(first.value, 0);
			assert.deepEqual(rest, [1, 2, 3]);
			break;
		case "entries":
			assert.deepEqual(first.value, [0, values[0]]);
			assert.deepEqual(
				rest,
				updated.slice(1).map((item, i) => [i + 1, item]),
			);
			break;
		default:
			assert.equal(first.value, values[0]);
			assert.deepEqual(rest, updated.slice(1));
	}
	assertDeque(deque, updated);
}

function checkResult(entry, operation, data, input, result) {
	const { offset, value, other, needle } = data;
	let { values } = data;
	const { argumentCount, storage } = entry;
	const maxlen = entry.maxlen === "Infinity" ? undefined : entry.maxlen;
	const { deque } = input;
	const indices = () => values.map((_, i) => i);

	if (operation === "constructor" && Array.isArray(data.initial)) {
		assert.deepEqual(input.initial, data.initial, "expected unchanged source");
	}
	if (entry.error) {
		assert.equal(result, expectedThrow, `expected to throw ${entry.error}`);
		if (deque !== undefined) assertDeque(deque, values);
		return;
	}
	if (entry.live) {
		checkLiveIteration(operation, data, deque, result);
		return;
	}

	let expected;
	switch (operation) {
		case "constructor":
			assert.equal(result.maxlen, maxlen);
			assertDeque(result, bounded(values, maxlen));
			return;
		case "size":
			expected = values.length;
			break;
		case "maxlen":
			expected = maxlen;
			break;
		case "to-string-tag":
			expected = "Deque";
			break;
		case "clear":
			values = [];
			break;
		case "unshift":
		case "push": {
			const added = argumentCount === 2 ? [value, other] : [value];
			const front = operation === "unshift";
			values = bounded(
				front ? added.concat(values) : values.concat(added),
				maxlen,
				front,
			);
			expected = values.length;
			break;
		}
		case "pop":
			expected = values.pop();
			break;
		case "shift":
			expected = values.shift();
			break;
		case "at":
			expected = values.at(offset);
			break;
		case "set":
			values = values.with(offset, storage === "uint8" ? value & 255 : value);
			assert.equal(result, deque);
			assertDeque(deque, values);
			return;
		case "includes":
			expected = values.includes(needle);
			break;
		case "forEach":
			assert.equal(
				input.state.sum,
				values.reduce((sum, item) => sum + item, 0),
			);
			break;
		case "keys":
			expected = indices();
			break;
		case "entries":
			expected = values.map((item, i) => [i, item]);
			break;
		case "values":
		case "iterator":
			expected = values;
			break;
	}
	assert.deepEqual(result, expected);
	assertDeque(deque, values);
}

export function makeCase(entry, { Deque }) {
	if (!entry) throw new RangeError("Unknown Deque benchmark case");
	if (typeof Deque !== "function")
		throw new TypeError("Expected a Deque constructor");
	const operation = entry.id.split("/")[1];
	const call = operationFor(Deque, entry, operation);
	const ErrorType = entry.error === "TypeError" ? TypeError : RangeError;
	return {
		maxBatchSize: Math.min(4096, Math.floor(2 ** 18 / Math.max(8, entry.size))),
		prepare({ seed, offset, count }) {
			return Array.from({ length: count }, (_, i) =>
				prepareInput(
					Deque,
					entry,
					operation,
					fixture(entry, operation, seed, offset + i),
				),
			);
		},
		run: entry.error
			? (input) => {
					try {
						return call(input);
					} catch (error) {
						if (!(error instanceof ErrorType)) throw error;
						return expectedThrow;
					}
				}
			: call,
		validate(seed) {
			const offset = 11;
			const inputs = this.prepare({ seed, offset, count: 3 });
			for (const [i, input] of inputs.entries()) {
				const data = fixture(entry, operation, seed, offset + i);
				if (input.deque !== undefined) assertDeque(input.deque, data.values);
				checkResult(entry, operation, data, input, this.run(input));
				if (operation === "forEach" && !entry.error) {
					let index = 0;
					const callback = function (value, actualIndex, deque) {
						assert.equal(this, input.state);
						assert.equal(deque, input.deque);
						assert.equal(actualIndex, index);
						assert.equal(value, data.values[index++]);
					};
					assert.equal(this.run({ ...input, callback }), undefined);
					assert.equal(index, data.values.length);
					assertDeque(input.deque, data.values);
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
		cases.find((entry) => entry.id === caseId),
		await import(implementationUrl),
	);
}
