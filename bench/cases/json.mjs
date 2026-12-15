import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";

const api = "stableStringify";

function row(shape, options = {}) {
	const suffix = options.size !== undefined ? `-${options.size}` : "";
	return { id: `json/${api}/${shape}${suffix}`, api, shape, ...options };
}

export const cases = [
	...[0, 1].flatMap((size) => [
		row("ordered-record", { size }),
		row("dense-array", { size }),
	]),
	...[8, 128, 4096].flatMap((size) => [
		row("ordered-record", { size }),
		row("reversed-record", { size }),
		row("dense-array", { size }),
		row("sparse-array", { size }),
	]),
	row("sorted-nested", { size: 128 }),
	row("unsorted-nested", { size: 128 }),
	row("lexical-number-keys", { size: 128 }),
	row("phase1-nested-records", { size: 512 }),
	row("phase1-hot-records", { size: 128 }),
	row("phase1-null-prototype", { size: 128 }),
	row("phase1-class-instances", { size: 128 }),
	row("phase1-natives", { size: 128 }),
	row("phase1-boxed", { size: 128 }),
	row("phase1-grouped", { size: 128 }),
	row("shared-dag", { depth: 8 }),
	row("repeated-tiny-rows", { size: 128 }),
	row("repeated-tiny-rows", { size: 4096 }),
	row("deep-array", { depth: 1000 }),
	row("deep-record", { depth: 1000 }),
	row("depth-error", { depth: 1001, error: "RangeError" }),
	row("cycle", { error: "TypeError" }),
	row("bigint-error", { error: "TypeError" }),
	row("record-hooks"),
	row("root-hook"),
	row("ignored-fields"),
	row("native-objects"),
	row("boxed-primitives"),
	row("raw-json"),
	...[
		"undefined",
		"symbol",
		"function",
		"null",
		"boolean",
		"number",
		"negative-zero",
		"non-finite",
		"string",
	].map((kind) => row(`primitive-${kind}`, { kind })),
];

const casesById = new Map(cases.map((entry) => [entry.id, { ...entry }]));

function mix(value) {
	value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
	value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
	return (value ^ (value >>> 16)) >>> 0;
}

function record(size, word, reverse) {
	const input = {};
	for (let i = 0; i < size; i++) {
		const key = reverse ? size - i - 1 : i;
		input[`k${String(key).padStart(4, "0")}`] = word + key;
	}
	return input;
}

function nested(size, word, reverse) {
	return Array.from({ length: size }, (_, i) =>
		reverse
			? { z: word + i, a: { text: `row${i}`, id: i } }
			: { a: { id: i, text: `row${i}` }, z: word + i },
	);
}

function phase1(size) {
	return Array.from({ length: size }, (_, i) => ({
		id: i,
		name: `item${i}`,
		details: { active: i % 3 === 0, amount: i * 7, tags: ["a", "b"] },
	}));
}

class Point {
	constructor(i) {
		this.x = i;
		this.y = -i;
	}
}

function phase1Grouped(size) {
	const groups = Object.create(null);
	for (let i = 0; i < size; i++) (groups[i % 16] ??= []).push(i);
	return [groups];
}

function sequence(size, word, sparse) {
	if (sparse) {
		const input = new Array(size);
		for (let i = word % 8; i < size; i += 8) input[i] = word + i;
		return input;
	}
	const input = [];
	for (let i = 0; i < size; i++) input.push(word + i);
	return input;
}

class Hook {
	#calls;

	constructor(value, calls) {
		this.value = value;
		this.#calls = calls;
	}

	toJSON(key) {
		this.#calls?.push(key);
		return { value: this.value, key };
	}
}

function ignoredFields(word) {
	const record = Object.assign(Object.create({ inherited: 1 }), {
		z: word,
		missing: undefined,
		fn: () => word,
		sym: Symbol("value"),
		[Symbol("key")]: 1n,
	});
	Object.defineProperty(record, "nonEnumerable", { value: 1n });
	const array = new Array(5);
	array[1] = undefined;
	array[2] = record.fn;
	array[3] = record.sym;
	array[4] = word;
	array.extra = 1n;
	return { record, array };
}

