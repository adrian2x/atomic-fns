import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";

const foreignRecord = runInNewContext(
	"(id) => ({ id, settings: { active: true, roles: ['reader', 'editor'] } })",
);
const foreignTaggedRecord = runInNewContext(
	"(id) => ({ id, [Symbol.toStringTag]: 'Invoice' })",
);

class Point {
	constructor(x, y) {
		this.x = x;
		this.y = y;
	}
}

function packed(size, start) {
	const list = [];
	for (let i = 0; i < size; i++) list.push((start + i * 7919) % 100003);
	return list;
}

function sparse(size, start, stride) {
	const list = [];
	for (let i = 0; i < size; i++) list[i * stride] = start + i;
	return list;
}

function invoice(id) {
	return {
		id,
		name: `item${id}`,
		details: { active: id % 3 === 0, amount: id * 7, tags: ["a", "b"] },
	};
}

function invoices(size, start) {
	return Array.from({ length: size }, (_, i) => invoice(start + i));
}

function counters(size, start, reverse = false) {
	const result = {};
	for (let i = 0; i < size; i++) {
		const index = reverse ? size - i - 1 : i;
		result[`counter${index}`] = start + index;
	}
	return result;
}

function tree(depth, id) {
	if (depth === 0) return { id, label: `node${id}`, active: id % 2 === 0 };
	return {
		id,
		children: [
			tree(depth - 1, id * 3),
			tree(depth - 1, id * 3 + 1),
			tree(depth - 1, id * 3 + 2),
		],
	};
}

function sharedGraph(size, start) {
	const shared = { region: "west", flags: [true, false] };
	return Array.from({ length: size }, (_, i) => ({
		id: start + i,
		settings: shared,
	}));
}

function ring(size, start) {
	const nodes = Array.from({ length: size }, (_, i) => ({
		next: null,
		id: start + i,
	}));
	for (let i = 0; i < size; i++) nodes[i].next = nodes[(i + 1) % size];
	return nodes[0];
}

function inventory(size, start, reverse = false) {
	return new Map(
		Array.from({ length: size }, (_, i) => {
			const id = start + (reverse ? size - i - 1 : i);
			return [id, { quantity: id % 128, reserved: id % 3 }];
		}),
	);
}

function bytes(size, start) {
	return Uint8Array.from({ length: size }, (_, i) => (start + i * 37) & 255);
}

function view(size, start, offset, padding) {
	const storage = new Uint8Array(size + offset + padding).fill(offset);
	storage.set(bytes(size, start), offset);
	return new DataView(storage.buffer, offset, size);
}

function matchSubset(start, size) {
	const target = packed(size, start);
	const source = [target[0], ...target.filter((_, i) => i % 4 === 0).reverse()];
	target[1] = target[0];
	return [target, source];
}

function matchRecordSubset(start, size) {
	const target = {};
	const source = {};
	for (let i = 0; i < size; i++) {
		const id = start + i;
		target[`service${i}`] = {
			settings: { budget: id, regions: ["west", "east"], active: true },
		};
		if (i % 2 === 0) {
			source[`service${i}`] = { settings: { regions: ["east"], budget: id } };
		}
	}
	return [target, source];
}

function matchReassignment(start, size, spare) {
	const candidates = Array.from({ length: size - 1 }, (_, slot) => ({
		day: start,
		slot,
	}));
	return [
		{ slots: [...candidates, { day: spare ? start : start + 1 }] },
		{
			slots: [
				{ day: start },
				...candidates.map(({ day, slot }) => ({ day, slot })),
			],
		},
	];
}

function defer() {
	return undefined;
}

function ignoreTimestamp(_left, _right, key) {
	return key === "timestamp" ? true : undefined;
}

function comparePoints(left, right) {
	if (left instanceof Point && right instanceof Point)
		return left.x === right.x && left.y === right.y;
	return undefined;
}

function compareFirstReading(left, right, key) {
	return key === 0 ? Math.abs(left - right) <= 1 : undefined;
}

function ignoreMapReading(_left, _right, key) {
	return key === "sample" ? true : undefined;
}

function rejectRoot(_left, _right, key) {
	return key === undefined ? false : undefined;
}

function acceptIncreasingReading(left, right, key) {
	return key === "reading" ? left < right : undefined;
}

function rejectSecond(_left, _right, key) {
	return key === "second" ? false : undefined;
}

const fixtures = new Map();

