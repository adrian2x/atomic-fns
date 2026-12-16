import assert from "node:assert/strict";

const label = Symbol("label");
const hidden = Symbol("hidden");

class Settings {
	constructor(retries) {
		this.retries = retries;
	}
}

function rows(size, makeRow) {
	return Array.from({ length: size }, (_, i) => makeRow(i));
}

function record(size, makeValue) {
	return Object.fromEntries(rows(size, (i) => [`service${i}`, makeValue(i)]));
}

function nullRecord(fields) {
	return Object.assign(Object.create(null), fields);
}

function sparseRows(size, start, first, last, explicitUndefined) {
	const list = new Array(size);
	list[start] = first;
	if (explicitUndefined) list[start + 3] = undefined;
	list[size - 2] = last;
	return list;
}

function sparseFixture(explicitUndefined) {
	return {
		build(value, size) {
			const start = value % 4;
			const list = [];
			list[start] = value;
			return [
				{ list },
				{
					list: sparseRows(
						size,
						start,
						value + 1,
						value + 2,
						explicitUndefined,
					),
				},
			];
		},
		expected: (value, size, overlay) => ({
			list: sparseRows(
				size,
				value % 4,
				overlay ? value + 1 : value,
				value + 2,
				explicitUndefined,
			),
		}),
	};
}

function sharedValues(value, size) {
	const shared = { count: value };
	const list = sparseRows(size, 0, shared, shared, true);
	return { left: shared, right: shared, list, backup: list };
}

function invoices(size, start) {
	return rows(size, (i) => {
		const id = start + i;
		return {
			id,
			name: `item${id}`,
			details: { active: id % 3 === 0, amount: id * 7, tags: ["a", "b"] },
		};
	});
}

function jsonRecords(size, start) {
	return rows(size, (i) => {
		const id = start + i;
		return { b: id, a: String(id), c: [1, null, 3], d: { x: id } };
	});
}

