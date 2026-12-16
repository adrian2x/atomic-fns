import assert from "node:assert/strict";

function row(operation, shape, size, details) {
	return {
		id: ["sortedmap", operation, shape].join("/"),
		api: `SortedMap.${operation}`,
		size,
		...details,
	};
}

const sizes = [8, 63, 64, 65, 128, 4096, 100000];
const maxWindowEntries = 400_000;
const lookups = ["get", "has", "rank", "lower", "higher", "floor", "ceiling"];
const walks = [
	"entries",
	"entriesDescending",
	"keys",
	"values",
	"Symbol.iterator",
	"forEach",
];
const mutations = new Set([
	"set",
	"delete",
	"clear",
	"updateRange",
	"removeRange",
]);

export const cases = [
	row("constructor", "empty", 0),
	row("constructor", "singleton", 1),
	...sizes.flatMap((size) => [
		row("constructor", `sequential-${size}`, size),
		row("constructor", `shuffled-${size}`, size, { shuffle: true }),
	]),
	row("constructor", "custom-equal-keys", 8, { fixture: "custom" }),
	row("constructor", "signed-zeros", 3, { fixture: "zeros" }),
	row("constructor", "one-shot", 128, { shuffle: true, iterable: true }),
	row("constructor", "invalid-comparator", 8, {
		fixture: "invalid-comparator",
		error: "TypeError",
	}),
	row("constructor", "non-reflexive-comparator", 8, {
		fixture: "non-reflexive",
		error: "TypeError",
	}),
	row("constructor", "nan", 1, { fixture: "nan", error: "RangeError" }),
	...lookups.flatMap((operation) => [
		row(operation, "empty", 0),
		row(operation, "small-hit", 8),
		row(operation, "medium-gap", 128, { probe: "gap" }),
		row(operation, "large-mixed", 100000, { probe: "mixed", shuffle: true }),
		row(operation, "above", 128, { probe: "above" }),
		row(operation, "below", 128, { probe: "below" }),
		row(operation, "custom-equivalence", 128, { fixture: "custom" }),
	]),
	...["get", "has", "rank", "set", "delete"].map((operation) =>
		row(operation, "signed-zeros", 3, { fixture: "zeros" }),
	),
	row("get", "undefined-value", 8, { probe: "undefined-value" }),
	row("has", "undefined-value", 8, { probe: "undefined-value" }),
	row("get", "hot-set", 100000, { probe: "hot" }),
	row("get", "nan", 0, { fixture: "nan", error: "RangeError" }),
	// Each historical batch is one runner operation.
	row("get", "phase1-lookup", 4096, {
		fixture: "phase1",
		probesPerBatch: 512,
	}),
	row("has", "phase1-miss", 4096, {
		fixture: "phase1",
		probesPerBatch: 512,
	}),
	row("get", "phase1-miss", 4096, {
		fixture: "phase1",
		probesPerBatch: 512,
	}),
	row("set", "phase1-insert", 4096, {
		fixture: "phase1",
		insertsPerBatch: 4096,
	}),
	row("Symbol.iterator", "phase1-iterate", 4096, { fixture: "phase1" }),
	row("entriesBetween", "phase1-range", 4096, {
		fixture: "phase1",
		from: 20000,
		to: 23000,
	}),
	...["size", "firstKey", "lastKey", "at"].flatMap((operation) =>
		[0, 1, 128, 100000].map((size) => row(operation, `size-${size}`, size)),
	),
	row("at", "negative-fraction", 4096, { probe: "negative" }),
	row("at", "out-of-bounds", 128, { probe: "above" }),
	row("Symbol.toStringTag", "populated", 8),
	...walks.flatMap((operation) =>
		[0, 8, 128, 4096, 100000].map((size) =>
			row(operation, `size-${size}`, size),
		),
	),
	row("entries", "seek-gap", 4096, { probe: "gap" }),
	row("entriesDescending", "seek-gap", 4096, { probe: "gap" }),
	row("forEach", "invalid-callback", 8, { error: "TypeError" }),
	...["range", "entriesBetween"].flatMap((operation) =>
		["single", "narrow", "wide", "full", "empty"].map((span) =>
			row(operation, `${span}-100000`, 100000, { span }),
		),
	),
	...[
		["single", 1217, 1218],
		["narrow", 1217, 1281],
		["wide", 20007, 80009],
		["full", 0, 100000],
	].map(([span, from, to]) =>
		row("removeRange", `${span}-100000`, 100000, {
			fixture: "phase1-range",
			from,
			to,
			freshClone: true,
		}),
	),
	row("removeRange", "inclusive-end-100000", 100000, {
		fixture: "phase1-range",
		from: 1217,
		to: 1218,
		freshClone: true,
		options: { inclusiveEnd: true },
	}),
	row("removeRange", "empty", 128, { span: "empty" }),
	row("range", "reverse-limited", 4096, {
		span: "wide",
		options: {
			reverse: true,
			inclusiveStart: false,
			inclusiveEnd: true,
			limit: 9,
		},
	}),
	row("range", "exclusive-start", 128, {
		span: "narrow",
		options: { inclusiveStart: false },
	}),
	row("range", "custom-order", 128, { fixture: "custom", span: "narrow" }),
	row("range", "invalid-limit", 8, {
		span: "full",
		options: { limit: -1 },
		error: "RangeError",
	}),
	row("entriesBetween", "inclusive-limited", 4096, {
		span: "narrow",
		options: { inclusiveEnd: true, limit: 9 },
	}),
	row("entriesBetween", "zero-limit", 8, {
		span: "full",
		options: { limit: 0 },
	}),
	row("set", "split-boundary-insert", 64, { probe: "gap" }),
	row("set", "replace-custom-key", 128, { fixture: "custom" }),
	row("set", "first-write-clone", 100000, { freshClone: true }),
	row("set", "comparator-error", 128, { probe: "gap", error: "TypeError" }),
	row("delete", "hit", 128),
	row("delete", "miss", 128, { probe: "gap" }),
	row("clear", "empty", 0),
	row("clear", "populated", 4096),
	row("clone", "empty", 0),
	row("clone", "custom-order", 128, { fixture: "custom" }),
	row("clone", "large", 100000),
	...[
		["update"],
		["stop"],
		["rollback", "callback"],
		["invalid-directive", "TypeError"],
		["comparator-rollback", "TypeError"],
		["unchanged"],
	].map(([update, error]) =>
		row("updateRange", update, 128, {
			update,
			span: "narrow",
			options: { inclusiveEnd: true },
			...(error && { error }),
		}),
	),
];

