import assert from "node:assert/strict";

const balanced = [
	{ length: 8, groups: 6 },
	{ length: 8, groups: 7, start: 3 },
];
const sparse = [
	{ length: 128, groups: 24, holeEvery: 4 },
	{ length: 64, groups: 20, start: 12 },
];
const repeatedThreeLists = [
	{ length: 128, groups: 16 },
	{ length: 128, groups: 8, start: 9 },
	{ length: 128, groups: 8, start: 5 },
];
const largeFirst = [
	{ length: 4096, groups: 3072 },
	{ length: 8, groups: 8, start: 100 },
];
const largeSecond = [
	{ length: 8, groups: 8 },
	{ length: 4096, groups: 1024, start: 4 },
];

function chunkCase(name, length, width, extra = {}) {
	return { id: `array/chunk/${name}`, api: "chunk", length, width, ...extra };
}

function setCase(name, api, value, lists) {
	return { id: `array/${api}/${name}`, api, value, lists };
}

export const cases = [
	chunkCase("empty", 0, 3),
	chunkCase("singleton", 1, 8),
	chunkCase("invalid-width", 1, 0, { throws: "RangeError" }),
	chunkCase("small-tail", 8, 3),
	chunkCase("medium-narrow", 128, 2),
	chunkCase("large-wide", 4096, 256),
	chunkCase("large-sparse-tail", 4099, 64, { presentEvery: 16 }),
	setCase("small-numbers", "uniqWith", "number", [{ length: 8, groups: 6 }]),
	setCase("medium-repeated-records", "uniqWith", "record", [
		{ length: 128, groups: 12 },
	]),
	setCase("large-distinct-numbers", "uniqWith", "number", [
		{ length: 512, groups: 512 },
	]),
	setCase("sparse-records", "uniqWith", "record", [
		{ length: 128, groups: 24, holeEvery: 4 },
	]),
	setCase("normalizing-comparator", "uniqWith", "normalized-record", [
		{ length: 64, groups: 40 },
	]),
	setCase("one-shot-records", "uniqWith", "record", [
		{ length: 128, groups: 24, input: "generator" },
	]),
	...[
		"uniqWith",
		"differenceBy",
		"differenceWith",
		"intersectionBy",
		"xorBy",
	].flatMap((api) => {
		const empty = { length: 0, groups: 0 };
		const singleton = { length: 1, groups: 1 };
		const unary = api === "uniqWith" || api === "xorBy";
		return [
			setCase(
				"empty-list",
				api,
				"number",
				api === "uniqWith" ? [empty] : [singleton, empty],
			),
			setCase(
				"singleton",
				api,
				"number",
				unary
					? [singleton]
					: [
							singleton,
							{ ...singleton, start: api === "intersectionBy" ? 0 : 1 },
						],
			),
		];
	}),
	setCase("empty-first", "xorBy", "number", [
		{ length: 0, groups: 0 },
		balanced[1],
	]),
	...["differenceBy", "differenceWith", "intersectionBy", "xorBy"].map((api) =>
		setCase("one-shot-second", api, "record", [
			balanced[0],
			{ ...balanced[1], input: "generator" },
		]),
	),
	setCase("small-balanced", "differenceBy", "number", balanced),
	setCase("medium-sparse", "differenceBy", "record", sparse),
	setCase("large-first", "differenceBy", "record", largeFirst),
	setCase("large-second", "differenceBy", "number", largeSecond),
	setCase("repeated-three-lists", "differenceBy", "record", repeatedThreeLists),
	setCase("small-balanced", "differenceWith", "number", balanced),
	setCase("medium-sparse", "differenceWith", "record", sparse),
	setCase("large-skewed", "differenceWith", "number", [
		{ length: 512, groups: 512 },
		{ length: 8, groups: 8, start: 100 },
	]),
	setCase(
		"normalizing-comparator-three-lists",
		"differenceWith",
		"normalized-record",
		[
			{ length: 64, groups: 40 },
			{ length: 32, groups: 20, start: 20 },
			{ length: 8, groups: 6, start: 10 },
		],
	),
	setCase("small-balanced", "intersectionBy", "number", balanced),
	setCase("medium-sparse", "intersectionBy", "record", [
		sparse[0],
		{ ...sparse[1], holeEvery: 4 },
	]),
	setCase("large-first", "intersectionBy", "record", largeFirst),
	setCase("large-second", "intersectionBy", "number", largeSecond),
	setCase(
		"repeated-three-lists",
		"intersectionBy",
		"record",
		repeatedThreeLists,
	),
	setCase("small-balanced", "xorBy", "number", balanced),
	setCase("medium-sparse", "xorBy", "record", sparse),
	setCase("large-skewed", "xorBy", "record", [
		{ length: 8, groups: 8 },
		{ length: 4096, groups: 3072, start: 4 },
	]),
	setCase("repeated-three-lists", "xorBy", "record", repeatedThreeLists),
	setCase("small-balanced", "xor", "number", balanced),
	setCase("large-skewed", "xor", "number", [
		{ length: 8, groups: 8 },
		{ length: 4096, groups: 3072, start: 4 },
	]),
];