const fixtures = {
	empty: {
		build: () => [{}, {}],
		expected: () => ({}),
	},
	singleton: {
		build: (value) => [{ count: value }, { count: value + 1 }],
		expected: (value, _size, overlay) => ({
			count: overlay ? value + 1 : value,
		}),
	},
	records: {
		build(value, size) {
			return [
				record(size, (i) => ({ options: { limit: value + i, local: true } })),
				record(size, (i) => ({
					options: { limit: value - i - 1, remote: true },
				})),
			];
		},
		expected: (value, size, overlay) =>
			record(size, (i) => ({
				options: {
					limit: overlay ? value - i - 1 : value + i,
					local: true,
					remote: true,
				},
			})),
	},
	dense: {
		build(value, size) {
			return [
				{ list: rows(size / 2, (i) => [{ count: value + i }]) },
				{ list: rows(size, (i) => [{ count: value - i - 1, ready: true }]) },
			];
		},
		expected: (value, size, overlay) => ({
			list: rows(size, (i) => [
				{
					count: overlay || i >= size / 2 ? value - i - 1 : value + i,
					ready: true,
				},
			]),
		}),
		check(result, [, source], size) {
			for (let i = size / 2; i < size; i++) {
				assert.notEqual(result.list[i], source.list[i]);
				assert.notEqual(result.list[i][0], source.list[i][0]);
			}
		},
	},
	sparse: sparseFixture(false),
	sparseUndefined: sparseFixture(true),
	repeated: {
		build(value, size) {
			const shared = { options: { limit: value } };
			return [{}, { list: new Array(size).fill(shared) }];
		},
		expected: (value, size) => ({
			list: rows(size, () => ({ options: { limit: value } })),
		}),
		check(result, [, source], size) {
			assert.equal(new Set(result.list).size, size);
			assert.equal(new Set(result.list.map((row) => row.options)).size, size);
			assert.notEqual(result.list, source.list);
			assert.ok(
				result.list.every(
					(row) =>
						row !== source.list[0] && row.options !== source.list[0].options,
				),
			);
		},
	},
	ownKeys: {
		build(value) {
			const source = Object.assign(Object.create({ inherited: value }), {
				own: value + 1,
			});
			Object.defineProperty(source, "hidden", { value: value + 2 });
			return [{}, source];
		},
		expected: (value) => ({ own: value + 1 }),
		check(result) {
			assert.deepEqual(Reflect.ownKeys(result), ["own"]);
		},
	},
	symbols: {
		build(value) {
			const list = Object.assign([value], {
				description: "queue",
				[label]: value + 1,
			});
			Object.defineProperty(list, hidden, { value: value + 2 });
			return [{ list: [] }, { list, [label]: value + 3 }];
		},
		expected: (value) => ({
			list: Object.assign([value], {
				description: "queue",
				[label]: value + 1,
			}),
			[label]: value + 3,
		}),
		check(result) {
			assert.deepEqual(Reflect.ownKeys(result.list), [
				"0",
				"length",
				"description",
				label,
			]);
		},
	},
	classes: {
		build(value) {
			return [
				Object.assign(new Settings(value), { plugin: new Settings(value + 1) }),
				Object.assign(new Settings(value + 2), {
					plugin: new Settings(value + 3),
					fallback: new Settings(value + 4),
				}),
			];
		},
		expected: (value, _size, overlay) =>
			Object.assign(new Settings(overlay ? value + 2 : value), {
				plugin: new Settings(overlay ? value + 3 : value + 1),
				fallback: new Settings(value + 4),
			}),
		check(result, [, source], _size, targetSnapshots, overlay) {
			const [, before] = targetSnapshots.get(result);
			const plugin = before.plugin.value;
			const [, saved] = targetSnapshots.get(plugin);
			assert.deepEqual(Object.getOwnPropertyDescriptors(plugin), saved);
			assert.equal(result.plugin, overlay ? source.plugin : plugin);
			assert.equal(result.fallback, source.fallback);
		},
	},
	nullPrototype: {
		build(value) {
			return [
				nullRecord({ existing: nullRecord({ timeout: value }) }),
				nullRecord({
					existing: nullRecord({ timeout: value + 1, retries: value + 2 }),
					added: nullRecord({ retries: value + 3 }),
				}),
			];
		},
		expected: (value, _size, overlay) =>
			nullRecord({
				existing: nullRecord({
					timeout: overlay ? value + 1 : value,
					retries: value + 2,
				}),
				added: nullRecord({ retries: value + 3 }),
			}),
		check(result, [, source]) {
			assert.notEqual(result.added, source.added);
		},
	},
	mismatched: {
		build: (value) => [
			{ list: [value], options: { delay: value + 1 } },
			{ list: { delay: value + 2 }, options: [value + 3] },
		],
		expected: (value, _size, overlay) =>
			overlay
				? { list: { delay: value + 2 }, options: [value + 3] }
				: { list: [value], options: { delay: value + 1 } },
		check(result, [, source]) {
			assert.notEqual(result.list, source.list);
			assert.notEqual(result.options, source.options);
		},
	},
	cycles: {
		build(value) {
			const shared = { count: value };
			const source = { existing: shared, left: shared, right: shared };
			shared.root = source;
			shared.self = shared;
			return [{ existing: { count: value + 1 } }, source];
		},
		expected(value, _size, overlay) {
			const result = {};
			for (const key of ["existing", "left", "right"]) {
				const child = {
					count: key === "existing" && !overlay ? value + 1 : value,
					root: result,
				};
				child.self = child;
				result[key] = child;
			}
			return result;
		},
		check(result, [, source]) {
			assert.equal(
				new Set([result.existing, result.left, result.right]).size,
				3,
			);
			for (const key of ["existing", "left", "right"]) {
				assert.notEqual(result[key], source[key]);
				assert.equal(result[key].root, result);
				assert.equal(result[key].self, result[key]);
			}
		},
	},
	overlappingSources: {
		build: (value) => [
			{ config: { stored: value } },
			{ config: { stored: value + 1, added: value + 2 } },
			{ config: { added: value + 3, later: value + 4 } },
		],
		expected: (value, _size, overlay) => ({
			config: {
				stored: overlay ? value + 1 : value,
				added: overlay ? value + 3 : value + 2,
				later: value + 4,
			},
		}),
		check(result) {
			assert.deepEqual(Reflect.ownKeys(result.config), [
				"stored",
				"added",
				"later",
			]);
		},
	},
	multipleSources: {
		build: (value) => [
			{ config: { stored: value, untouched: value + 1 } },
			{
				config: {
					stored: value + 2,
					untouched: undefined,
					added: value + 3,
					later: undefined,
				},
			},
			{ config: { added: value + 4, later: value + 5, explicit: undefined } },
		],
		expected: (value, _size, overlay) => ({
			config: {
				stored: overlay ? value + 2 : value,
				untouched: value + 1,
				added: overlay ? value + 4 : value + 3,
				later: value + 5,
				explicit: undefined,
			},
		}),
	},
	shallowRecords: {
		build: (value, size) => [
			record(size / 2, (i) => (i % 2 === 0 ? value + i : undefined)),
			record(size, (i) => value - i - 1),
		],
		expected: (value, size) =>
			record(size, (i) =>
				i < size / 2 && i % 2 === 0 ? value + i : value - i - 1,
			),
	},
	shallowShared: {
		build: (value, size) => [{}, sharedValues(value, size)],
		expected: sharedValues,
		check(result, [, source], size) {
			assert.equal(result.left, source.left);
			assert.equal(result.right, source.left);
			assert.equal(result.list, source.list);
			assert.equal(result.backup, source.list);
			assert.equal(result.list[0], result.left);
			assert.equal(result.list[size - 2], result.left);
			assert.equal(Object.hasOwn(result.list, 1), false);
			assert.equal(Object.hasOwn(result.list, 3), true);
		},
	},
	shallowMultipleSources: {
		build: (value) => [
			{ config: { stored: value }, keep: null, pending: undefined },
			{
				config: { added: value + 1 },
				keep: value + 2,
				pending: value + 3,
				first: value + 4,
				later: undefined,
			},
			{
				pending: value + 5,
				first: value + 6,
				later: value + 7,
				explicit: undefined,
			},
		],
		expected: (value) => ({
			config: { stored: value },
			keep: null,
			pending: value + 3,
			first: value + 4,
			later: value + 7,
			explicit: undefined,
		}),
	},
	phase1Invoices: {
		build: (value, size) => [{}, { items: invoices(size, value) }],
		expected: (value, size) => ({ items: invoices(size, value) }),
		check(result, [, source], size) {
			assert.notEqual(result.items, source.items);
			const tags = new Set(source.items.map((row) => row.details.tags));
			for (let i = 0; i < size; i++) {
				assert.notEqual(result.items[i], source.items[i]);
				assert.notEqual(result.items[i].details, source.items[i].details);
				tags.add(result.items[i].details.tags);
			}
			assert.equal(tags.size, 2 * size);
		},
	},
	historicalJson: {
		build: (value, size) => [{}, { json: jsonRecords(size, value) }],
		expected: (value, size) => ({ json: jsonRecords(size, value) }),
		check(result, [, source], size) {
			assert.notEqual(result.json, source.json);
			const arrays = new Set(source.json.map((row) => row.c));
			for (let i = 0; i < size; i++) {
				assert.notEqual(result.json[i], source.json[i]);
				arrays.add(result.json[i].c);
				assert.notEqual(result.json[i].d, source.json[i].d);
				assert.deepEqual(Reflect.ownKeys(result.json[i].d), ["x"]);
			}
			assert.equal(arrays.size, 2 * size);
		},
	},
};

