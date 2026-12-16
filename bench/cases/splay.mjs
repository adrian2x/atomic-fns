import assert from "node:assert/strict";

const member = {
	iterator: "Symbol.iterator",
	toStringTag: "Symbol.toStringTag",
};

function rows(operation, shapes) {
	return Object.entries(shapes).map(([shape, fixture]) => ({
		id: `splay/${operation}/${shape}`,
		api: `SplayTree.${Object.hasOwn(member, operation) ? member[operation] : operation}`,
		operation,
		...fixture,
	}));
}

const empty = { size: 0 };
const small = { size: 8 };
const shuffled = { size: 128, order: "shuffled", access: "shuffled" };
const large = { ...shuffled, size: 4096 };
const custom = { ...shuffled, keyType: "descending-record" };
const gap = { ...shuffled, probe: "gap" };
const accessShapes = {
	"empty-miss": { ...empty, probe: "gap" },
	"sequential-hit-8": small,
	"sequential-hit-128": { size: 128 },
	"hot-hit-128": { ...shuffled, access: "hot" },
	"shuffled-hit-4096": large,
	"shuffled-gap-128": gap,
	"custom-hit-128": custom,
	"undefined-hit-128": { ...shuffled, data: "undefined-values" },
};
const neighborShapes = {
	"empty-miss": empty,
	"exact-8": small,
	"gap-128": gap,
	"custom-128": custom,
};
const scanShapes = {
	empty,
	"shuffled-128": shuffled,
	"custom-128": { ...custom, data: "record-values" },
};

export const cases = [
	...rows("constructor", {
		empty,
		"null-options": { ...empty, source: "null", compare: null },
		singleton: { size: 1 },
		"sequential-8": small,
		"one-shot-128": { ...shuffled, source: "iterator", compare: null },
		"shuffled-128": shuffled,
		"shuffled-4096": large,
		"sequential-100000": { size: 100_000 },
		"custom-equal-128": { ...custom, data: "duplicate" },
		"signed-zero": { size: 1, data: "signed-zero" },
		"invalid-key": { size: 1, error: "nan" },
	}),
	...rows("size", { empty, "populated-8": small }),
	...rows("toStringTag", { "populated-8": small }),
	...rows("get", {
		...accessShapes,
		"invalid-key": { ...small, error: "nan" },
	}),
	...rows("has", accessShapes),
	...rows("set", {
		"insert-empty": { ...empty, probe: "gap" },
		"replace-8": small,
		"insert-128": gap,
		"mixed-128": { ...shuffled, probe: "mixed" },
		"custom-equal-128": custom,
		"throwing-comparator": { size: 7, error: "comparator" },
	}),
	...rows("delete", {
		"empty-miss": { ...empty, probe: "gap" },
		"hit-8": small,
		"gap-128": gap,
		"mixed-128": { ...shuffled, probe: "mixed" },
		"custom-hit-128": custom,
	}),
	...rows("clear", { empty, "shuffled-4096": large }),
	...rows("firstKey", {
		empty,
		"shuffled-128": shuffled,
		"custom-128": custom,
	}),
	...rows("lastKey", { empty, "shuffled-128": shuffled, "custom-128": custom }),
	...rows("lower", {
		...neighborShapes,
		"below-first-128": { ...shuffled, probe: "before" },
	}),
	...rows("higher", {
		...neighborShapes,
		"above-last-128": { ...shuffled, probe: "after" },
	}),
	...rows("splay", {
		"sequential-hit-8": small,
		"hot-hit-128": { ...shuffled, access: "hot" },
		"shuffled-gap-128": gap,
		"custom-hit-128": custom,
	}),
	...rows("keys", scanShapes),
	...rows("values", scanShapes),
	...rows("entries", {
		...scanShapes,
		"lazy-128": { ...shuffled, traversal: "lazy" },
		"first-pull-128": { ...shuffled, traversal: "first" },
		"mutating-128": { ...shuffled, traversal: "mutating" },
	}),
	...rows("forEach", scanShapes),
	...rows("iterator", {
		...scanShapes,
		"shuffled-4096": large,
		"sequential-100000": { size: 100_000 },
	}),
];

