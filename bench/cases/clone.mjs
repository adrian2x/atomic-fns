import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";

const symbol = Symbol("metadata");

class Session {
	constructor(id) {
		this.id = id;
		this.settings = { active: id % 2 === 0 };
	}
}

function packed(size, makeItem) {
	const items = [];
	for (let i = 0; i < size; i++) items.push(makeItem(i));
	return items;
}

function sparse(size, stride) {
	const items = [];
	for (let i = 0; i < size; i++) items[i * stride] = i;
	return items;
}

function numberAt(start, i) {
	return (start + i * 7919) % 100003;
}

function nestedRecord(value, depth) {
	if (depth === 1)
		return { value, label: `bin-${value}`, full: value % 3 === 0 };
	return {
		primary: nestedRecord(value, depth - 1),
		overflow: nestedRecord(value + 17, depth - 1),
	};
}

function mixedData(value, depth) {
	if (depth === 1)
		return { value, label: `lot-${value}`, ready: value % 2 === 0 };
	const next = mixedData(value + 7, depth - 1);
	return depth % 2 === 0
		? [`lot-${value}`, value, value % 2 === 0, null, next]
		: {
				label: `lot-${value}`,
				value,
				ready: value % 2 === 0,
				note: null,
				next,
			};
}

function filledBuffer(buffer, value) {
	const bytes = new Uint8Array(buffer);
	for (let i = 0; i < bytes.length; i++) bytes[i] = (value + i * 29) & 255;
	return buffer;
}

function overlappingViews(buffer) {
	const samples = new Uint16Array(buffer, 4, 12);
	const header = new DataView(buffer, 8, 24);
	return { samples, buffer, header, repeat: samples };
}

const makeForeignRecord = runInNewContext(
	"(value) => ({ value, detail: { label: String(value) }, flags: [true, null] })",
);

const makeTaggedForeignRecord = runInNewContext(
	'(value) => ({ number: value, paid: true, [Symbol.toStringTag]: "Receipt" })',
);

const fixtures = {
	"phase1-records": () =>
		Array.from({ length: 5000 }, (_, i) => ({
			id: i,
			name: `n${i}`,
			tags: { a: i, b: [i, i + 1] },
			nested: { x: { y: i } },
		})),
	"phase1-arrays": () =>
		Array.from({ length: 2000 }, (_, i) =>
			Array.from({ length: 20 }, (_, j) => (j % 3 ? i + j : [i, j])),
		),
	large: () => Array.from({ length: 8192 }, (_, i) => (i * 7919) % 100003),
	nested: () =>
		Array.from({ length: 512 }, (_, i) => ({
			id: i,
			name: `item${i}`,
			details: { active: i % 3 === 0, amount: i * 7, tags: ["a", "b"] },
		})),
	sparse: () => sparse(80, 1000003),
	sparse12: () => sparse(12, 10000019),
	"flat-record": (value, { size }) =>
		Object.fromEntries(
			packed(size, (i) => [
				`metric_${i}`,
				i % 3 === 0 ? `m-${value + i}` : numberAt(value, i),
			]),
		),
	"nested-record": (value, { depth }) => nestedRecord(value, depth),
	"dense-numbers": (value, { size }) => packed(size, (i) => numberAt(value, i)),
	"packed-records": (value, { size }) =>
		packed(size, (i) => ({
			id: value + i,
			label: `item-${value + i}`,
			available: (value + i) % 3 !== 0,
			price: numberAt(value, i) / 100,
		})),
	"packed-arrays": (value, { size }) =>
		packed(size, (i) => [value + i, numberAt(value, i), i % 2, i / 10]),
	"mixed-data": (value, { size, depth }) => ({
		day: `day-${value % 31}`,
		rows: packed(size, (i) => mixedData(value + i, depth - 2)),
	}),
	"holey-array": (value, { size }) => {
		const items = [];
		items[0] = value;
		items[3] = undefined;
		items[11] = { score: value + 1 };
		items[size - 3] = null;
		items.length = size;
		return items;
	},
	"opaque-class": (value, { size }) => ({
		sessions: packed(size, (i) => new Session(value + i)),
		active: { id: value },
	}),
	"foreign-record": (value) => makeForeignRecord(value),
	"tagged-foreign-record": (value) => makeTaggedForeignRecord(value),
	"null-prototype": (value) =>
		Object.assign(Object.create(null), { count: value, data: { ready: true } }),
	"enumerable-symbol": (value) => ({
		id: value,
		[symbol]: { tags: ["priority", `bucket-${value % 8}`] },
	}),
	map: (value, { size }) => {
		const key = { code: `batch-${value}` };
		const rates = new Map([[key, { rate: value % 100 }]]);
		for (let i = 1; i < size; i++) rates.set(`plan-${i}`, { rate: i + value });
		return { key, rates };
	},
	set: (value, { size }) =>
		new Set(
			packed(size, (i) => (i % 2 === 0 ? { rank: i + value } : value - i)),
		),
	dates: (value, { size }) =>
		packed(size, (i) => new Date(Date.UTC(2025, 0, 1 + i, value % 24))),
	regexp: (value) => {
		const pattern = /\breceipt-\d+\b/gi;
		pattern.lastIndex = 8 + (value % 8);
		return pattern;
	},
	"typed-array": (value, { size }) =>
		new Uint16Array(
			filledBuffer(new ArrayBuffer(2 * size + 8), value),
			4,
			size,
		),
	"data-view": (value, { size }) =>
		new DataView(filledBuffer(new ArrayBuffer(size + 16), value), 8, size),
	"array-buffer": (value, { size }) =>
		filledBuffer(new ArrayBuffer(size), value),
	"shared-storage": (value, { size }) =>
		overlappingViews(filledBuffer(new ArrayBuffer(size), value)),
	"shared-array-buffer": (value, { size }) =>
		overlappingViews(filledBuffer(new SharedArrayBuffer(size), value)),
	"mixed-natives": (value, { size }) => ({
		processed: new Date(Date.UTC(2025, 0, 1, value % 24)),
		groups: new Map([
			["ids", new Set([value, value + 1, value + 5])],
			["notes", [{ label: `item-${value}`, active: true }]],
		]),
		samples: new Uint8Array(filledBuffer(new ArrayBuffer(size), value)),
	}),
	aliases: (value) => {
		const row = { id: value, notes: [`item-${value}`] };
		return [row, row, { id: value, notes: [`item-${value}`] }];
	},
	dag: (value) => {
		const details = { weight: value % 200 };
		const part = { id: value, details };
		const left = { parts: [part], details };
		const right = { parts: [part, { id: value + 1, details }] };
		return { left, right };
	},
	cycle: (value) => {
		const shelf = { id: value };
		shelf.bins = [{ count: value % 100, shelf }, shelf];
		return shelf;
	},
};