const compareNumber = (a, b) => a - b;
const compareCustom = (a, b) => b.rank - a.rank;

function random(seed, index) {
	let value = (seed + Math.imul(index + 1, 0x9e3779b9)) >>> 0;
	value = Math.imul(value ^ (value >>> 16), 0x21f0aaad);
	value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
	return (value ^ (value >>> 15)) >>> 0;
}

function fixture(entry, seed) {
	const { size, shuffle, fixture: kind, probe } = entry;
	if (kind === "phase1-range") {
		const rows = Array.from({ length: size }, (_, i) => [i, i + 7]);
		return {
			rows,
			pairs: rows,
			compare: compareNumber,
			orderKeys: compareNumber,
			keyAt: (i) => i,
		};
	}
	const start = (seed % 65536) * 2 + 2;
	const keyAt = (i) =>
		kind === "custom"
			? { rank: start - i * 2, label: "stored" }
			: start + i * 2;
	const rows = Array.from({ length: size }, (_, i) => [
		keyAt(i),
		probe === "undefined-value" && i === 0 ? undefined : start + i * 3,
	]);
	let pairs = rows;
	let compare;
	if (kind === "custom") {
		compare = compareCustom;
		pairs = [[{ ...rows[0][0], label: "old" }, -1], ...rows];
	} else if (kind === "zeros") {
		pairs = [
			[-0, start],
			[2, start + 1],
			[+0, start + 2],
			[-2, start + 3],
		];
		rows.splice(0, rows.length, pairs[3], [+0, start + 2], pairs[1]);
	} else if (kind === "invalid-comparator") {
		compare = () => Infinity;
	} else if (kind === "non-reflexive") {
		compare = () => 1;
	} else if (kind === "nan" && size) {
		pairs = [[NaN, start]];
	}
	if (shuffle) {
		pairs = pairs.slice();
		for (let i = pairs.length - 1; i > 0; i--) {
			const j = random(seed, i) % (i + 1);
			[pairs[i], pairs[j]] = [pairs[j], pairs[i]];
		}
	}
	return {
		rows,
		pairs,
		compare,
		orderKeys: kind === "custom" ? compareCustom : compareNumber,
		keyAt,
	};
}