const shapes = [
	["empty", "empty", 0, 2048],
	["singleton", "singleton", 1, 2048],
	...["records", "dense"].flatMap((fixture) => [
		[`${fixture}-8`, fixture, 8, 512],
		[`${fixture}-128`, fixture, 128, 128],
		[`${fixture}-4096`, fixture, 4096, 8],
	]),
	["sparse-128", "sparse", 128, 512],
	["sparse-4096", "sparse", 4096, 64],
	["sparse-undefined-128", "sparseUndefined", 128, 512],
	["repeated-128", "repeated", 128, 128],
	["own-keys", "ownKeys", 1, 1024],
	["symbols", "symbols", 1, 1024],
	["classes", "classes", 1, 1024],
	["null-prototype", "nullPrototype", 1, 1024],
	["mismatched-containers", "mismatched", 1, 1024],
	["cycles", "cycles", 1, 512],
	["overlapping-sources", "overlappingSources", 2, 1024],
	["multiple-sources", "multipleSources", 2, 1024],
	["phase1-invoices-512", "phase1Invoices", 512, 32],
	["historical-json-128", "historicalJson", 128, 128],
];

const shallowShapes = [
	["records-8", "shallowRecords", 8, 512],
	["records-128", "shallowRecords", 128, 128],
	["records-4096", "shallowRecords", 4096, 8],
	["shared-sparse-128", "shallowShared", 128, 512],
	["multiple-sources", "shallowMultipleSources", 2, 1024],
	["own-keys", "ownKeys", 1, 1024],
];