// The historical inputs are fixed, including their original Array.from construction.
const historical = [
	["phase1-records", 5000, 4, 4],
	["phase1-arrays", 2000, 3, 4],
	["large", 8192, 1, 16],
	["nested", 512, 4, 16],
	["sparse", 80, 1, 4],
	["sparse12", 12, 1, 4],
];

const plain = {
	"flat-record": [
		[8, 1],
		[64, 1],
		[256, 1],
	],
	"nested-record": [
		[7, 3],
		[63, 6],
		[511, 9],
	],
	"dense-numbers": [
		[8, 1],
		[128, 1],
		[4096, 1],
	],
	"packed-records": [
		[8, 2],
		[128, 2],
		[4096, 2],
	],
	"packed-arrays": [
		[8, 2],
		[128, 2],
		[4096, 2],
	],
	"mixed-data": [
		[4, 4],
		[32, 6],
		[256, 8],
	],
};

const additional = [
	["holey-array", 64, 2, 256],
	["opaque-class", 32, 4, 256],
	["foreign-record", 3, 2, 512],
	["tagged-foreign-record", 3, 1, 512],
	["null-prototype", 2, 2, 512],
	["enumerable-symbol", 2, 3, 512],
	["map", 32, 3, 128],
	["set", 32, 2, 128],
	["dates", 32, 2, 256],
	["regexp", 1, 1, 512],
	["typed-array", 128, 2, 256],
	["data-view", 128, 2, 256],
	["array-buffer", 4096, 1, 128],
	["shared-storage", 256, 3, 256],
	["shared-array-buffer", 256, 3, 256],
	["mixed-natives", 256, 4, 128],
	["aliases", 3, 3, 512],
	["dag", 2, 5, 512],
	["cycle", 2, null, 512],
];

function entry(shape, fixture, size, depth, maxBatchSize, fixed = false) {
	return {
		id: `clone/cloneDeep/${shape}`,
		api: "cloneDeep",
		shape,
		fixture,
		size,
		depth,
		maxBatchSize,
		fixed,
	};
}

const sizeNames = ["small", "medium", "large"];
const windows = [512, 128, 8];

export const cases = [
	...historical.map(([shape, size, depth, cap]) =>
		entry(shape, shape, size, depth, cap, true),
	),
	...Object.entries(plain).flatMap(([fixture, sizes]) =>
		sizes.map(([size, depth], i) =>
			entry(`${fixture}-${sizeNames[i]}`, fixture, size, depth, windows[i]),
		),
	),
	...additional.map(([shape, size, depth, cap]) =>
		entry(shape, shape, size, depth, cap),
	),
];