function copyPairs(data, entry) {
	return entry.fixture === "custom"
		? data.pairs.map(([key, value]) => [{ ...key }, value])
		: data.pairs.map(([key, value]) => [key, value]);
}

function rangeOptions(entry) {
	return (
		entry.options ??
		(entry.span === "single" ? { inclusiveEnd: true } : undefined)
	);
}

function point(entry, data, bits, index) {
	const { size, probe, fixture: kind } = entry;
	let i = bits % Math.max(size, 1);
	if (probe === "above") i = size;
	else if (probe === "below") i = -1;
	else if (probe === "hot") i %= 16;
	else if (probe === "undefined-value") i = 0;
	if (kind === "zeros") return index % 2 === 0 ? -0 : +0;
	if (kind === "nan") return NaN;
	if (kind === "custom") return { ...data.keyAt(i), label: "probe" };
	const gap =
		probe === "gap" || (probe === "mixed" && (bits & 0x80000000) !== 0);
	return data.keyAt(i) + Number(gap);
}

function bounds(entry, data, bits) {
	const { size, span, from, to } = entry;
	if (from !== undefined) return [from, to];
	if (span === "full") return [data.keyAt(0), data.keyAt(size)];
	if (span === "empty") return [data.keyAt(size), data.keyAt(size)];
	const width =
		span === "single" ? 0 : span === "narrow" ? 12 : Math.floor(size / 2);
	const start = bits % (size - width);
	return [data.keyAt(start), data.keyAt(start + width)];
}

function collect() {
	const state = { keys: [], values: [], receiver: undefined };
	function callback(value, key, receiver) {
		this.keys.push(key);
		this.values.push(value);
		this.receiver = receiver;
	}
	return { state, callback };
}

function updater(update, guard) {
	const calls = [];
	const error = new Error("cancel update");
	const callback = (value, key, map) => {
		calls.push([key, value, map]);
		if (calls.length === 3) {
			if (update === "rollback") throw error;
			if (update === "invalid-directive")
				return { replace: value, remove: true };
			if (update === "comparator-rollback") guard.key = key;
		}
		if (update === "unchanged") return undefined;
		if (calls.length === 2) return { remove: true };
		return {
			replace: value + 1,
			stop: update === "stop" && calls.length === 3,
		};
	};
	return { calls, error, callback };
}

const runs = {
	get: ({ map, key }) => map.get(key),
	has: ({ map, key }) => map.has(key),
	rank: ({ map, key }) => map.rank(key),
	lower: ({ map, key }) => map.lower(key),
	higher: ({ map, key }) => map.higher(key),
	floor: ({ map, key }) => map.floor(key),
	ceiling: ({ map, key }) => map.ceiling(key),
	firstKey: ({ map }) => map.firstKey(),
	lastKey: ({ map }) => map.lastKey(),
	size: ({ map }) => map.size,
	"Symbol.toStringTag": ({ map }) => map[Symbol.toStringTag],
	at: ({ map, at }) => map.at(at),
	entries: ({ map }) => [...map.entries()],
	entriesDescending: ({ map }) => [...map.entriesDescending()],
	keys: ({ map }) => [...map.keys()],
	values: ({ map }) => [...map.values()],
	"Symbol.iterator": ({ map }) => [...map[Symbol.iterator]()],
	forEach: ({ map, callback, state }) => map.forEach(callback, state),
	range: ({ map, from, to, options }) => [...map.range(from, to, options)],
	entriesBetween: ({ map, from, to, options }) =>
		map.entriesBetween(from, to, options),
	removeRange: ({ map, from, to, options }) =>
		map.removeRange(from, to, options),
	updateRange: ({ map, from, to, callback, options }) =>
		map.updateRange(from, to, callback, options),
	set: ({ map, key, value }) => map.set(key, value),
	delete: ({ map, key }) => map.delete(key),
	clear: ({ map }) => map.clear(),
	clone: ({ map }) => map.clone(),
};