function random(seed, index) {
	let state = (seed ^ Math.imul(index, 0x85ebca6b)) >>> 0;
	return () => {
		state = (state + 0x9e3779b9) >>> 0;
		const mixed = Math.imul(state ^ (state >>> 16), 0x21f0aaad);
		const bits = Math.imul(mixed ^ (mixed >>> 15), 0x735a2d97);
		return (bits ^ (bits >>> 15)) >>> 0;
	};
}

function makeHoles(array, holeEvery, draw) {
	if (holeEvery === undefined) return;
	for (let i = draw() % holeEvery; i < array.length; i += holeEvery) {
		delete array[i];
	}
}

function makeChunkInput({ length, presentEvery }, draw) {
	if (presentEvery !== undefined) {
		const array = new Array(length);
		for (let i = draw() % presentEvery; i < length; i += presentEvery) {
			array[i] = draw();
		}
		return array;
	}
	const array = [];
	for (let i = 0; i < length; i++) array.push(draw());
	return array;
}

function makeList({ length, groups, start = 0, holeEvery }, value, base, draw) {
	const list = [];
	for (let i = 0; i < length; i++) {
		const group = base + start + (i % groups);
		const payload = draw();
		if (value === "number") {
			list.push(group + (payload % 16) / 16);
		} else if (value === "record") {
			list.push({ key: group, payload });
		} else {
			const prefix =
				group % 2 ? ["GrÓup ", "gro\u0301up "] : ["Téam ", "te\u0301am "];
			const label = prefix[payload % 2] + Math.floor(group / 2);
			list.push({ key: (payload >>> 1) % 4, payload, label });
		}
	}
	for (let i = length - 1; i > 0; i--) {
		const j = draw() % (i + 1);
		const item = list[i];
		list[i] = list[j];
		list[j] = item;
	}
	makeHoles(list, holeEvery, draw);
	return list;
}

function* streamRecords(records) {
	yield* records;
}

const numberKey = Math.floor;
const recordKey = (row) => row.key;
const sparseKey = (row) => row?.key;
const equalNumbers = (a, b) => numberKey(a) === numberKey(b);
const equalRecords = (a, b) => recordKey(a) === recordKey(b);
const equalSparseRecords = (a, b) => sparseKey(a) === sparseKey(b);
const equalLabels = (a, b) =>
	a.label.normalize("NFC").toLowerCase() ===
	b.label.normalize("NFC").toLowerCase();

function callbackFor({ api, value, lists }) {
	if (value === "normalized-record") return equalLabels;
	const compare = api === "uniqWith" || api === "differenceWith";
	if (value === "number") return compare ? equalNumbers : numberKey;
	const sparse = lists.some(({ holeEvery }) => holeEvery !== undefined);
	if (sparse) return compare ? equalSparseRecords : sparseKey;
	if (compare) return equalRecords;
	return recordKey;
}

function expectedChunks(array, width) {
	return Array.from({ length: Math.ceil(array.length / width) }, (_, n) => {
		const start = n * width;
		const block = new Array(Math.min(width, array.length - start));
		for (let i = 0; i < block.length; i++) {
			if (Object.hasOwn(array, start + i)) block[i] = array[start + i];
		}
		return block;
	});
}

