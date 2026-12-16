import assert from "node:assert/strict";

const sizes = { small: 8, medium: 128, large: 4096 };
const traversalShapes = { ...sizes, interleaved: 8 };

function rows(operation, shapes, member = operation) {
	return Object.entries(shapes).map(([shape, size]) => ({
		id: `trie/${operation}/${shape}`,
		api: `Trie.${member}`,
		size,
	}));
}

export const cases = [
	...rows("constructor", {
		empty: 0,
		...sizes,
		duplicates: 8,
		unicode: 8,
		"one-shot": 128,
		"invalid-source": 0,
		"invalid-word": 0,
	}),
	...rows("add", { new: 128, duplicate: 128, "empty-word": 8, invalid: 8 }),
	...rows("delete", { hit: 128, miss: 128, overlap: 3, invalid: 8 }),
	...rows("has", {
		"small-hit": 8,
		"large-hit": 4096,
		"large-miss": 4096,
		"prefix-only": 128,
		unicode: 8,
		invalid: 8,
	}),
	...rows("withPrefix", {
		"small-output": 4096,
		"large-output": 4096,
		"empty-prefix": 4096,
		miss: 128,
		unicode: 8,
		lazy: 128,
		invalid: 8,
	}),
	...rows("clear", { empty: 0, small: 8, medium: 128 }),
	...rows("size", { empty: 0, large: 4096 }),
	...rows("values", traversalShapes),
	...rows("keys", traversalShapes),
	...rows("entries", traversalShapes),
	...rows("forEach", { ...traversalShapes, invalid: 8 }),
	...rows("iterator", traversalShapes, "Symbol.iterator"),
	...rows("toStringTag", { populated: 8 }, "Symbol.toStringTag"),
];

function mix(value) {
	const mixed = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
	return (mixed ^ (mixed >>> 13)) >>> 0;
}

function fixture(size, shape, seed, index) {
	const salt = mix(seed + (index % 8) * 0x9e3779b9);
	const stem = `k${salt.toString(36)}/`;
	if (shape === "overlap") {
		const word = `${stem}car`;
		return { words: [word, `${word}t`, `${stem}cat`], word, prefix: stem };
	}
	if (shape === "unicode") {
		const words = [
			"",
			"café",
			"cafe\u0301",
			"漢字",
			"漢字かな",
			`😀${stem}`,
			`\ud83dx${stem}`,
			`😁${stem}`,
		];
		if (salt % 2) words.push(words.splice(5, 1)[0]);
		return { words, word: words[5], prefix: "\ud83d" };
	}
	const words = Array.from({ length: size }, (_, i) => {
		const branch = i < size / 2 ? stem : `z${stem}`;
		return `${branch}${i.toString(36).padStart(3, "0")}/item`;
	});
	if (salt % 2) words.reverse();
	if (shape === "interleaved" || shape === "empty-prefix") {
		const insertionWords = words.slice();
		const [otherBranch] = insertionWords.splice(size / 2, 1);
		insertionWords.splice(1, 0, otherBranch);
		if (shape === "empty-prefix") {
			words.pop();
			words.unshift("");
			insertionWords[insertionWords.length - 1] = "";
		}
		return { words, insertionWords, prefix: "" };
	}
	const word = size === 0 ? undefined : words[(salt >>> 1) % size];
	return { words, word, prefix: stem };
}

function collect(word) {
	this.push(word);
}

function captureTypeError(run) {
	return (input) => {
		try {
			run(input);
		} catch (error) {
			if (error?.constructor !== TypeError) throw error;
			return { error };
		}
	};
}