function mix(value) {
	value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
	value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
	return (value ^ (value >>> 16)) >>> 0;
}

function shuffle(entries, seed) {
	for (let i = entries.length - 1; i > 0; i--) {
		seed = mix(seed + 0x9e3779b9);
		const j = seed % (i + 1);
		[entries[i], entries[j]] = [entries[j], entries[i]];
	}
}

const descendingRank = (a, b) => b.rank - a.rank;
const failedComparison = new Error("SplayTree fixture comparator rejected key");

function rejectZeroAgainstOne(a, b) {
	if ((a === 0 && b === 1) || (a === 1 && b === 0)) throw failedComparison;
	return a - b;
}

function fixture(entry, seed, index) {
	const draw = mix(seed ^ index);
	const value = -1 - (draw & 0x7fff);
	if (entry.error === "comparator") {
		const ordered = Array.from({ length: 7 }, (_, slot) => [
			slot + 1,
			draw + slot,
		]);
		return {
			entries: ordered.map((pair) => pair.slice()),
			ordered,
			key: 0,
			value,
			compare: rejectZeroAgainstOne,
		};
	}

	const base = (mix(seed) & 0x7fff) + 1;
	const records = entry.keyType === "descending-record";
	const compare = records ? descendingRank : entry.compare;
	const keyAt = records
		? (slot) => ({ rank: base - 2 * slot })
		: (slot) => base + 2 * slot;
	const ordered = Array.from({ length: entry.size }, (_, slot) => {
		const value = draw + slot;
		const data =
			entry.data === "record-values"
				? { value }
				: entry.data === "undefined-values"
					? undefined
					: value;
		return [keyAt(slot), data];
	});
	let slot = index % Math.max(1, entry.size);
	if (entry.access === "shuffled") slot = draw % entry.size;
	if (entry.access === "hot") slot = draw % 4;

	const gap =
		entry.probe === "gap" || (entry.probe === "mixed" && index % 2 !== 0);
	const hit =
		entry.size > 0 &&
		!gap &&
		entry.probe !== "before" &&
		entry.probe !== "after";
	let position = slot;
	if (gap && entry.size > 0) position += 0.5;
	if (entry.probe === "before") position = -0.5;
	if (entry.probe === "after") position = entry.size - 0.5;
	const key = keyAt(position);
	const entries = ordered.map(([key, value]) => [key, value]);
	if (entry.order === "shuffled") shuffle(entries, draw);
	if (entry.data === "duplicate") {
		entries.push([keyAt(0), value]);
		ordered[0] = [ordered[0][0], value];
	}
	if (entry.data === "signed-zero") {
		return { entries: [[-0, draw]], ordered: [[-0, draw]], compare };
	}
	if (entry.error === "nan") {
		if (entry.operation === "constructor") {
			return { entries: [[NaN, value]], compare };
		}
		return { entries, ordered, key: NaN, compare };
	}
	return { entries, ordered, key, value, compare, position, hit };
}

function visit(value, key, tree) {
	this.push([key, value, tree]);
}

const runOperation = {
	size: ({ tree }) => tree.size,
	toStringTag: ({ tree }) => tree[Symbol.toStringTag],
	get: ({ tree, key }) => tree.get(key),
	has: ({ tree, key }) => tree.has(key),
	set: ({ tree, key, value }) => tree.set(key, value),
	delete: ({ tree, key }) => tree.delete(key),
	clear: ({ tree }) => tree.clear(),
	firstKey: ({ tree }) => tree.firstKey(),
	lastKey: ({ tree }) => tree.lastKey(),
	lower: ({ tree, key }) => tree.lower(key),
	higher: ({ tree, key }) => tree.higher(key),
	splay: ({ tree, key }) => tree.splay(key),
	keys: ({ tree }) => [...tree.keys()],
	values: ({ tree }) => [...tree.values()],
	entries: ({ tree }) => [...tree.entries()],
	forEach: ({ tree, visits }) => tree.forEach(visit, visits),
	iterator: ({ tree }) => [...tree[Symbol.iterator]()],
};

