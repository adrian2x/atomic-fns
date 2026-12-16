import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";

const POOL_SIZE = 32;
const VARIANT_COUNT = 4;
const encoder = new TextEncoder();
const historicalAscii =
	"Payment received for HTTPServer invoice number 347 in December";
const historicalIntl =
	"Crème brûlée 北京 HTTPServer 👨‍👩‍👧 123 dollars préférés";

function tokenAt(seed, index) {
	return Math.imul((seed + index) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
}

function historyArray(delta) {
	return Array.from(
		{ length: 8192 },
		(_, index) => ((index + delta) * 7919) % 100003,
	);
}

function historyRecords(delta) {
	return Array.from({ length: 512 }, (_, index) => {
		const id = index + delta;
		return {
			id,
			name: `item${id}`,
			details: { active: id % 3 === 0, amount: id * 7, tags: ["a", "b"] },
		};
	});
}

function historySparse(delta) {
	const values = [];
	for (let index = 0; index < 80; index++) {
		values[index * 1000003] = index + delta;
	}
	return values;
}

function invoice(id, reverse) {
	const customer = `customer-${id % 127}`;
	const cents = 1000 + (id % 10000);
	const paid = id % 3 === 0;
	return reverse
		? { paid, cents, customer, id }
		: { id, customer, cents, paid };
}

class Invoice {
	id = 347;
	cents = 1250;
}

const foreignInvoice = runInNewContext(`(${invoice.toString()})`);
const foreignTaggedInvoice = runInNewContext(
	`(id, reverse) => Object.defineProperty((${invoice.toString()})(id, reverse),
		Symbol.toStringTag, { value: "Invoice" })`,
);

function packed(length, token) {
	const values = [];
	for (let index = 0; index < length; index++) {
		values.push((token + index * 7919) % 100003);
	}
	return values;
}

function holey(token, explicitUndefined) {
	const values = new Array(128);
	for (let index = 0; index < 128; index += 7) values[index] = token + index;
	if (explicitUndefined) values[1] = undefined;
	return values;
}

function mixedTree(token) {
	return {
		batch: `batch-${token}`,
		orders: Array.from({ length: 4 }, (_, index) => ({
			invoice: invoice(token + index),
			items: [
				{ sku: "tea", price: 425, quantity: 1 + (token % 4) },
				{ sku: "filter", price: 1100, quantity: 2 },
			],
			adjustments: [null, index * -25],
		})),
	};
}

function sharedGraph(token, unshare) {
	const item = invoice(token);
	return {
		featured: item,
		items: [item, unshare ? invoice(token) : item, invoice(token + 1)],
	};
}

function cycle(token, reverse) {
	const root = reverse ? { next: null, id: token } : { id: token, next: null };
	root.next = { id: token + 1, next: root };
	return root;
}

function invoiceMap(token, reverse) {
	const entries = [
		["open", invoice(token)],
		["paid", invoice(token + 1)],
		["void", null],
	];
	return new Map(reverse ? entries.reverse() : entries);
}

function memberSet(token, reverse) {
	const members = [token, token + 1, `group-${token}`, NaN];
	return new Set(reverse ? members.reverse() : members);
}

function writeBytes(bytes, token) {
	for (let i = 0; i < bytes.length; i++) bytes[i] = (token + i * 31) & 255;
	return bytes;
}

function buffer(token) {
	return writeBytes(new Uint8Array(4096), token).buffer;
}

function dataView(token, shifted) {
	const offset = shifted ? 24 : 8;
	const bytes = new Uint8Array(160).fill(shifted ? 0x55 : 0xaa);
	writeBytes(bytes.subarray(offset, offset + 128), token);
	return new DataView(bytes.buffer, offset, 128);
}

function changeLast(values) {
	values[values.length - 1]++;
}

function captureSharing(input) {
	const { featured, items } = input;
	const references = items.slice();
	return () => {
		assert.strictEqual(input.featured, featured);
		assert.strictEqual(input.items, items);
		for (const [index, item] of references.entries())
			assert.strictEqual(items[index], item);
	};
}

const structures = {
	"phase1-large": {
		make: historyArray,
		historical: "hash.large",
		length: 8192,
		change: changeLast,
	},
	"phase1-nested": {
		make: historyRecords,
		historical: "hash.nested",
		length: 512,
		change: (records) => records[records.length - 1].id++,
	},
	"phase1-sparse": {
		make: historySparse,
		historical: "hash.sparse",
		length: 79000238,
		ownIndices: 80,
		change: changeLast,
	},
	"records-medium": {
		make: (token) => Array.from({ length: 128 }, (_, i) => invoice(token + i)),
		length: 128,
		change: (records) => records[records.length - 1].id++,
	},
	"packed-small": {
		make: (token) => packed(8, token),
		length: 8,
		change: changeLast,
	},
	"packed-medium": {
		make: (token) => packed(128, token),
		length: 128,
		change: changeLast,
	},
	"sparse-medium": {
		make: holey,
		length: 128,
		ownIndices: 19,
		change: (values) => values[126]++,
	},
	"mixed-tree": { make: mixedTree },
	"class-identity": { make: () => new Invoice(), identity: true },
	"class-identity-first-use": {
		make: () => new Invoice(),
		identity: true,
		firstUse: true,
	},
	"foreign-record": { make: foreignInvoice, equivalent: invoice },
	"foreign-tagged-record": { make: foreignTaggedInvoice, identity: true },
	"record-sibling-order": {
		make: invoice,
		label: "Small invoice (reverse key order in validation)",
		change: (record) => record.id++,
	},
	"array-sibling-order": {
		make: (token) => [invoice(token), invoice(token + 1)],
		label: "Two invoices (reverse sibling order in validation)",
		contrast: ([left, right]) => [right, left],
	},
	map: { make: invoiceMap, change: (input) => input.get("paid").cents++ },
	set: { make: memberSet },
	"shared-graph": { make: sharedGraph, captureSharing },
	cycle: { make: cycle },
	date: { make: (token) => new Date(Date.UTC(2025, 0, 1) + token) },
	number: { make: (token) => token },
	"null-prototype-record": {
		make: (token) => Object.assign(Object.create(null), invoice(token)),
		equivalent: invoice,
	},
	regexp: { make: (token) => new RegExp(`invoice-${token}`, "i") },
	"integer-typed-array": {
		make: (token) => writeBytes(new Uint8Array(128), token),
		length: 128,
		change: changeLast,
	},
	"float-typed-array": {
		make: (token, positiveZero) =>
			new Float64Array([token / 7, NaN, positiveZero ? 0 : -0, Infinity]),
		length: 4,
		change: (values) => {
			values[3] = Number.isFinite(values[3]) ? values[3] + 1 : 100;
		},
	},
	"array-buffer": {
		make: buffer,
		byteLength: 4096,
		change: (input) => changeLast(new Uint8Array(input)),
	},
	"data-view": {
		make: dataView,
		byteLength: 128,
		change: (input) => {
			const index = input.byteLength - 1;
			input.setUint8(index, input.getUint8(index) + 1);
		},
	},
};

const strings = {
	empty: { value: "" },
	"phase1-key": { value: "amount", historical: "hashString.key" },
	"phase1-unicode-long": {
		value: historicalIntl.repeat(1024),
		historical: "hashString.unicodeLong",
	},
	"phase1-ascii": { value: historicalAscii, historical: "hashString.ascii" },
	"phase1-long": {
		value: historicalAscii.repeat(1024),
		historical: "hashString.long",
	},
	"phase1-intl": { value: historicalIntl, historical: "hashString.intl" },
	"short-ascii": { make: (token) => `item-${token.toString(36)}` },
	"medium-ascii": {
		make: (token) =>
			`Invoice ${token} was paid online. Send receipt to billing.`,
	},
	"medium-unicode": {
		make: (token) => `Facture ${token} réglée à Genève • 領収書 • Cafe\u0301`,
	},
	astral: {
		make: (token) => `📦${String.fromCodePoint(0x1f680 + (token % 32))}🧾`,
	},
	"lone-surrogates": { make: (token) => `\ud800item-${token}\udfff📦\udbff` },
};

const fixtures = new Map();
export const cases = [];

for (const [api, shapes] of Object.entries({
	hash: structures,
	hashString: strings,
})) {
	for (const [shape, fixture] of Object.entries(shapes)) {
		const {
			make: _make,
			equivalent: _equivalent,
			contrast: _contrast,
			change: _change,
			captureSharing: _captureSharing,
			firstUse: _firstUse,
			value: _value,
			...metadata
		} = fixture;
		const id = `hash/${api}/${shape}`;
		fixtures.set(id, fixture);
		cases.push({ id, api, ...metadata });
	}
}

function fnv32(value) {
	let hash = 0x811c9dc5n;
	for (const byte of encoder.encode(value)) {
		hash = BigInt.asUintN(32, (hash ^ BigInt(byte)) * 0x01000193n);
	}
	return Number(hash);
}

function assertHash(value, representation) {
	switch (representation) {
		case "uint32":
			assert.strictEqual(typeof value, "number");
			assert.strictEqual(value, value >>> 0);
			break;
		case "string":
			assert(typeof value === "string" && value.length > 0);
			break;
		case "bigint":
			assert.strictEqual(typeof value, "bigint");
			break;
		default:
			throw new RangeError(
				`Unknown structural hash representation ${representation}`,
			);
	}
}

function prepareInputs(make, fixed, firstUse) {
	let poolSeed;
	let pool;
	return ({ seed, offset, count }) => {
		if (fixed !== undefined) return new Array(count).fill(fixed);
		if (firstUse) {
			return Array.from({ length: count }, (_, i) =>
				make(tokenAt(seed, offset + i)),
			);
		}
		if (seed !== poolSeed) {
			poolSeed = seed;
			pool = new Array(POOL_SIZE);
		}
		const inputs = [];
		for (let i = 0; i < count; i++) {
			const slot = (offset + i) % POOL_SIZE;
			inputs.push((pool[slot] ??= make(tokenAt(seed, slot))));
		}
		return inputs;
	};
}

function makeStringCase(fixture, run) {
	const { make, value } = fixture;
	return {
		prepare: prepareInputs(make, value),
		run,
		validate(seed) {
			const count = value === undefined ? POOL_SIZE : 1;
			for (const input of this.prepare({ seed, offset: 0, count })) {
				assert.strictEqual(this.run(input), fnv32(input));
			}
		},
	};
}

function assertUnchanged(input, expected, checkSharing) {
	assert.deepStrictEqual(input, expected);
	checkSharing?.();
	if (input instanceof Map || input instanceof Set) {
		assert.deepStrictEqual([...input], [...expected]);
	}
	if (input instanceof DataView) {
		assert.deepStrictEqual(input.buffer, expected.buffer);
	}
}

function validateChange(make, change, token, run, representation) {
	const input = make(token);
	const initial = run(input);
	assertHash(initial, representation);
	assertUnchanged(input, make(token));
	let distinguishesChange = false;
	for (let variant = 1; variant <= VARIANT_COUNT; variant++) {
		change(input);
		const peer = make(token);
		for (let i = 0; i < variant; i++) change(peer);
		const changed = run(input);
		assertHash(changed, representation);
		assertUnchanged(input, peer);
		assert.strictEqual(
			run(peer),
			changed,
			"Modified input hash differs from its peer",
		);
		assertUnchanged(peer, input);
		if (changed !== initial) distinguishesChange = true;
	}
	assert(
		distinguishesChange,
		"Hash must detect some changes to the same input",
	);
}

function makeStructuralCase(fixture, run, representation) {
	const {
		make,
		equivalent = make,
		contrast,
		change,
		captureSharing,
		firstUse,
		historical,
		identity,
	} = fixture;
	return {
		maxBatchSize: 4096,
		prepare: prepareInputs(make, historical ? make(0) : undefined, firstUse),
		run,
		validate(seed) {
			const count = historical ? 1 : POOL_SIZE;
			const inputs = this.prepare({ seed, offset: 0, count });
			const tokenFor = (index) => (historical ? 0 : tokenAt(seed, index));
			let distinguishesOrder = false;
			const hashes = inputs.map((input, i) => {
				const token = tokenFor(i);
				const expected = make(token);
				const checkSharing = captureSharing?.(input);
				const result = this.run(input);
				assertHash(result, representation);
				assertUnchanged(input, expected, checkSharing);
				if (!identity) {
					const peer = equivalent(token, true);
					const checkPeer = captureSharing?.(peer);
					assert.strictEqual(this.run(peer), result, "Equivalent input hash");
					assertUnchanged(peer, equivalent(token, true), checkPeer);
				}
				if (contrast) {
					const reversed = contrast(make(token));
					const reversedHash = this.run(reversed);
					assertHash(reversedHash, representation);
					assertUnchanged(reversed, contrast(expected));
					if (reversedHash !== result) distinguishesOrder = true;
				}
				return result;
			});
			if (identity) {
				for (const [i, input] of inputs.entries()) {
					const expected = make(tokenFor(i));
					const originalId = expected.id;
					expected.id++;
					input.id++;
					try {
						assert.strictEqual(
							this.run(input),
							hashes[i],
							"Identity hash changed",
						);
						assertUnchanged(input, expected);
					} finally {
						input.id = originalId;
					}
				}
			}
			if (!historical) {
				assert(
					new Set(hashes).size > 1,
					"Hash must distinguish some inputs in the batch",
				);
			}
			if (change) {
				validateChange(
					make,
					change,
					historical ? 0 : 347,
					(input) => this.run(input),
					representation,
				);
			}
			if (contrast)
				assert(
					distinguishesOrder,
					"Hash must detect sibling order in the batch",
				);
		},
	};
}

// External structural hashes can opt into a string or bigint result via entry.hashOutput.
// hashString uses a number with the same unsigned FNV-1a bits for every implementation.
export function makeCase(entry, apiObject) {
	const fixture = fixtures.get(entry.id);
	if (!fixture) throw new RangeError(`Unknown hash benchmark case ${entry.id}`);
	const api = entry.id.startsWith("hash/hashString/") ? "hashString" : "hash";
	const run = apiObject[api];
	if (typeof run !== "function")
		throw new TypeError(`Expected ${api} function`);
	if (api === "hashString") return makeStringCase(fixture, run);
	return makeStructuralCase(fixture, run, entry.hashOutput ?? "uint32");
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find((candidate) => candidate.id === caseId);
	if (!entry) throw new RangeError(`Unknown hash benchmark case ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
