import assert from "node:assert/strict";

function rows(operation, shapes) {
	return shapes.map(([shape, capacity, size, pattern = shape]) => ({
		id: `cache/${operation}/${shape}`,
		api: `LRUCache.${operation}`,
		capacity,
		size,
		pattern,
	}));
}

export const cases = [
	...rows("constructor", [
		["default", 1024, 0],
		["singleton", 1, 0],
		["small", 8, 0],
		["medium", 128, 0],
		["large", 4096, 0],
		["zero", 0, 0],
		["fraction", 1.5, 0],
		["text", "8", 0],
	]),
	...rows("set", [
		["insert-small", 8, 4, "insert"],
		["insert-medium", 128, 64, "insert"],
		["replace-oldest", 128, 128, "oldest"],
		["replace-newest", 128, 128, "newest"],
		["replace-undefined", 8, 8, "undefined"],
		["evict-singleton", 1, 1, "evict"],
		["evict-small", 8, 8, "evict"],
		["evict-medium", 128, 128, "evict"],
		["evict-large", 4096, 4096, "evict"],
	]),
	...rows("get", [
		["hit-small", 8, 8, "hit"],
		["hit-medium", 128, 128, "hit"],
		["hit-newest-large", 4096, 4096, "newest"],
		["miss-large", 4096, 4096, "miss"],
		["hit-undefined", 8, 8, "undefined"],
		["hit-object", 8, 8],
		["miss-object", 8, 8],
		["mixed-skewed", 128, 128, "mixed"],
	]),
	...["peek", "has"].flatMap((operation) =>
		rows(operation, [
			["hit-small", 8, 8, "hit"],
			["hit-medium", 128, 128, "hit"],
			["hit-large", 4096, 4096, "hit"],
			["miss-large", 4096, 4096, "miss"],
			["hit-undefined", 8, 8, "undefined"],
			["hit-object", 8, 8],
			["miss-object", 8, 8],
		]),
	),
	...rows("delete", [
		["hit-singleton", 1, 1, "hit"],
		["hit-oldest", 8, 8, "oldest"],
		["hit-middle", 128, 128, "middle"],
		["hit-newest", 128, 128, "newest"],
		["miss-large", 4096, 4096, "miss"],
	]),
	...rows("clear", [
		["empty", 8, 0],
		["small", 8, 8],
		["medium", 128, 128],
	]),
	...rows("size", [
		["empty", 8, 0],
		["partial", 128, 64],
		["full", 4096, 4096],
	]),
	...rows("capacity", [
		["singleton", 1, 1],
		["large", 4096, 4096],
	]),
	...rows("Symbol.toStringTag", [["small", 8, 8]]),
	...["keys", "values", "entries", "Symbol.iterator", "forEach"].flatMap(
		(operation) =>
			rows(operation, [
				["empty", 8, 0],
				["small", 8, 8],
				["medium", 128, 128],
				["large", 4096, 4096],
				["undefined", 8, 8],
			]),
	),
	...rows("forEach", [["invalid-callback", 8, 8]]),
];

const iterators = {
	keys: (cache) => cache.keys(),
	values: (cache) => cache.values(),
	entries: (cache) => cache.entries(),
	"Symbol.iterator": (cache) => cache[Symbol.iterator](),
};

function recordEntry(value, key, cache) {
	this.seen[this.index++] = key;
	this.seen[this.index++] = value;
	this.seen[this.index++] = cache;
}

const operations = {
	set: ({ cache, key, value }) => cache.set(key, value),
	get: ({ cache, key }) => cache.get(key),
	peek: ({ cache, key }) => cache.peek(key),
	has: ({ cache, key }) => cache.has(key),
	delete: ({ cache, key }) => cache.delete(key),
	clear: ({ cache }) => cache.clear(),
	size: ({ cache }) => cache.size,
	capacity: ({ cache }) => cache.capacity,
	"Symbol.toStringTag": ({ cache }) => cache[Symbol.toStringTag],
	forEach: ({ cache, callback, context }) => cache.forEach(callback, context),
};

function windowFor(slotsPerInput) {
	return Math.min(4096, Math.floor(32768 / Math.max(1, slotsPerInput)));
}

function mix(seed, index) {
	let value = seed ^ Math.imul(index + 1, 0x9e3779b9);
	value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
	return (value ^ (value >>> 13)) >>> 0;
}

function keyAt(base, rank, pattern, objectKey) {
	if (rank === 0) {
		if (objectKey !== undefined) return objectKey;
		if (pattern === "undefined") return undefined;
	}
	return base + rank;
}