function expectedSet({ api, value }, lists) {
	let keyOf = (row) => row?.key;
	if (value === "number") keyOf = Math.trunc;
	if (api === "xor") keyOf = (item) => item;
	if (value === "normalized-record") {
		keyOf = (row) => row.label.toLowerCase().normalize("NFC");
	}
	const occurrences = lists.flatMap((list, source) =>
		Array.from(list, (item) => ({ item, source })),
	);
	const groups = Map.groupBy(occurrences, ({ item }) => keyOf(item));
	const expected = [];
	for (const group of groups.values()) {
		const [{ item, source }] = group;
		const listCount = new Set(group.map(({ source }) => source)).size;
		switch (api) {
			case "uniqWith":
			case "xor":
			case "xorBy":
				if (listCount === 1) expected.push(item);
				break;
			case "differenceBy":
			case "differenceWith":
				if (source === 0 && listCount === 1) expected.push(item);
				break;
			case "intersectionBy":
				if (listCount === lists.length) expected.push(item);
				break;
		}
	}
	return expected;
}

function assertElements(actual, original) {
	for (let i = 0; i < original.length; i++) {
		assert.strictEqual(actual[i], original[i]);
	}
}

export function makeCase(entry, apiObject) {
	if (!entry) throw new RangeError("Unknown array benchmark case");
	const operation = apiObject[entry.api];
	if (typeof operation !== "function") {
		throw new TypeError(`Missing array benchmark operation: ${entry.api}`);
	}
	const isChunk = entry.api === "chunk";
	const hasCallback = !isChunk && entry.api !== "xor";
	const callback = hasCallback ? callbackFor(entry) : undefined;
	const streams = entry.lists?.some(({ input }) => input === "generator")
		? new WeakMap()
		: undefined;
	// Budget the live inputs and retained results in a single engine window.
	const bytesPerCall = entry.throws
		? 2048
		: isChunk
			? entry.length * 24 + Math.ceil(entry.length / entry.width) * 64
			: entry.lists.reduce((total, { length }) => total + length, 0) *
				(entry.value === "normalized-record" ? 192 : 96);
	const run = entry.throws
		? (args) => {
				try {
					return { returned: operation(...args) };
				} catch (error) {
					if (!(error instanceof RangeError)) throw error;
					return { thrown: error };
				}
			}
		: (args) => operation(...args);

	function inputLists(args) {
		const lists = hasCallback || isChunk ? args.slice(0, -1) : args;
		return lists.map((input) => streams?.get(input) ?? input);
	}

	function checkResult(result, lists) {
		if (entry.throws) {
			assert.equal(result.thrown?.constructor, RangeError);
			return;
		}
		const expected = isChunk
			? expectedChunks(lists[0], entry.width)
			: expectedSet(entry, lists);
		assert.deepEqual(result, expected);
		return expected;
	}

	return {
		maxBatchSize: Math.min(
			4096,
			Math.floor((4 * 1024 ** 2) / Math.max(128, bytesPerCall)),
		),
		prepare({ seed, offset, count }) {
			return Array.from({ length: count }, (_, i) => {
				const draw = random(seed, offset + i);
				if (isChunk) {
					return [makeChunkInput(entry, draw), entry.width];
				}
				const base = draw() % 8192;
				const inputs = entry.lists.map((shape) => {
					const list = makeList(shape, entry.value, base, draw);
					if (shape.input !== "generator") return list;
					const iterator = streamRecords(list);
					streams.set(iterator, list);
					return iterator;
				});
				return hasCallback ? [...inputs, callback] : inputs;
			});
		},
		run,
		after(inputs, outputs, { seed, offset }) {
			if (offset !== 0) return;
			const [args] = this.prepare({ seed, offset, count: 1 });
			const lists = inputLists(args);
			assert.deepEqual(inputLists(inputs[0]), lists);
			checkResult(outputs[0], lists);
		},
		validate(seed) {
			for (const args of this.prepare({ seed, offset: 7, count: 3 })) {
				const lists = inputLists(args);
				const originals = lists.map((list) => list.slice());
				const snapshot = structuredClone(lists);
				const result = this.run(args);
				assert.deepEqual(lists, snapshot);
				for (const [index, list] of lists.entries()) {
					assertElements(list, originals[index]);
					if (list !== args[index]) assert.ok(args[index].next().done);
				}
				const expected = checkResult(result, originals);
				if (entry.throws) continue;
				for (const list of lists) assert.notStrictEqual(result, list);
				if (isChunk) {
					assert.equal(new Set(result).size, result.length);
					for (const block of result) assert.notStrictEqual(block, lists[0]);
				} else {
					assertElements(result, expected);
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