function checkMap(map, rows) {
	assert.equal(map.size, rows.length);
	assert.deepEqual([...map], rows);
}

function checkRange(operation, entry, input, result) {
	const { data, from, to, map, calls } = input;
	const options = rangeOptions(entry);
	const { rows, orderKeys } = data;
	const inRange = (k) => {
		const start = orderKeys(k, from);
		const end = orderKeys(k, to);
		return (
			(options?.inclusiveStart === false ? start > 0 : start >= 0) &&
			(options?.inclusiveEnd ? end <= 0 : end < 0)
		);
	};
	const selected = rows.filter(([k]) => inRange(k));
	if (operation === "removeRange") {
		assert.equal(result, selected.length);
		checkMap(
			map,
			rows.filter(([k]) => !inRange(k)),
		);
	} else if (operation === "updateRange") {
		const visited =
			entry.error || entry.update === "stop" ? 3 : selected.length;
		assert.deepEqual(
			calls.map(([k, v]) => [k, v]),
			selected.slice(0, visited),
		);
		assert.ok(calls.every(([, , receiver]) => receiver === map));
		if (!entry.error) assert.equal(result, visited);
		const edits = new Set(selected.slice(0, visited).map(([k]) => k));
		const expected =
			entry.error || entry.update === "unchanged"
				? rows
				: rows
						.filter(([k]) => k !== selected[1][0])
						.map(([k, v]) => [k, edits.has(k) ? v + 1 : v]);
		checkMap(map, expected);
	} else {
		if (options?.reverse) selected.reverse();
		assert.deepEqual(result, selected.slice(0, options?.limit ?? Infinity));
		checkMap(map, rows);
	}
}

function checkResult(operation, entry, input, result) {
	const { map, source, data, key, value, at, state, error, guard } = input;
	const { rows, orderKeys } = data;
	assert.deepEqual(input.options, rangeOptions(entry));
	if (Array.isArray(input.pairs)) assert.deepEqual(input.pairs, data.pairs);
	if (entry.error) {
		if (entry.error === "callback") assert.equal(result, error);
		else
			assert.equal(
				result?.constructor,
				entry.error === "RangeError" ? RangeError : TypeError,
			);
		if (guard) guard.key = undefined;
		if (operation === "updateRange")
			checkRange(operation, entry, input, result);
		else if (map) checkMap(map, rows);
		return;
	}
	if (entry.span || entry.from !== undefined) {
		checkRange(operation, entry, input, result);
		if (source && mutations.has(operation)) checkMap(source, rows);
		return;
	}
	const index = rows.findIndex(([stored]) => orderKeys(stored, key) >= 0);
	const pos = index === -1 ? rows.length : index;
	const hit = pos < rows.length && orderKeys(rows[pos][0], key) === 0;
	switch (operation) {
		case "constructor":
			checkMap(result, rows);
			if (entry.fixture === "custom")
				assert.equal(result.firstKey(), input.pairs[1][0]);
			break;
		case "get":
			assert.equal(result, hit ? rows[pos][1] : undefined);
			break;
		case "has":
			assert.equal(result, hit);
			break;
		case "rank":
			assert.equal(result, pos);
			break;
		case "lower":
			assert.deepEqual(result, rows[pos - 1]);
			break;
		case "higher":
			assert.deepEqual(result, rows[pos + Number(hit)]);
			break;
		case "floor":
			assert.deepEqual(result, rows[pos - Number(!hit)]);
			break;
		case "ceiling":
			assert.deepEqual(result, rows[pos]);
			break;
		case "firstKey":
			assert.deepEqual(result, rows[0]?.[0]);
			break;
		case "lastKey":
			assert.deepEqual(result, rows.at(-1)?.[0]);
			break;
		case "size":
			assert.equal(result, rows.length);
			break;
		case "Symbol.toStringTag":
			assert.equal(result, "SortedMap");
			break;
		case "at":
			assert.deepEqual(result, rows.at(at));
			break;
		case "entries":
			assert.deepEqual(result, entry.probe ? rows.slice(pos) : rows);
			break;
		case "entriesDescending":
			assert.deepEqual(
				result,
				(entry.probe ? rows.slice(0, pos + Number(hit)) : rows).toReversed(),
			);
			break;
		case "keys":
			assert.deepEqual(
				result,
				rows.map(([k]) => k),
			);
			break;
		case "values":
			assert.deepEqual(
				result,
				rows.map(([, v]) => v),
			);
			break;
		case "Symbol.iterator":
			assert.deepEqual(result, rows);
			break;
		case "forEach":
			assert.equal(result, undefined);
			assert.deepEqual(
				state.keys,
				rows.map(([k]) => k),
			);
			assert.deepEqual(
				state.values,
				rows.map(([, v]) => v),
			);
			assert.equal(state.receiver, rows.length ? map : undefined);
			break;
		case "set":
			assert.equal(result, map);
			checkMap(map, [
				...rows.slice(0, pos),
				[key === 0 ? 0 : key, value],
				...rows.slice(pos + Number(hit)),
			]);
			if (entry.fixture === "custom") assert.equal(map.at(pos)[0], key);
			if (source) checkMap(source, rows);
			break;
		case "delete":
			assert.equal(result, hit);
			checkMap(map, hit ? rows.toSpliced(pos, 1) : rows);
			break;
		case "clear":
			assert.equal(result, undefined);
			checkMap(map, []);
			break;
		case "clone":
			assert.notEqual(result, map);
			checkMap(result, rows);
			if (entry.fixture === "custom")
				assert.equal(result.get(key), rows[pos][1]);
			{
				const newKey = data.keyAt(-1);
				result.set(newKey, -1);
				checkMap(result, [[newKey, -1], ...rows]);
			}
			checkMap(map, rows);
			break;
		default:
			assert.fail(`Missing validator for ${operation}`);
	}
}