function register(
	api,
	shape,
	build,
	{ size, depth, expected = true, customizer, fixed = false } = {},
) {
	const id = `equality/${api}/${shape}`;
	fixtures.set(id, { api, build, size, expected, customizer, fixed });
	return {
		id,
		api,
		shape,
		expected,
		...(size === undefined ? {} : { size }),
		...(depth === undefined ? {} : { depth }),
		...(customizer === undefined ? {} : { customizer: customizer.name }),
	};
}

function equal(shape, build, options) {
	return register("isEqual", shape, build, options);
}

function equalWith(shape, build, customizer, options) {
	return register("isEqualWith", shape, build, { ...options, customizer });
}

function match(shape, build, options) {
	return register("isMatch", shape, build, options);
}

function separate(build) {
	return (start, size) => [build(size, start), build(size, start)];
}

function clonedPair(left) {
	return [left, structuredClone(left)];
}

const invoicePairs = separate(invoices);
const pointPairs = (start, delta) => [
	[new Point(start, start + 1)],
	[new Point(start, start + delta)],
];

export const cases = [
	equal("primitive-number", (start) => [start, start]),
	equal("primitive-nan", () => [NaN, NaN]),
	equal("empty-record", () => [{}, {}]),
	equal("same-identity", (start) => {
		const record = invoice(start);
		return [record, record];
	}),
	equal(
		"class-distinct",
		(start) => [new Point(start, start + 1), new Point(start, start + 1)],
		{ expected: false },
	),
	equal("record-small", separate(counters), { size: 8 }),
	equal(
		"record-reversed-keys",
		(start, size) => [counters(size, start), counters(size, start, true)],
		{ size: 128 },
	),
	equal(
		"record-shallow-mismatch",
		(start) => [invoice(start), invoice(start + 1)],
		{ expected: false },
	),
	equal(
		"record-late-mismatch",
		(start, size) => {
			const [left, right] = invoicePairs(start, size);
			right.at(-1).details.tags[1] = "c";
			return [left, right];
		},
		{ size: 128, expected: false },
	),
	equal("record-foreign", (start) => [
		{ id: start, settings: { active: true, roles: ["reader", "editor"] } },
		foreignRecord(start),
	]),
	equal(
		"record-foreign-tagged",
		(start) => [
			{ id: start, [Symbol.toStringTag]: "Invoice" },
			foreignTaggedRecord(start),
		],
		{ expected: false },
	),
	equal("null-prototype-record", (start) => [
		Object.assign(Object.create(null), { count: start }),
		Object.assign(Object.create(null), { count: start }),
	]),
	equal("packed-small", separate(packed), { size: 8 }),
	equal(
		"packed-sibling-order",
		(start, size) => {
			const left = packed(size, start);
			const right = left.slice();
			const last = size - 1;
			[right[last - 1], right[last]] = [right[last], right[last - 1]];
			return [left, right];
		},
		{ size: 128, expected: false },
	),
	equal(
		"holey-array",
		separate((size, start) => sparse(size, start, 5)),
		{ size: 24 },
	),
	equal("hole-vs-undefined", (start) => {
		const left = [];
		left[1] = start;
		return [left, [undefined, start]];
	}),
	equal(
		"historical-large",
		(_start, size) =>
			clonedPair(Array.from({ length: size }, (_, i) => (i * 7919) % 100003)),
		{ size: 8192, fixed: true },
	),
	equal("historical-nested", (_start, size) => clonedPair(invoices(size, 0)), {
		size: 512,
		fixed: true,
	}),
	equal(
		"historical-sparse",
		(_start, size) => clonedPair(sparse(size, 0, 1000003)),
		{ size: 80, fixed: true },
	),
	equal("tree-depth-2", (start) => [tree(2, start), tree(2, start)], {
		depth: 2,
	}),
	equal("tree-depth-4", (start) => [tree(4, start), tree(4, start)], {
		depth: 4,
	}),
	equal("shared-graph", separate(sharedGraph), { size: 128 }),
	equal("cycle", separate(ring), { size: 6 }),
	equal(
		"cycle-mismatch",
		(start, size) => {
			const left = ring(size, start);
			const right = ring(size, start);
			right.next.next.id++;
			return [left, right];
		},
		{ size: 6, expected: false },
	),
	equal(
		"map-reversed-entries",
		(start, size) => [inventory(size, start), inventory(size, start, true)],
		{ size: 128 },
	),
	equal(
		"map-distinct-object-keys",
		(start) => [
			new Map([[{ id: start }, "present"]]),
			new Map([[{ id: start }, "present"]]),
		],
		{ expected: false },
	),
	equal(
		"set-reversed-members",
		(start, size) => [
			new Set(packed(size, start)),
			new Set(packed(size, start).reverse()),
		],
		{ size: 128 },
	),
	equal(
		"set-distinct-object-members",
		(start) => [new Set([{ id: start }]), new Set([{ id: start }])],
		{ expected: false },
	),
	equal("date", (start) => [
		new Date(1704067200000 + start),
		new Date(1704067200000 + start),
	]),
	equal(
		"date-mismatch",
		(start) => [
			new Date(1704067200000 + start),
			new Date(1704067200001 + start),
		],
		{ expected: false },
	),
	equal(
		"regexp-last-index",
		(start) => {
			const left = /invoice/g;
			left.lastIndex = (start % 8) + 1;
			return [left, /invoice/g];
		},
		{ expected: false },
	),
	equal(
		"error-cause",
		(start) => [
			new Error("Request failed", { cause: start }),
			new Error("Request failed", { cause: start + 1 }),
		],
		{ expected: false },
	),
	equal("typed-array", separate(bytes), { size: 128 }),
	equal("float64-signed-zero", (start) => [
		new Float64Array([-0, start / 8]),
		new Float64Array([0, start / 8]),
	]),
	equal(
		"typed-array-late-mismatch",
		(start, size) => {
			const left = Float64Array.from(packed(size, start), (n) => n / 8);
			const right = left.slice();
			right[size - 1] += 0.125;
			return [left, right];
		},
		{ size: 512, expected: false },
	),
	equal(
		"array-buffer",
		separate((size, start) => bytes(size, start).buffer),
		{ size: 4096 },
	),
	equal(
		"data-view-window",
		(start, size) => [view(size, start, 3, 5), view(size, start, 8, 2)],
		{ size: 512 },
	),

	equalWith("defer-nested", invoicePairs, defer, { size: 32 }),
	equalWith(
		"defer-mismatch",
		(start) => [{ count: start }, { count: start + 1 }],
		defer,
		{ expected: false },
	),
	equalWith(
		"ignore-record-field",
		(start) => [
			{ id: start, sample: { timestamp: start, reading: start / 8 } },
			{ id: start, sample: { timestamp: start + 1, reading: start / 8 } },
		],
		ignoreTimestamp,
	),
	equalWith("class-by-fields", (start) => pointPairs(start, 1), comparePoints),
	equalWith(
		"class-field-mismatch",
		(start) => pointPairs(start, 2),
		comparePoints,
		{ expected: false },
	),
	equalWith(
		"array-index-tolerance",
		(start) => [
			[start, start + 10],
			[start + 1, start + 10],
		],
		compareFirstReading,
	),
	equalWith(
		"array-index-reject",
		(start) => [
			[start, start + 10],
			[start + 2, start + 10],
		],
		compareFirstReading,
		{ expected: false },
	),
	equalWith(
		"map-value-by-key",
		(start) => [
			new Map([
				["sample", start],
				["limit", start + 10],
			]),
			new Map([
				["sample", start + 1],
				["limit", start + 10],
			]),
		],
		ignoreMapReading,
	),
	equalWith(
		"reject-same-identity",
		(start) => {
			const record = invoice(start);
			return [record, record];
		},
		rejectRoot,
		{ expected: false },
	),
	equalWith(
		"ordered-customizer",
		(start) => [{ reading: start }, { reading: start + 1 }],
		acceptIncreasingReading,
	),
	equalWith(
		"nested-veto",
		(start) => {
			const left = { reading: start };
			const right = { reading: start };
			return [
				{ first: left, second: left },
				{ first: right, second: right },
			];
		},
		rejectSecond,
		{ expected: false },
	),
	equalWith("defer-cycle", separate(ring), defer, { size: 6 }),

	match(
		"historical-shallow-record",
		() => [
			{ a: 1, b: 2, n: { x: 1 } },
			{ a: 1, n: { x: 1 } },
		],
		{ fixed: true },
	),
	match(
		"historical-unordered-primitive-arrays",
		() => [
			[8, 3, 5, 1, 7, 2, 6, 4],
			[4, 6, 2, 7, 1, 5, 3, 8],
		],
		{ size: 8, fixed: true },
	),
	match(
		"historical-overlapping-candidates",
		() => {
			const wide = { a: 1, b: 2 };
			const narrow = { a: 1 };
			return [{ list: [wide, narrow] }, { list: [narrow, wide] }];
		},
		{ size: 2, fixed: true },
	),
	match(
		"missing-undefined",
		(start) => [{ id: start }, { retryAfter: undefined }],
		{ expected: false },
	),
	match("record-subset", matchRecordSubset, { size: 32 }),
	match(
		"record-late-mismatch",
		(start, size) => {
			const [target, source] = matchRecordSubset(start, size);
			source[`service${size - 2}`].settings.budget++;
			return [target, source];
		},
		{ size: 32, expected: false },
	),
	match("array-multiset-subset", matchSubset, { size: 128 }),
	match(
		"array-multiset-mismatch",
		(start, size) => {
			const [target, source] = matchSubset(start, size);
			source.push(target[0]);
			return [target, source];
		},
		{ size: 128, expected: false },
	),
	match(
		"reassign-candidates",
		(start, size) => matchReassignment(start, size, true),
		{ size: 8 },
	),
	match(
		"reassignment-impossible",
		(start, size) => matchReassignment(start, size, false),
		{
			size: 8,
			expected: false,
		},
	),
	match("cyclic-subset", (start) => {
		const target = { id: start, ready: true, next: null };
		const source = { id: start, next: null };
		target.next = target;
		source.next = source;
		return [target, source];
	}),
	match("native-leaf", (start) => [
		{ loggedAt: new Date(1704067200000 + start), region: "west" },
		{ loggedAt: new Date(1704067200000 + start) },
	]),
];