const runs = {
	add: ({ trie, arg }) => trie.add(arg),
	delete: ({ trie, arg }) => trie.delete(arg),
	has: ({ trie, arg }) => trie.has(arg),
	withPrefix: ({ trie, arg }) => [...trie.withPrefix(arg)],
	clear: ({ trie }) => trie.clear(),
	size: ({ trie }) => trie.size,
	values: ({ trie }) => [...trie.values()],
	keys: ({ trie }) => [...trie.keys()],
	entries: ({ trie }) => [...trie.entries()],
	forEach: ({ trie, visit, seen }) => trie.forEach(visit, seen),
	iterator: ({ trie }) => [...trie[Symbol.iterator]()],
	toStringTag: ({ trie }) => trie[Symbol.toStringTag],
};

const traversals = new Set([
	"values",
	"keys",
	"entries",
	"forEach",
	"iterator",
]);

function assertContents(trie, words) {
	assert.equal(trie.size, words.length);
	assert.deepEqual([...trie], words);
}

export function makeCase(entry, { Trie }) {
	if (typeof Trie !== "function")
		throw new TypeError("Trie must be a constructor");
	const [, operation, shape] = entry.id.split("/");
	const { size } = entry;
	const constructs = operation === "constructor";
	const mutates =
		operation === "add" || operation === "delete" || operation === "clear";
	const throws =
		shape.startsWith("invalid") &&
		operation !== "has" &&
		operation !== "delete";
	const lazy = shape === "lazy";
	const prefixCreation = operation === "withPrefix" && (lazy || throws);
	const retainsWords =
		constructs ||
		mutates ||
		traversals.has(operation) ||
		shape === "large-output" ||
		shape === "empty-prefix";
	let run = constructs ? ({ arg }) => new Trie(arg) : runs[operation];
	if (prefixCreation) run = ({ trie, arg }) => trie.withPrefix(arg);
	if (throws) run = captureTypeError(run);

	const shared = new Map();
	let fixtureSeed;
	return {
		maxBatchSize: retainsWords
			? Math.min(4096, Math.floor(32768 / Math.max(1, size)))
			: 4096,
		prepare({ seed, offset, count }) {
			if (seed !== fixtureSeed) {
				fixtureSeed = seed;
				shared.clear();
			}
			return Array.from({ length: count }, (_, i) => {
				const key = (offset + i) % 8;
				if (!shared.has(key)) {
					const data = fixture(size, shape, seed, key);
					if (!constructs && !mutates)
						data.trie = new Trie((data.insertionWords ?? data.words).slice());
					shared.set(key, data);
				}
				const {
					words,
					word,
					prefix,
					trie = constructs ? undefined : new Trie(words.slice()),
				} = shared.get(key);
				let arg;
				switch (operation) {
					case "constructor":
						arg = words;
						if (shape === "empty") arg = key % 2 ? null : undefined;
						if (shape === "duplicates")
							arg = [...words, words[key % size], words[0]];
						if (shape === "one-shot") arg = words.values();
						if (shape === "invalid-source") arg = { 0: "cat", length: 1 };
						if (shape === "invalid-word") arg = ["cat", false];
						break;
					case "add":
						arg = shape === "new" ? `${word}/child` : word;
						if (shape === "empty-word") arg = "";
						break;
					case "delete":
					case "has":
						arg = shape.endsWith("miss") ? `${word}/missing` : word;
						if (shape === "prefix-only") arg = prefix;
						break;
					case "withPrefix":
						arg = prefix;
						if (shape === "small-output") arg = word.slice(0, -2);
						if (shape === "miss") arg = `${prefix}missing`;
						break;
				}
				if (shape === "invalid") arg = key % 2 ? null : 42;
				if (operation === "forEach") {
					return { trie, words, visit: throws ? arg : collect, seen: [] };
				}
				return { trie, words, word, prefix, arg };
			});
		},
		run,
		after: lazy
			? (_inputs, outputs) => {
					let count = 0;
					for (const iterable of outputs) {
						for (const _ of iterable) count++;
					}
					return count;
				}
			: undefined,
		validate(seed) {
			const batch = { seed, offset: 3, count: 3 };
			const inputs = this.prepare(batch);
			let lazyOutputCount = 0;
			for (const input of inputs) {
				const { trie, words, word, prefix, arg, seen } = input;
				let source;
				if (constructs && Array.isArray(arg)) source = arg.slice();
				if (shape === "invalid-source") source = { ...arg };
				if (throws) {
					if (constructs) assertContents(new Trie(), []);
					else assert.equal(typeof trie[operation], "function");
					assert.equal(this.run(input)?.error?.constructor, TypeError);
					if (source) assert.deepEqual(arg, source);
					if (trie) assertContents(trie, words);
					continue;
				}

				let pending;
				let started;
				if (
					operation === "add" ||
					shape === "overlap" ||
					operation === "clear"
				) {
					pending = trie.withPrefix(operation === "clear" ? "" : prefix);
				}
				if (
					shape === "overlap" ||
					(operation === "clear" && words.length > 0)
				) {
					started = trie.values();
					assert.deepEqual(started.next(), { value: words[0], done: false });
				}
				if (operation === "add" && shape === "new") {
					started = trie.withPrefix(word);
					assert.deepEqual(started.next(), { value: word, done: false });
				}
				if (operation === "forEach") {
					input.visit = function (value, key, owner) {
						assert.equal(key, value);
						assert.equal(owner, trie);
						assert.equal(this, seen);
						collect.call(this, value);
					};
				}

				const result = this.run(input);
				switch (operation) {
					case "constructor":
						if (source) assert.deepEqual(arg, source);
						assertContents(result, source ? [...new Set(source)] : words);
						break;
					case "add": {
						const expected = words.slice();
						if (shape === "empty-word") expected.unshift(arg);
						if (shape === "new")
							expected.splice(words.indexOf(word) + 1, 0, arg);
						assert.equal(result, trie);
						assert.equal(trie.has(arg), true);
						assertContents(trie, expected);
						assert.deepEqual(
							[...pending],
							expected.filter((value) => value.startsWith(prefix)),
						);
						if (started) assert.deepEqual([...started], [arg]);
						break;
					}
					case "delete": {
						const expected = words.filter((value) => value !== arg);
						assert.equal(result, shape === "hit" || shape === "overlap");
						assert.equal(trie.has(arg), false);
						assertContents(trie, expected);
						if (pending) assert.deepEqual([...pending], expected);
						if (started) assert.deepEqual([...started], expected);
						break;
					}
					case "has":
						assert.equal(result, words.includes(arg));
						break;
					case "withPrefix": {
						const expected = words.filter((value) => value.startsWith(arg));
						if (lazy) {
							assertContents(trie, words);
							assert.deepEqual([...this.run(input)], expected);
							lazyOutputCount += expected.length;
							const added = `${arg}new`;
							trie.add(added);
							try {
								assert.deepEqual([...result], [...expected, added]);
							} finally {
								trie.delete(added);
							}
						} else {
							assert.deepEqual(result, expected);
						}
						break;
					}
					case "clear":
						assert.equal(result, undefined);
						assertContents(trie, []);
						trie.add("replacement");
						assert.deepEqual([...pending], []);
						if (started) assert.deepEqual([...started], []);
						assertContents(trie, ["replacement"]);
						break;
					case "size":
						assert.equal(result, words.length);
						break;
					case "entries":
						assert.deepEqual(
							result,
							words.map((value) => [value, value]),
						);
						break;
					case "forEach":
						assert.equal(result, undefined);
						assert.deepEqual(seen, words);
						break;
					case "toStringTag":
						assert.equal(result, "Trie");
						assert.equal(Object.prototype.toString.call(trie), "[object Trie]");
						break;
					default:
						assert.deepEqual(result, words);
				}
				if (!constructs && !mutates) assertContents(trie, words);
			}
			if (lazy) {
				const outputs = inputs.map((input) => this.run(input));
				assert.equal(this.after(inputs, outputs, batch), lazyOutputCount);
				for (const { trie, words } of inputs) assertContents(trie, words);
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find(({ id }) => id === caseId);
	if (!entry) throw new RangeError(`Unknown Trie case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