function phaseOne(entry, SortedMap, operation) {
	const { size, probesPerBatch, from, to } = entry;
	const keys = Array.from({ length: size }, (_, i) => (i * 7919) % 100003);
	const insert = () => {
		const map = new SortedMap();
		for (const key of keys) map.set(key, key);
		return map;
	};
	const source = operation === "set" ? undefined : insert();
	const hit = entry.id.endsWith("/phase1-lookup");
	const queries = Array.from({ length: probesPerBatch ?? 0 }, (_, i) => {
		const key = keys[(i * 251) % size];
		return hit ? key : -1 - key;
	});
	const runs = {
		set: insert,
		get: hit
			? (map) => {
					let sum = 0;
					for (const key of queries) sum += map.get(key);
					return sum;
				}
			: (map) => {
					let found = 0;
					for (const key of queries)
						found += Number(map.get(key) !== undefined);
					return found;
				},
		has: (map) => {
			let sum = 0;
			for (const key of queries) sum += +map.has(key);
			return sum;
		},
		"Symbol.iterator": (map) => {
			let sum = 0;
			for (const pair of map) sum += pair[1];
			return sum;
		},
		entriesBetween: (map) => map.entriesBetween(from, to),
	};
	return {
		...(probesPerBatch && { probesPerBatch }),
		...(operation === "set" && {
			maxBatchSize: Math.floor(maxWindowEntries / size),
		}),
		prepare: ({ count }) => new Array(count).fill(source),
		run: runs[operation],
		validate(seed) {
			const [map] = this.prepare({ seed, offset: 0, count: 1 });
			const result = this.run(map);
			const rows = keys.toSorted(compareNumber).map((key) => [key, key]);
			if (map) checkMap(map, rows);
			if (probesPerBatch) {
				for (const key of queries) {
					const expected = operation === "has" ? false : hit ? key : undefined;
					assert.equal(map[operation](key), expected, `${operation}(${key})`);
				}
				assert.equal(result, hit ? queries.reduce((a, b) => a + b, 0) : 0);
				return;
			}
			if (operation === "set") {
				checkMap(result, rows);
			} else if (operation === "Symbol.iterator") {
				assert.equal(
					result,
					keys.reduce((a, b) => a + b, 0),
				);
			} else {
				assert.deepEqual(
					result,
					rows.filter(([key]) => key >= from && key < to),
				);
			}
		},
	};
}