const variantCount = 8;

function variantAt(index, fixed) {
	return fixed ? 0 : index % variantCount;
}

function fixtureValue(seed, variant) {
	return (seed ^ Math.imul(variant + 1, 0x9e3779b1)) >>> 0;
}

function expectedClone(fixture, original) {
	if (fixture === "enumerable-symbol") return { id: original.id };
	if (fixture === "holey-array") return Array.from(original);
	return original;
}

function assertIndependentSharedStorage(buffer, source, copies, message) {
	const bytes = new Uint8Array(buffer);
	const first = bytes[0];
	bytes[0] = first ^ 1;
	try {
		assert.equal(new Uint8Array(source)[0], first, message);
		for (const copy of copies) {
			if (copy instanceof SharedArrayBuffer)
				assert.equal(new Uint8Array(copy)[0], first, message);
		}
	} finally {
		bytes[0] = first;
	}
}

function assertGraph(
	actual,
	expected,
	message,
	{ source, original, copies, opaqueRoot } = {},
) {
	const seen = new Map();
	const nodes = new Set();

	function visit(value, spec) {
		if (spec === null || typeof spec !== "object") {
			assert.equal(value, spec, message);
			return;
		}
		assert.ok(value !== null && typeof value === "object", message);
		if (seen.has(spec)) {
			assert.equal(value, seen.get(spec), `${message}: alias`);
			return;
		}
		if (original)
			assert.equal(value, original.get(spec), `${message}: input identity`);
		if (
			source &&
			(spec instanceof Session || (opaqueRoot && spec === expected))
		) {
			assert.equal(value, source.get(spec), `${message}: opaque instance`);
			return;
		}
		if (source) {
			assert.ok(!source.nodes.has(value), `${message}: source identity`);
		}
		assert.ok(!nodes.has(value), `${message}: distinct nodes merged`);
		seen.set(spec, value);
		nodes.add(value);

		assert.equal(
			Object.getPrototypeOf(value),
			Object.getPrototypeOf(spec),
			`${message}: prototype`,
		);
		if (Array.isArray(spec)) {
			assert.ok(Array.isArray(value), `${message}: real array`);
		} else if (spec instanceof Map) {
			assert.equal(value.size, spec.size, message);
			const entries = [...value];
			let i = 0;
			for (const [key, item] of spec) {
				const [actualKey, actualItem] = entries[i++];
				if (source && typeof key === "object" && key !== null) {
					assert.equal(
						actualKey,
						source.get(key),
						`${message}: Map key identity`,
					);
				} else {
					visit(actualKey, key);
				}
				visit(actualItem, item);
			}
		} else if (spec instanceof Set) {
			assert.equal(value.size, spec.size, message);
			const items = [...value];
			let i = 0;
			for (const item of spec) visit(items[i++], item);
		} else if (spec instanceof Date) {
			assert.equal(value.getTime(), spec.getTime(), message);
		} else if (spec instanceof RegExp) {
			assert.equal(value.source, spec.source, message);
			assert.equal(value.flags, spec.flags, message);
			assert.equal(value.lastIndex, spec.lastIndex, message);
		} else if (ArrayBuffer.isView(spec)) {
			assert.equal(value.byteOffset, spec.byteOffset, message);
			assert.equal(value.byteLength, spec.byteLength, message);
			visit(value.buffer, spec.buffer);
		} else if (
			spec instanceof ArrayBuffer ||
			spec instanceof SharedArrayBuffer
		) {
			if (spec instanceof SharedArrayBuffer) {
				assert.equal(value.growable, spec.growable, `${message}: growable`);
			} else {
				assert.equal(value.resizable, spec.resizable, `${message}: resizable`);
			}
			assert.equal(value.maxByteLength, spec.maxByteLength, message);
			assert.deepEqual(
				new Uint8Array(value),
				new Uint8Array(spec),
				`${message}: buffer bytes`,
			);
			if (source && spec instanceof SharedArrayBuffer) {
				assertIndependentSharedStorage(
					value,
					source.get(spec),
					copies,
					`${message}: independent shared storage`,
				);
			}
		} else {
			assert.equal(
				Object.isExtensible(value),
				Object.isExtensible(spec),
				`${message}: record extensibility`,
			);
			const keys = Reflect.ownKeys(spec);
			assert.equal(Reflect.ownKeys(value).length, keys.length, message);
			for (const key of keys) {
				const field = Object.getOwnPropertyDescriptor(value, key);
				assert.equal(field?.enumerable, true, message);
				assert.equal(field.writable, true, message);
				assert.equal(
					field.configurable,
					true,
					`${message}: record configurability`,
				);
				visit(field.value, spec[key]);
			}
			return;
		}

		assert.equal(
			Object.isExtensible(value),
			Object.isExtensible(spec),
			message,
		);
		// Own keys distinguish holes from undefined without walking the logical array length.
		const keys = Reflect.ownKeys(spec);
		assert.deepEqual(Reflect.ownKeys(value), keys, `${message}: own keys`);
		for (const key of keys) {
			const property = Object.getOwnPropertyDescriptor(value, key);
			const expectedProperty = Object.getOwnPropertyDescriptor(spec, key);
			assert.equal(property.enumerable, expectedProperty.enumerable, message);
			assert.equal(
				property.configurable,
				expectedProperty.configurable,
				message,
			);
			assert.equal(property.writable, expectedProperty.writable, message);
			visit(property.value, expectedProperty.value);
		}
	}

	visit(actual, expected);
	return { get: (spec) => seen.get(spec), nodes };
}