function mutateDuringTraversal({ tree, ordered, value }) {
	const cursor = tree.entries();
	const first = cursor.next().value;
	const [[before], [removed], [updated]] = ordered;
	tree.delete(before);
	tree.delete(removed);
	tree.set(before + 1, value);
	tree.set(updated, value);
	return [first, ...cursor];
}

function checkPair(actual, expected) {
	assert.equal(actual[0], expected[0]);
	assert.equal(actual[1], expected[1]);
}

function checkPairs(actual, expected) {
	assert.deepEqual(actual, expected);
	for (let i = 0; i < actual.length; i++) checkPair(actual[i], expected[i]);
}

function checkEntries(tree, expected) {
	assert.equal(tree.size, expected.length);
	checkPairs([...tree], expected);
}

function checkResult(operation, input, result) {
	const { tree, key, value, ordered, position, hit, visits } = input;
	const expected = ordered.slice();
	let outcome;
	switch (operation) {
		case "constructor":
			checkEntries(result, expected);
			return;
		case "size":
			outcome = ordered.length;
			break;
		case "toStringTag":
			outcome = "SplayTree";
			break;
		case "get":
			outcome = hit ? ordered[position][1] : undefined;
			break;
		case "has":
			outcome = hit;
			break;
		case "set":
			if (hit) expected[position] = [ordered[position][0], value];
			else expected.splice(Math.ceil(position), 0, [key, value]);
			outcome = tree;
			break;
		case "delete":
			if (hit) expected.splice(position, 1);
			outcome = hit;
			break;
		case "clear":
			expected.length = 0;
			break;
		case "firstKey":
			outcome = ordered[0]?.[0];
			break;
		case "lastKey":
			outcome = ordered.at(-1)?.[0];
			break;
		case "lower":
			outcome = ordered[Math.ceil(position) - 1];
			break;
		case "higher":
			outcome = ordered[Math.floor(position) + 1];
			break;
		case "keys":
		case "values":
			assert.ok(Array.isArray(result));
			assert.equal(result.length, ordered.length);
			for (let i = 0; i < ordered.length; i++) {
				assert.equal(result[i], ordered[i][operation === "keys" ? 0 : 1]);
			}
			checkEntries(tree, expected);
			return;
		case "entries":
		case "iterator":
			checkPairs(result, ordered);
			checkEntries(tree, expected);
			return;
		case "forEach":
			assert.equal(visits.length, ordered.length);
			for (let i = 0; i < visits.length; i++) {
				assert.equal(visits[i][0], ordered[i][0]);
				assert.equal(visits[i][1], ordered[i][1]);
				assert.equal(visits[i][2], tree);
			}
			break;
	}
	if (Array.isArray(outcome)) {
		assert.deepEqual(result, outcome);
		checkPair(result, outcome);
	} else {
		assert.equal(result, outcome);
	}
	checkEntries(tree, expected);
}

function checkTraversal(traversal, { tree, ordered, value }, result) {
	const [[first], , [updated]] = ordered;
	if (traversal === "lazy") {
		const inserted = [first - 1, value];
		tree.set(...inserted);
		assert.deepEqual(result.next(), { value: inserted, done: false });
		tree.set(updated, value);
		const remaining = ordered.with(2, [updated, value]);
		checkPairs([...result], remaining);
		checkEntries(tree, [inserted, ...remaining]);
	} else if (traversal === "first") {
		assert.deepEqual(result, { value: ordered[0], done: false });
		checkEntries(tree, ordered);
	} else {
		const expected = [
			[first + 1, value],
			[updated, value],
			...ordered.slice(3),
		];
		checkPairs(result, [ordered[0], ...expected]);
		checkEntries(tree, expected);
	}
}

