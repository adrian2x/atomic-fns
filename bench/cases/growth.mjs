import assert from "node:assert/strict";

const million = 1_000_000;
const historicalSize = 4096;
const lookupCount = 512;
const shuffleSeed = 0x12345678;

export const cases = [
	...["ascending", "shuffled"].flatMap((order) => [
		{
			id: `growth/map-set/${order}-1000000`,
			api: "SortedMap.set",
			size: million,
			order,
			...(order === "shuffled" ? { shuffleSeed } : {}),
			operationsPerCall: 1,
		},
		{
			id: `growth/set-add/${order}-1000000`,
			api: "SortedSet.add",
			size: million,
			order,
			...(order === "shuffled" ? { shuffleSeed } : {}),
			operationsPerCall: 1,
		},
	]),
	...[
		["set", "SortedSet", "add", "has"],
		["splay", "SplayTree", "set", "get"],
	].flatMap(([collection, className, insert, hit]) => [
		{
			id: `growth/${collection}-${insert}/historical-4096`,
			api: `${className}.${insert}`,
			size: historicalSize,
			order: "historical",
			operationsPerCall: 1,
		},
		{
			id: `growth/${collection}-iterate/historical-4096`,
			api: `${className}.Symbol.iterator`,
			size: historicalSize,
			order: "historical",
			operationsPerCall: 1,
		},
		...[
			["hit", hit],
			["miss", "has"],
		].map(([lookup, member]) => ({
			id: `growth/${collection}-${lookup}/historical-512`,
			api: `${className}.${member}`,
			size: historicalSize,
			order: "historical",
			lookup,
			lookupCount,
			...(collection === "splay"
				? { warmup: "one-identical-probe-batch" }
				: {}),
			operationsPerCall: 1,
		})),
	]),
];

function insertionKeys(entry) {
	if (entry.order === "historical") {
		return Array.from({ length: entry.size }, (_, i) => (i * 7919) % 100003);
	}

	const keys = Uint32Array.from({ length: entry.size }, (_, i) => i);
	if (entry.order === "shuffled") {
		let state = entry.shuffleSeed;
		for (let i = keys.length - 1; i > 0; i--) {
			state ^= state << 13;
			state ^= state >>> 17;
			state ^= state << 5;
			const j = Math.floor(((state >>> 0) / 2 ** 32) * (i + 1));
			[keys[i], keys[j]] = [keys[j], keys[i]];
		}
	}
	return keys;
}

function loader({ SortedMap, SortedSet, SplayTree }, className) {
	switch (className) {
		case "SortedMap":
			return (keys) => {
				const map = new SortedMap();
				for (const key of keys) map.set(key, key);
				return map;
			};
		case "SortedSet":
			return (keys) => {
				const set = new SortedSet();
				for (const key of keys) set.add(key);
				return set;
			};
		case "SplayTree":
			return (keys) => {
				const tree = new SplayTree();
				for (const key of keys) tree.set(key, key);
				return tree;
			};
		default:
			throw new RangeError(`Unknown growth collection: ${className}`);
	}
}

function setHits({ receiver, lookups }) {
	let sum = 0;
	for (const key of lookups) sum += +receiver.has(key);
	return sum;
}

function treeHits({ receiver, lookups }) {
	let sum = 0;
	for (const key of lookups) sum += receiver.get(key);
	return sum;
}

function misses({ receiver, lookups }) {
	let sum = 0;
	for (const key of lookups) sum += +receiver.has(-1 - key);
	return sum;
}

function setSum({ receiver }) {
	let sum = 0;
	for (const value of receiver) sum += value;
	return sum;
}

function treeSum({ receiver }) {
	let sum = 0;
	for (const entry of receiver) sum += entry[1];
	return sum;
}

function validateLookup(run, input, keys, lookup, isSet) {
	const { receiver } = input;
	const miss = lookup === "miss";
	const method = miss || isSet ? "has" : "get";
	let index = 0;
	const sum = run({
		...input,
		receiver: {
			[method](key) {
				assert.ok(index < keys.length);
				const expectedKey = keys[index++];
				assert.equal(key, miss ? -1 - expectedKey : expectedKey);
				const result = receiver[method](key);
				assert.equal(result, miss ? false : isSet ? true : expectedKey);
				return result;
			},
		},
	});
	assert.equal(index, keys.length);
	return sum;
}