function assertMutable(nodes, message) {
	const prototypes = new Set();
	const marker = Symbol("clone mutation");
	for (const copy of nodes) {
		const prototype = Object.getPrototypeOf(copy);
		if (prototypes.has(prototype)) continue;
		prototypes.add(prototype);
		if (copy instanceof Map) {
			copy.set(marker, 1);
			assert.equal(copy.get(marker), 1, message);
		} else if (copy instanceof Set) {
			copy.add(marker);
			assert.ok(copy.has(marker), message);
		} else if (copy instanceof Date) {
			const next = copy.getTime() + 1;
			copy.setTime(next);
			assert.equal(copy.getTime(), next, message);
		} else if (copy instanceof RegExp) {
			const next = copy.lastIndex + 1;
			copy.lastIndex = next;
			assert.equal(copy.lastIndex, next, message);
		} else if (copy instanceof DataView) {
			const next = copy.getUint8(0) ^ 1;
			copy.setUint8(0, next);
			assert.equal(copy.getUint8(0), next, message);
		} else if (ArrayBuffer.isView(copy)) {
			const next = copy[0] ^ 1;
			copy[0] = next;
			assert.equal(copy[0], next, message);
		} else if (
			copy instanceof ArrayBuffer ||
			copy instanceof SharedArrayBuffer
		) {
			const bytes = new Uint8Array(copy);
			const next = bytes[0] ^ 1;
			bytes[0] = next;
			assert.equal(bytes[0], next, message);
		} else {
			const key = Object.keys(copy)[0];
			copy[key] = marker;
			assert.equal(copy[key], marker, message);
		}
	}
}

export function makeCase(entry, { cloneDeep }) {
	const { id, fixture, fixed, maxBatchSize } = entry;
	assert.ok(Object.hasOwn(fixtures, fixture), `Unknown fixture: ${fixture}`);
	assert.equal(typeof cloneDeep, "function", "Expected cloneDeep");
	const build = (seed, variant) =>
		fixtures[fixture](fixtureValue(seed, variant), entry);
	let poolSeed;
	const pool = new Map();

	return {
		maxBatchSize,
		prepare({ seed, offset, count }) {
			if (!fixed && seed !== poolSeed) {
				pool.clear();
				poolSeed = seed;
			}
			return packed(count, (i) => {
				const variant = variantAt(offset + i, fixed);
				if (!pool.has(variant)) pool.set(variant, build(seed, variant));
				return pool.get(variant);
			});
		},
		run: cloneDeep,
		validate(seed) {
			const count = fixed ? 1 : variantCount;
			const inputs = this.prepare({ seed, offset: 0, count });
			assert.equal(inputs.length, count, id);
			const seen = new WeakSet();
			for (const [variant, input] of inputs.entries()) {
				const message = `${id}, seed ${seed}, variant ${variant}`;
				const original = build(seed, variant);
				const source = assertGraph(input, original, message);
				const expected = expectedClone(fixture, original);
				const copies = new Set();
				for (let call = 0; call < 3; call++) {
					const result = this.run(input);
					const graph = assertGraph(result, expected, message, {
						source,
						copies,
						opaqueRoot: fixture === "tagged-foreign-record",
					});
					if (call === 2) assertMutable(graph.nodes, message);
					assertGraph(input, original, message, { original: source });
					for (const node of graph.nodes) {
						assert.ok(!seen.has(node), `${message}: reused result`);
						seen.add(node);
						if (node instanceof SharedArrayBuffer) copies.add(node);
					}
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
	if (!entry) throw new RangeError(`Unknown case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