export function makeCase(entry, { SplayTree }) {
	const { operation, traversal } = entry;
	const run =
		operation === "constructor"
			? ({ source, compare }) => new SplayTree(source, compare)
			: traversal === "lazy"
				? ({ tree }) => tree.entries()
				: traversal === "first"
					? ({ tree }) => tree.entries().next()
					: traversal === "mutating"
						? mutateDuringTraversal
						: runOperation[operation];
	if (typeof run !== "function") {
		throw new RangeError(`Unknown SplayTree operation: ${operation}`);
	}
	const matchesError =
		entry.error === "nan"
			? (error) => Error.isError(error) && error instanceof RangeError
			: (error) => error === failedComparison;
	return {
		maxBatchSize: Math.min(
			4096,
			Math.max(1, Math.floor(131_072 / Math.max(1, entry.size))),
		),
		prepare({ seed, offset, count, observeCompare }) {
			return Array.from({ length: count }, (_, i) => {
				const input = fixture(entry, seed, offset + i);
				if (operation === "constructor") {
					input.source =
						entry.source === "null"
							? null
							: entry.source === "iterator"
								? input.entries.values()
								: input.entries;
				} else {
					input.tree = new SplayTree(
						input.entries,
						observeCompare ?? input.compare,
					);
					if (entry.access === "hot") input.tree.splay(input.key);
					if (operation === "forEach") input.visits = [];
				}
				return input;
			});
		},
		run: entry.error
			? (input) => {
					try {
						run(input);
					} catch (error) {
						if (matchesError(error)) return error;
						throw error;
					}
					throw new Error(`Expected SplayTree error for ${entry.id}`);
				}
			: run,
		validate(seed) {
			const count = Math.min(4, this.maxBatchSize);
			const offset = seed % 64;
			for (const input of this.prepare({ seed, offset, count })) {
				const sourcePairs =
					operation === "constructor" ? input.entries.slice() : undefined;
				const sourceSnapshot = sourcePairs && structuredClone(sourcePairs);
				const sourceItems = sourcePairs?.map((pair) => pair.slice());
				const cursor =
					operation === "splay" || entry.error === "comparator"
						? input.tree.entries()
						: undefined;
				if (cursor) checkPairs([cursor.next().value], [input.ordered[0]]);
				const records =
					entry.keyType === "descending-record" &&
					structuredClone(input.ordered);
				const result = this.run(input);
				if (records) assert.deepEqual(input.ordered, records);
				if (cursor) checkPairs([...cursor], input.ordered.slice(1));
				if (sourcePairs) {
					assert.deepEqual(input.entries, sourceSnapshot);
					for (let i = 0; i < sourcePairs.length; i++) {
						assert.equal(input.entries[i], sourcePairs[i]);
						checkPair(input.entries[i], sourceItems[i]);
					}
					if (entry.source === "iterator") assert.ok(input.source.next().done);
				}
				if (entry.error) {
					assert.ok(matchesError(result));
					if (input.tree) checkEntries(input.tree, input.ordered);
				} else if (traversal) {
					checkTraversal(traversal, input, result);
				} else {
					checkResult(operation, input, result);
				}
			}
			if (operation === "splay" && entry.probe !== "gap") {
				let firstComparison;
				const observeCompare = (a, b) => {
					firstComparison ??= [a, b];
					return typeof a === "number" ? a - b : descendingRank(a, b);
				};
				const [input] = this.prepare({
					seed,
					offset,
					count: 1,
					observeCompare,
				});
				const { tree, key, ordered, position } = input;
				const [otherKey, otherValue] = ordered[(position + 1) % ordered.length];
				const [target, value] = ordered[position];
				tree.set(otherKey, otherValue);
				this.run(input);
				firstComparison = undefined;
				assert.equal(tree.get(key), value);
				assert.deepEqual(firstComparison, [key, target]);
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find(({ id }) => id === caseId);
	if (!entry) throw new RangeError(`Unknown SplayTree case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