function valueAt(base, rank, pattern) {
	return pattern === "undefined" && rank === 0 ? undefined : base + 2 * rank;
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

export function makeCase(entry, { LRUCache }) {
	if (!entry) throw new RangeError("Unknown cache case");
	if (typeof LRUCache !== "function") throw new TypeError("Expected LRUCache");

	const { api, capacity, size, pattern } = entry;
	const operation = api.slice("LRUCache.".length);
	if (operation === "constructor") {
		const ErrorType =
			pattern === "text"
				? TypeError
				: pattern === "zero" || pattern === "fraction"
					? RangeError
					: undefined;
		const construct =
			pattern === "default"
				? () => new LRUCache()
				: (input) => new LRUCache(input);
		return {
			// A reference constructor may allocate its capacity up front.
			maxBatchSize: ErrorType ? 4096 : windowFor(capacity),
			prepare: ({ count }) => new Array(count).fill(capacity),
			run: ErrorType
				? (input) => {
						try {
							new LRUCache(input);
						} catch (error) {
							if (!(error instanceof ErrorType)) throw error;
							return error;
						}
						assert.fail(`Expected constructor to throw ${ErrorType.name}`);
					}
				: construct,
			validate(seed) {
				const [input] = this.prepare({ seed, offset: 0, count: 1 });
				const result = this.run(input);
				if (ErrorType) {
					assert.equal(result?.constructor, ErrorType);
				} else {
					assert.equal(result.capacity, capacity);
					assert.equal(result.size, 0);
					assert.deepEqual(Array.from(result.entries()), []);
				}
			},
		};
	}

	const iterator = Object.hasOwn(iterators, operation)
		? iterators[operation]
		: undefined;
	const invalidCallback =
		operation === "forEach" && pattern === "invalid-callback";
	const miss = pattern === "miss" || pattern === "miss-object";
	const objectKeys = pattern === "hit-object" || pattern === "miss-object";
	const fresh =
		operation === "set" ||
		operation === "clear" ||
		(operation === "delete" && !miss) ||
		(operation === "get" && !miss && pattern !== "newest");
	const run = iterator
		? ({ cache }) => [...iterator(cache)]
		: invalidCallback
			? ({ cache }) => {
					try {
						cache.forEach(null);
					} catch (error) {
						if (!(error instanceof TypeError)) throw error;
						return error;
					}
					assert.fail("Expected forEach to throw TypeError");
				}
			: operations[operation];
	if (typeof run !== "function")
		throw new RangeError(`Unknown cache API: ${api}`);

	function fixture(seed, index) {
		const choice = mix(seed, index);
		const slot = choice % 8;
		const base = mix(seed, fresh && pattern !== "mixed" ? index : slot);
		let rank = (choice >>> 3) % Math.max(1, size);
		switch (pattern) {
			case "oldest":
			case "undefined":
			case "hit-object":
				rank = 0;
				break;
			case "middle":
				rank = Math.floor(size / 2);
				break;
			case "newest":
				rank = size - 1;
				break;
			case "mixed": {
				const lane = (seed + index) % 8;
				rank = lane < 5 ? lane % 2 : lane === 5 ? rank : -1;
				break;
			}
			case "miss":
			case "miss-object":
			case "insert":
			case "evict":
				rank = -1;
				break;
		}
		const value = -base - 1;
		const key = rank < 0 ? value : keyAt(base, rank, pattern);
		return { base, key, rank, slot, value };
	}

	function build(base) {
		const cache = new LRUCache(capacity);
		const objectKey = objectKeys ? { id: base } : undefined;
		for (let rank = 0; rank < size; rank++) {
			cache.set(
				keyAt(base, rank, pattern, objectKey),
				valueAt(base, rank, pattern),
			);
		}
		if (invalidCallback && typeof cache.forEach !== "function") {
			throw new TypeError("Expected LRUCache.forEach");
		}
		return { cache, objectKey };
	}

	function expectedState(base, objectKey) {
		return Array.from({ length: size }, (_, rank) => [
			keyAt(base, rank, pattern, objectKey),
			valueAt(base, rank, pattern),
		]);
	}

	function assertState(cache, expected) {
		assert.equal(cache.size, expected.length);
		const actual = Array.from(cache.entries());
		assert.deepEqual(actual, expected);
		if (objectKeys) {
			for (const [index, [key]] of expected.entries()) {
				assert.equal(actual[index][0], key);
			}
		}
	}

	function expectedIteration(expected) {
		if (operation === "keys") return expected.map(([key]) => key);
		if (operation === "values") return expected.map(([, value]) => value);
		return expected;
	}

	function assertCallbacks(input, expected, result) {
		assert.equal(result, undefined);
		assert.equal(input.context.index, 3 * expected.length);
		for (const [i, [key, value]] of expected.entries()) {
			assert.equal(input.context.seen[3 * i], key);
			assert.equal(input.context.seen[3 * i + 1], value);
			assert.equal(input.context.seen[3 * i + 2], input.cache);
		}
	}

	const outputSlots =
		operation === "keys" || operation === "values"
			? size
			: iterator || (operation === "forEach" && !invalidCallback)
				? 3 * size
				: 0;
	return {
		// Count one receiver per input in traversal batches. Other shared batches
		// retain at most eight receivers of at most 4096 entries each.
		maxBatchSize:
			fresh || outputSlots > 0 ? windowFor(capacity + outputSlots) : 4096,
		prepare({ seed, offset, count }) {
			const shared = [];
			return Array.from({ length: count }, (_, i) => {
				const { base, key, slot, value } = fixture(seed, offset + i);
				const { cache, objectKey } = fresh
					? build(base)
					: (shared[slot] ??= build(base));
				if (operation === "forEach" && !invalidCallback) {
					return {
						cache,
						callback: recordEntry,
						context: { seen: new Array(3 * size), index: 0 },
					};
				}
				if (objectKeys) {
					return {
						cache,
						key: miss ? { id: base } : objectKey,
						objectKey,
					};
				}
				return { cache, key, value };
			});
		},
		run,
		validate(seed) {
			const offset = 37;
			const count = Math.min(this.maxBatchSize, 16);
			const inputs = this.prepare({ seed, offset, count });
			for (const [i, input] of inputs.entries()) {
				const { base, key, rank, value } = fixture(seed, offset + i);
				const expected = expectedState(base, input.objectKey);
				const result = this.run(input);
				const { cache } = input;
				switch (operation) {
					case "set":
						assert.equal(result, cache);
						if (rank >= 0) expected.splice(rank, 1);
						else if (size === capacity) expected.shift();
						expected.push([key, value]);
						break;
					case "get":
						assert.equal(result, expected[rank]?.[1]);
						if (rank >= 0) expected.push(expected.splice(rank, 1)[0]);
						break;
					case "peek":
						assert.equal(result, expected[rank]?.[1]);
						break;
					case "has":
						assert.equal(result, rank >= 0);
						break;
					case "delete":
						assert.equal(result, rank >= 0);
						if (rank >= 0) expected.splice(rank, 1);
						break;
					case "clear":
						assert.equal(result, undefined);
						expected.length = 0;
						break;
					case "size":
						assert.equal(result, size);
						break;
					case "capacity":
						assert.equal(result, capacity);
						break;
					case "Symbol.toStringTag":
						assert.equal(result, "LRUCache");
						assert.equal(
							Object.prototype.toString.call(cache),
							"[object LRUCache]",
						);
						break;
					case "keys":
					case "values":
					case "entries":
					case "Symbol.iterator": {
						const cursor = iterator(cache);
						assert.equal(cursor[Symbol.iterator](), cursor);
						assert.equal(typeof cursor.next, "function");
						assert.deepEqual(result, expectedIteration(expected));
						break;
					}
					case "forEach":
						if (invalidCallback) assert.equal(result?.constructor, TypeError);
						else assertCallbacks(input, expected, result);
						break;
				}
				assertState(cache, expected);
			}

			if (
				size === 0 ||
				(!iterator && (operation !== "forEach" || invalidCallback))
			)
				return;
			const [input] = this.prepare({ seed, offset, count: 1 });
			const expected = expectedState(fixture(seed, offset).base);
			if (iterator) {
				const snapshot = iterator(input.cache);
				input.cache.set(expected[0][0], -1);
				input.cache.clear();
				assert.deepEqual(Array.from(snapshot), expectedIteration(expected));
			} else {
				input.callback = function (value, key, cache) {
					recordEntry.call(this, value, key, cache);
					if (this.index === 3) {
						cache.set(expected[1][0], -1);
					} else if (this.index === 6) {
						assert.equal(cache.peek(key), -1);
						cache.clear();
					}
				};
				assertCallbacks(input, expected, this.run(input));
				assertState(input.cache, []);
			}
		},
	};
}