function validateIteration(run, input, ordered) {
	let index = 0;
	const sum = run({
		...input,
		receiver: {
			*[Symbol.iterator]() {
				for (const value of input.receiver) {
					assert.ok(index < ordered.length);
					assert.deepEqual(value, ordered[index++]);
					yield value;
				}
			},
		},
	});
	assert.equal(index, ordered.length);
	return sum;
}

function assertContents(receiver, size, sortedKeys) {
	assert.equal(receiver.size, size);
	let i = 0;
	for (const [key, value] of receiver.entries()) {
		const expected = sortedKeys === undefined ? i : sortedKeys[i];
		assert.equal(key, expected);
		assert.equal(value, expected);
		i++;
	}
	assert.equal(i, size);
}

function assertMembership(receiver, key, isSet) {
	assert.equal(receiver.has(key), true);
	assert.equal(receiver.has(-1 - key), false);
	if (!isSet) assert.equal(receiver.get(key), key);
}

function checkIndependence(receiver, other, isSet) {
	assert.notEqual(receiver, other);
	if (isSet) other.add(-1);
	else other.set(-1, -1);
	assert.equal(other.has(-1), true);
	assert.equal(receiver.has(-1), false);
}

export function makeCase(entry, apiObject) {
	const [className, ...members] = entry.api.split(".");
	const member = members.join(".");
	const Collection = apiObject[className];
	if (typeof Collection !== "function") {
		throw new TypeError(`${className} must be a constructor`);
	}
	const build = loader(apiObject, className);
	const keys = insertionKeys(entry);
	const { size, lookup } = entry;
	const isSet = className === "SortedSet";

	// These workloads pin the historical inputs, independent of seed and offset.
	if (member === "set" || member === "add") {
		return {
			maxBatchSize: size === million ? 1 : 16,
			prepare: ({ count }) => new Array(count).fill(keys),
			run: build,
			validate(seed) {
				const [input] = this.prepare({ seed, offset: 0, count: 1 });
				const before = input.slice();
				const other = new Collection();
				const receiver = this.run(input);
				assert.deepEqual(input, before);
				assert.equal(other.size, 0);
				const sortedKeys =
					size === million ? undefined : before.toSorted((a, b) => a - b);
				assertContents(receiver, size, sortedKeys);
				assertMembership(receiver, before[seed % size], isSet);
				checkIndependence(receiver, other, isSet);
			},
		};
	}

	const lookups = lookup
		? Array.from(
				{ length: entry.lookupCount },
				(_, i) => keys[(i * 251) % historicalSize],
			)
		: undefined;
	let run;
	if (lookup === "hit") run = isSet ? setHits : treeHits;
	else if (lookup === "miss") run = misses;
	else if (member === "Symbol.iterator") run = isSet ? setSum : treeSum;
	else throw new RangeError(`Unknown growth operation: ${entry.api}`);

	return {
		maxBatchSize: 16,
		prepare: ({ count }, warm = run) =>
			Array.from({ length: count }, () => {
				const input = { receiver: build(keys), lookups };
				// Reproduce one prior batch on each tree, independent of window boundaries.
				if (entry.warmup === "one-identical-probe-batch") warm(input);
				return input;
			}),
		run,
		validate(seed) {
			const before = lookups?.slice();
			const sortedKeys = keys.toSorted((a, b) => a - b);
			const ordered = isSet ? sortedKeys : sortedKeys.map((key) => [key, key]);
			const expected =
				lookup === "miss"
					? 0
					: lookup === "hit" && isSet
						? entry.lookupCount
						: (before ?? keys).reduce((sum, key) => sum + key, 0);
			const run = (input) => this.run(input);
			const check = (input) => {
				const sum = lookup
					? validateLookup(run, input, before, lookup, isSet)
					: validateIteration(run, input, ordered);
				assert.equal(sum, expected);
			};
			const [input, other] = this.prepare({ seed, offset: 0, count: 2 }, check);
			check(input);
			assert.deepEqual(input.lookups, before);
			assertContents(input.receiver, size, sortedKeys);
			assertContents(other.receiver, size, sortedKeys);
			assertMembership(input.receiver, keys[seed % size], isSet);
			checkIndependence(input.receiver, other.receiver, isSet);
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find((row) => row.id === caseId);
	if (!entry) throw new RangeError(`Unknown growth case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