function nativeObjects(word) {
	const n = word % 256;
	return [
		new Date(n * 1000),
		new Map([[n, n]]),
		new Set([n]),
		new Uint8Array([n, 255 - n]),
		new ArrayBuffer(4),
		new RegExp(String(n)),
		Promise.resolve(n),
	];
}

function primitive(kind, word) {
	switch (kind) {
		case "undefined":
			return undefined;
		case "symbol":
			return Symbol(String(word));
		case "function":
			return () => word;
		case "null":
			return null;
		case "boolean":
			return word % 2 === 0;
		case "number":
			return (word - 2 ** 31) / 8;
		case "negative-zero":
			return -0;
		case "non-finite":
			return [NaN, Infinity, -Infinity][word % 3];
		case "string":
			return word % 4 === 0 ? "" : `row ${word} "é😀"\n\\`;
		default:
			throw new RangeError(`Unknown primitive kind: ${kind}`);
	}
}

function fixture({ shape, size, depth, kind }, word, calls) {
	if (kind !== undefined) return primitive(kind, word);
	switch (shape) {
		case "ordered-record":
		case "reversed-record":
			return record(size, word, shape === "reversed-record");
		case "sorted-nested":
		case "unsorted-nested":
			return nested(size, word, shape === "unsorted-nested");
		case "lexical-number-keys":
			return Array.from({ length: size }, (_, i) => ({
				2: word,
				10: { 2: i, 10: word + i },
			}));
		case "phase1-nested-records":
			return phase1(size);
		case "phase1-hot-records":
			return Array.from({ length: size }, (_, i) => ({
				b: i,
				a: String(i),
				c: [1, null, 3],
				d: { x: i },
			}));
		case "phase1-null-prototype":
			return Array.from({ length: size }, (_, i) =>
				Object.assign(Object.create(null), { b: i, a: String(i), d: { x: i } }),
			);
		case "phase1-class-instances":
			return Array.from({ length: size }, (_, i) => ({
				p: new Point(i),
				q: new Point(i + 1),
			}));
		case "phase1-natives":
			return Array.from({ length: size }, (_, i) => ({
				t: new Date(i * 1000),
				m: new Map([[i, i]]),
				s: new Set([i]),
			}));
		case "phase1-boxed":
			return Array.from({ length: size }, (_, i) => ({
				n: Object(i),
				s: Object(String(i)),
				b: Object(i % 2 === 0),
			}));
		case "phase1-grouped":
			return phase1Grouped(size);
		case "dense-array":
		case "sparse-array":
			return sequence(size, word, shape === "sparse-array");
		case "shared-dag": {
			let branch = { z: word, a: 0 };
			for (let i = 0; i < depth; i++) branch = [branch, branch];
			return branch;
		}
		case "repeated-tiny-rows":
			return new Array(size).fill({ z: word, a: 0 });
		case "deep-array":
		case "deep-record":
		case "depth-error": {
			let tree = word;
			for (let i = 0; i < depth; i++)
				tree = shape === "deep-record" ? { a: tree } : [tree];
			return tree;
		}
		case "cycle": {
			const root = { z: word, a: [] };
			root.a.push(root);
			return root;
		}
		case "bigint-error":
			return { n: BigInt(word) };
		case "record-hooks":
			return { z: [new Hook(word, calls)], a: new Hook(word, calls) };
		case "root-hook":
			return Object.assign(() => word, {
				value: word,
				toJSON(key) {
					calls?.push(key);
					return { value: this.value, key };
				},
			});
		case "ignored-fields":
			return ignoredFields(word);
		case "native-objects":
			return nativeObjects(word);
		case "boxed-primitives":
			return [Object(word), Object("é"), Object(false), Object(Symbol())];
		case "raw-json":
			return { n: JSON.rawJSON(`${word + 1}e+002`) };
		default:
			throw new RangeError(`Unknown JSON shape: ${shape}`);
	}
}