function casesFor(api, entries) {
	return entries.map(([shape, fixture, size, maxBatchSize]) => ({
		id: `merge/${api}/${shape}`,
		api,
		fixture,
		size,
		maxBatchSize,
	}));
}

// 2.1 leaves a hole at start + 3 and omits config.explicit, respectively.
// Both missing keys should become own properties with value undefined.
// Keep these out of cases so the unchanged 2.1 baseline validates honestly.
const defaultsDeepCases = casesFor("defaultsDeep", shapes);
const correctedIds = new Set([
	"merge/defaultsDeep/sparse-undefined-128",
	"merge/defaultsDeep/multiple-sources",
]);
export const correctedCases = defaultsDeepCases.filter(({ id }) =>
	correctedIds.has(id),
);
export const correctedResultIds = correctedCases.map(({ id }) => id);
export const cases = [
	...casesFor("merge", shapes),
	...defaultsDeepCases.filter(({ id }) => !correctedIds.has(id)),
	...casesFor("defaults", shallowShapes),
];

function fixtureValue(seed, index) {
	return ((seed ^ Math.imul(index, 0x9e3779b9)) >>> 0) % 65521;
}

function snapshotObjects(roots) {
	const snapshots = new Map();
	function visit(value) {
		if (value === null || typeof value !== "object" || snapshots.has(value))
			return;
		const descriptors = Object.getOwnPropertyDescriptors(value);
		snapshots.set(value, [Object.getPrototypeOf(value), descriptors]);
		for (const key of Reflect.ownKeys(descriptors))
			visit(descriptors[key].value);
	}
	for (const root of roots) visit(root);
	return snapshots;
}

function assertSourcesUnchanged(snapshots) {
	for (const [source, [prototype, descriptors]] of snapshots) {
		assert.equal(Object.getPrototypeOf(source), prototype);
		assert.deepEqual(Reflect.ownKeys(source), Reflect.ownKeys(descriptors));
		for (const key of Reflect.ownKeys(descriptors)) {
			const actual = Object.getOwnPropertyDescriptor(source, key);
			assert.equal(actual.value, descriptors[key].value);
			assert.deepEqual(actual, descriptors[key]);
		}
	}
}

function assertRetainedContainers(fixture, overlay, snapshots) {
	if (fixture === "mismatched" && overlay) return;
	for (const [object, [, descriptors]] of snapshots) {
		for (const key of Reflect.ownKeys(descriptors)) {
			const original = descriptors[key].value;
			if (snapshots.has(original) && !(original instanceof Settings)) {
				assert.equal(object[key], original);
			}
		}
	}
}

export function makeCase(entry, apiObject) {
	const { api, fixture, size, maxBatchSize } = entry;
	const combine = apiObject[api];
	if (typeof combine !== "function")
		throw new TypeError(`Missing callable export: ${api}`);
	const { build, expected, check } = fixtures[fixture];
	const overlay = api === "merge";
	return {
		maxBatchSize,
		prepare({ seed, offset, count }) {
			return rows(count, (i) => build(fixtureValue(seed, offset + i), size));
		},
		run(input) {
			return combine(...input);
		},
		validate(seed) {
			const offset = 1;
			const batch = this.prepare({ seed, offset, count: 2 });
			assert.notEqual(batch[0][0], batch[1][0]);
			for (const [i, input] of batch.entries()) {
				const [target, ...sources] = input;
				const sourceSnapshots = snapshotObjects(sources);
				const targetSnapshots = snapshotObjects([target]);
				const result = expected(fixtureValue(seed, offset + i), size, overlay);
				assert.equal(this.run(input), target);
				assert.deepEqual(target, result);
				assertRetainedContainers(fixture, overlay, targetSnapshots);
				assertSourcesUnchanged(sourceSnapshots);
				check?.(target, input, size, targetSnapshots, overlay);
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = [...cases, ...correctedCases].find(
		(candidate) => candidate.id === caseId,
	);
	if (!entry) throw new RangeError(`Unknown merge case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