export function makeCase(entry, { SortedMap }) {
	if (typeof SortedMap !== "function")
		throw new TypeError("SortedMap is required");
	const operation = entry.api.slice("SortedMap.".length);
	if (entry.fixture === "phase1") return phaseOne(entry, SortedMap, operation);
	const { size } = entry;
	const construct = operation === "constructor";
	const destructive = mutations.has(operation);
	const hasRange = entry.span || entry.from !== undefined;
	const holdsLargeResults =
		construct ||
		destructive ||
		walks.includes(operation) ||
		hasRange ||
		operation === "clone";
	// Budget constructor inputs and outputs, and count every clone as a full copy.
	const windowEntries = (construct ? 2 : 1) * Math.max(1, size);
	const maxBatchSize = holdsLargeResults
		? Math.min(4096, Math.floor(maxWindowEntries / windowEntries))
		: 4096;
	let run = runs[operation];
	if (construct) run = ({ pairs, data }) => new SortedMap(pairs, data.compare);
	if (entry.probe && operation === "entries")
		run = ({ map, key }) => [...map.entries(key)];
	if (entry.probe && operation === "entriesDescending")
		run = ({ map, key }) => [...map.entriesDescending(key)];
	const expected = entry.error === "TypeError" ? TypeError : RangeError;
	let cached;
	return {
		maxBatchSize,
		prepare({ seed, offset, count }) {
			const fixtureSeed = entry.fixture === "phase1-range" ? 0 : seed;
			if (cached?.seed !== fixtureSeed) {
				const data = fixture(entry, fixtureSeed);
				const shared = entry.freshClone || !(construct || destructive);
				const source = shared
					? new SortedMap(copyPairs(data, entry), data.compare)
					: undefined;
				cached = { seed: fixtureSeed, data, source };
			}
			const { data, source } = cached;
			return Array.from({ length: count }, (_, i) => {
				const index = offset + i;
				const bits = random(seed, index);
				const key = point(entry, data, bits, index);
				const value = -1 - bits;
				const at =
					entry.probe === "negative"
						? -(bits % size) - 1.5
						: entry.probe === "above"
							? size + 1
							: bits % Math.max(1, size);
				const [from, to] = hasRange ? bounds(entry, data, bits) : [];
				const expectedOptions = rangeOptions(entry);
				const options = expectedOptions && { ...expectedOptions };
				const guarded =
					entry.update === "comparator-rollback" ||
					(operation === "set" && entry.error);
				const guard = guarded ? { key: undefined } : undefined;
				const compare = guarded
					? (a, b) => (a === guard.key || b === guard.key ? Infinity : a - b)
					: data.compare;
				const map = entry.freshClone
					? source.clone()
					: destructive
						? new SortedMap(copyPairs(data, entry), compare)
						: source;
				if (guard && operation === "set") guard.key = key;
				const pairs = construct ? copyPairs(data, entry) : undefined;
				const callback =
					operation === "updateRange"
						? updater(entry.update, guard)
						: operation === "forEach" && !entry.error
							? collect()
							: undefined;
				return {
					data,
					source,
					map,
					key,
					value,
					at,
					from,
					to,
					options,
					pairs: entry.iterable ? pairs.values() : pairs,
					guard,
					...callback,
				};
			});
		},
		run: entry.error
			? (input) => {
					try {
						run(input);
					} catch (error) {
						if (
							entry.error === "callback"
								? error !== input.error
								: !(error instanceof expected)
						)
							throw error;
						return error;
					}
					assert.fail(`Expected ${entry.error} from ${entry.api}`);
				}
			: run,
		validate(seed) {
			const count = Math.min(maxBatchSize, size === 100000 ? 2 : 4);
			for (const input of this.prepare({ seed, offset: seed % 97, count })) {
				if (entry.error && input.map)
					assert.equal(typeof input.map[operation], "function");
				checkResult(operation, entry, input, this.run(input));
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find(({ id }) => id === caseId);
	if (!entry) throw new RangeError(`Unknown benchmark case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