function primitiveText(kind, word) {
	switch (kind) {
		case "undefined":
		case "symbol":
		case "function":
			return undefined;
		case "null":
		case "non-finite":
			return "null";
		case "boolean":
			return word % 2 === 0 ? "true" : "false";
		case "number":
			return String((word - 2 ** 31) / 8);
		case "negative-zero":
			return "0";
		case "string":
			return word % 4 === 0 ? '""' : `"row ${word} \\"é😀\\"\\n\\\\"`;
		default:
			throw new RangeError(`No JSON oracle for primitive kind: ${kind}`);
	}
}

function arrayText(size, item) {
	return `[${Array.from({ length: size }, (_, i) => item(i)).join(",")}]`;
}

function expectedText({ shape, size, depth, kind }, word) {
	if (kind !== undefined) return primitiveText(kind, word);
	switch (shape) {
		case "ordered-record":
		case "reversed-record": {
			const fields = Array.from(
				{ length: size },
				(_, i) => `"k${String(i).padStart(4, "0")}":${word + i}`,
			);
			return `{${fields.join(",")}}`;
		}
		case "sorted-nested":
		case "unsorted-nested":
			return arrayText(
				size,
				(i) => `{"a":{"id":${i},"text":"row${i}"},"z":${word + i}}`,
			);
		case "lexical-number-keys":
			return arrayText(
				size,
				(i) => `{"10":{"10":${word + i},"2":${i}},"2":${word}}`,
			);
		case "phase1-nested-records":
			return arrayText(
				size,
				(i) =>
					`{"details":{"active":${i % 3 === 0},"amount":${i * 7},"tags":["a","b"]},"id":${i},"name":"item${i}"}`,
			);
		case "phase1-hot-records":
			return arrayText(
				size,
				(i) => `{"a":"${i}","b":${i},"c":[1,null,3],"d":{"x":${i}}}`,
			);
		case "phase1-null-prototype":
			return arrayText(size, (i) => `{"a":"${i}","b":${i},"d":{"x":${i}}}`);
		case "phase1-class-instances":
			return arrayText(
				size,
				(i) => `{"p":{"x":${i},"y":${-i}},"q":{"x":${i + 1},"y":${-i - 1}}}`,
			);
		case "phase1-natives":
			return arrayText(
				size,
				(i) => `{"m":{},"s":{},"t":"${new Date(i * 1000).toISOString()}"}`,
			);
		case "phase1-boxed":
			return arrayText(size, (i) => `{"b":${i % 2 === 0},"n":${i},"s":"${i}"}`);
		case "phase1-grouped": {
			const keys = [0, 1, 10, 11, 12, 13, 14, 15, 2, 3, 4, 5, 6, 7, 8, 9];
			const fields = keys.map(
				(key) => `"${key}":${arrayText(size / 16, (i) => key + i * 16)}`,
			);
			return `[{${fields.join(",")}}]`;
		}
		case "dense-array":
			return arrayText(size, (i) => word + i);
		case "sparse-array":
			return arrayText(size, (i) => (i % 8 === word % 8 ? word + i : "null"));
		case "shared-dag": {
			let text = `{"a":0,"z":${word}}`;
			for (let i = 0; i < depth; i++) text = `[${text},${text}]`;
			return text;
		}
		case "repeated-tiny-rows": {
			const row = `{"a":0,"z":${word}}`;
			return `[${row}${`,${row}`.repeat(size - 1)}]`;
		}
		case "deep-array":
			return `${"[".repeat(depth)}${word}${"]".repeat(depth)}`;
		case "deep-record":
			return `${'{"a":'.repeat(depth)}${word}${"}".repeat(depth)}`;
		case "record-hooks":
			return `{"a":{"key":"a","value":${word}},"z":[{"key":"0","value":${word}}]}`;
		case "root-hook":
			return `{"key":"","value":${word}}`;
		case "ignored-fields":
			return `{"array":[null,null,null,null,${word}],"record":{"z":${word}}}`;
		case "native-objects": {
			const n = word % 256;
			const date = new Date(n * 1000).toISOString();
			return `["${date}",{},{},{"0":${n},"1":${255 - n}},{},{},{}]`;
		}
		case "boxed-primitives":
			return `[${word},"é",false,{}]`;
		case "raw-json":
			return `{"n":${word + 1}e+002}`;
		default:
			throw new RangeError(`No JSON oracle for shape: ${shape}`);
	}
}