const POOL_SIZE = 16;

export function makeCase(entry, apiObject) {
	const fixture = fixtures.get(entry.id);
	if (fixture === undefined)
		throw new RangeError(`Unknown equality case: ${entry.id}`);
	const { api, build, size, expected, customizer, fixed } = fixture;
	const compare = apiObject[api];
	if (typeof compare !== "function")
		throw new TypeError(`Expected callable ${api}`);

	const buildPair = (seed, slot) =>
		build((seed + Math.imul(slot, 0x9e3779b9)) >>> 0, size);
	let fixedReference;
	let poolSeed;
	let pool = [];

	return {
		prepare({ seed, offset, count }) {
			if (!fixed && seed !== poolSeed) {
				poolSeed = seed;
				pool = new Array(POOL_SIZE);
			}
			// Pairs are read-only and the index keeps the same meaning across windows.
			const inputs = new Array(count);
			for (let i = 0; i < count; i++) {
				const slot = fixed ? 0 : (offset + i) % POOL_SIZE;
				inputs[i] = pool[slot] ??= buildPair(seed, slot);
			}
			return inputs;
		},

		run:
			customizer === undefined
				? (input) => compare(input[0], input[1])
				: (input) => compare(input[0], input[1], customizer),

		validate(seed) {
			const offset = 13;
			const count = fixed ? 1 : POOL_SIZE;
			const inputs = this.prepare({ seed, offset, count });
			assert.equal(inputs.length, count, entry.id);
			for (let i = 0; i < count; i++) {
				const input = inputs[i];
				const message = `${entry.id}, seed ${seed}, index ${offset + i}`;
				const fresh = fixed
					? (fixedReference ??= buildPair(0, 0))
					: buildPair(seed, (offset + i) % POOL_SIZE);
				assert.deepEqual(input, fresh, message);
				const shared =
					entry.shape === "shared-graph"
						? input.map((rows) => rows[0].settings)
						: undefined;
				const repeated =
					entry.shape === "nested-veto"
						? input.map((record) => record.first)
						: undefined;
				const keys = input.map((value) =>
					value instanceof Map || value instanceof Set
						? [...value.keys()]
						: undefined,
				);
				for (let visit = 0; visit < 2; visit++) {
					assert.equal(this.run(input), expected, message);
					assert.deepEqual(input, fresh, message);
					for (const [side, actual] of input.entries()) {
						const original = fresh[side];
						if (keys[side] !== undefined) {
							assert.deepEqual([...actual], [...original], message);
							let index = 0;
							for (const key of actual.keys())
								assert.equal(key, keys[side][index++], message);
						} else if (actual instanceof DataView) {
							assert.deepEqual(actual.buffer, original.buffer, message);
						} else if (entry.shape === "record-reversed-keys") {
							assert.deepEqual(
								Object.keys(actual),
								Object.keys(original),
								message,
							);
						} else if (shared !== undefined) {
							for (const row of actual)
								assert.equal(row.settings, shared[side], message);
						} else if (repeated !== undefined) {
							assert.equal(actual.first, repeated[side], message);
							assert.equal(actual.second, repeated[side], message);
						}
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
	if (entry === undefined)
		throw new RangeError(`Unknown equality case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