function snapshot(root) {
	const objects = new Map();
	const pending = [root];
	for (const value of pending) {
		if (
			value === null ||
			(typeof value !== "object" && typeof value !== "function") ||
			objects.has(value)
		)
			continue;
		const keys = Reflect.ownKeys(value);
		const properties = keys.map((key) =>
			Object.getOwnPropertyDescriptor(value, key),
		);
		const prototype = Object.getPrototypeOf(value);
		const extensible = Object.isExtensible(value);
		const native =
			value instanceof Map ||
			value instanceof Set ||
			value instanceof Date ||
			value instanceof ArrayBuffer
				? structuredClone(value)
				: undefined;
		const regexp =
			value instanceof RegExp ? [value.source, value.flags] : undefined;
		objects.set(value, {
			keys,
			properties,
			prototype,
			extensible,
			native,
			regexp,
		});
		for (const { value: child } of properties) pending.push(child);
	}
	return objects;
}

function checkSnapshot(objects) {
	for (const [value, state] of objects) {
		assert.deepEqual(Reflect.ownKeys(value), state.keys);
		assert.equal(Object.getPrototypeOf(value), state.prototype);
		assert.equal(Object.isExtensible(value), state.extensible);
		if (state.native !== undefined) assert.deepEqual(value, state.native);
		if (state.regexp !== undefined)
			assert.deepEqual([value.source, value.flags], state.regexp);
		for (const [i, key] of state.keys.entries()) {
			const { value: child, ...descriptor } = Object.getOwnPropertyDescriptor(
				value,
				key,
			);
			const { value: previous, ...original } = state.properties[i];
			assert.equal(child, previous);
			assert.deepEqual(descriptor, original);
		}
	}
}

function isExpectedError(error, errorClass) {
	return (
		Error.isError(error) &&
		Object.getPrototypeOf(error) === errorClass.prototype
	);
}

export function makeCase(candidate, apiObject) {
	const entry = casesById.get(candidate?.id);
	if (!entry || !isDeepStrictEqual(candidate, entry))
		throw new RangeError("Unknown JSON case");
	const { stableStringify } = apiObject;
	if (typeof stableStringify !== "function")
		throw new TypeError("Expected a stableStringify function");

	const errorClass =
		entry.error === "TypeError"
			? TypeError
			: entry.error === "RangeError"
				? RangeError
				: undefined;
	const expansion = entry.shape === "shared-dag" ? 2 ** entry.depth : 1;
	const units = entry.size ?? entry.depth ?? 1;
	const expectedCalls =
		entry.shape === "record-hooks"
			? ["a", "0"]
			: entry.shape === "root-hook"
				? [""]
				: undefined;
	return {
		maxBatchSize: Math.min(
			4096,
			Math.floor(16_384 / Math.max(units, expansion)),
		),
		prepare({ seed, offset, count }, calls) {
			return Array.from({ length: count }, (_, i) =>
				fixture(entry, mix(seed + offset + i), calls),
			);
		},
		run: errorClass
			? (input) => {
					try {
						stableStringify(input);
					} catch (error) {
						if (!isExpectedError(error, errorClass)) throw error;
						return { error };
					}
					throw new Error(`Expected stableStringify to throw ${entry.error}`);
				}
			: stableStringify,
		validate(seed) {
			const offsets =
				entry.shape === "bigint-error" ? [0, 19, 20, 21] : [19, 20, 21];
			for (const offset of offsets) {
				const calls = expectedCalls && [];
				const [input] = this.prepare({ seed, offset, count: 1 }, calls);
				const state = snapshot(input);
				const result = this.run(input);
				if (errorClass) {
					assert.ok(isExpectedError(result.error, errorClass));
				} else {
					assert.equal(result, expectedText(entry, mix(seed + offset)));
				}
				if (expectedCalls) assert.deepEqual(calls, expectedCalls);
				checkSnapshot(state);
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
