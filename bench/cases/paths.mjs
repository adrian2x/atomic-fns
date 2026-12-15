import assert from "node:assert/strict";

const region = Symbol("region");
const owner = Symbol("owner");

function row(api, shape, details = {}) {
	return { id: `paths/${api}/${shape}`, api, shape, ...details };
}

export const cases = [
	...["get", "set"].flatMap((api) =>
		["mixed", "dotted", "array", "quoted"].map((form) =>
			row(api, `phase1-${form}`, { phase1: true, form, size: 512 }),
		),
	),
	row("get", "phase1-simple", { phase1: true, form: "simple", size: 512 }),
	row("get", "phase1-rotating", { phase1: true, form: "rotating", size: 512 }),
	row("omit", "phase1-record", { phase1: true }),
	row("omit", "phase1-array-5", { phase1: true, size: 5 }),
	row("omit", "phase1-array-128", { phase1: true, size: 128 }),
	row("omit", "phase1-array-5-full", {
		phase1: true,
		size: 5,
		fullResult: true,
	}),
	row("omit", "phase1-array-128-full", {
		phase1: true,
		size: 128,
		fullResult: true,
	}),
	...["get", "has", "set", "unset"].flatMap((api) => [
		row(api, "shallow"),
		row(api, "dotted-deep"),
		row(api, "indexed-dense"),
		row(api, "indexed-hole"),
		row(api, "numeric-key"),
		row(api, "quoted-literal"),
		row(api, "tuple-literal"),
		row(api, "symbol-key"),
		row(api, "missing-branch"),
		row(api, "null-prototype"),
	]),
	row("get", "present-undefined"),
	row("has", "present-undefined"),
	row("pick", "shallow-order"),
	row("pick", "shared-prefix"),
	row("pick", "whole-prefix"),
	row("pick", "indexed-sparse"),
	row("pick", "literal-symbol-keys"),
	row("pick", "wide-record", { size: 128 }),
	row("omit", "shallow-order"),
	row("omit", "shared-prefix"),
	row("omit", "whole-prefix"),
	row("omit", "literal-symbol-keys"),
	row("omit", "wide-record", { size: 128 }),
	row("omit", "sparse-array-metadata", { size: 4096 }),
	row("flattenObject", "empty"),
	row("flattenObject", "dotted-record", { size: 8 }),
	row("flattenObject", "slash-record", { size: 128, delimiter: "/" }),
	row("flattenObject", "dense-rows", { size: 4096 }),
	row("flattenObject", "sparse-array-metadata", { size: 128, delimiter: "/" }),
];

function token(seed, index) {
	const mixed = Math.imul(
		(seed + Math.imul(index, 0x9e3779b9)) ^ 0x85ebca6b,
		0xc2b2ae35,
	);
	return (mixed ^ (mixed >>> 16)) >>> 0;
}

function nullRecord(entries) {
	return Object.assign(Object.create(null), entries);
}

function equalOrdered(actual, expected) {
	assert.deepEqual(actual, expected);
	checkOrder(actual, expected);
}

function checkOrder(actual, expected) {
	if (expected === null || typeof expected !== "object" || actual === expected)
		return;
	const keys = Reflect.ownKeys(expected);
	assert.deepEqual(Reflect.ownKeys(actual), keys);
	for (const key of keys) checkOrder(actual[key], expected[key]);
}

function saveReferences(source, references = []) {
	for (const key of Reflect.ownKeys(source)) {
		const value = source[key];
		if (value === null || typeof value !== "object") continue;
		references.push([source, key, value]);
		saveReferences(value, references);
	}
	return references;
}

function accessFixture(shape, n) {
	switch (shape) {
		case "shallow": {
			const source = { orderId: n, status: "ready" };
			return { source, path: "orderId", target: source, key: "orderId" };
		}
		case "dotted-deep": {
			const target = { postalCode: n, country: "ES" };
			const source = {
				order: { delivery: { address: target } },
				status: "ready",
			};
			return {
				source,
				path: "order.delivery.address.postalCode",
				target,
				key: "postalCode",
			};
		}
		case "indexed-dense": {
			const items = Array.from({ length: 8 }, (_, i) => ({
				sku: n + i,
				quantity: i + 1,
			}));
			const index = n % items.length;
			return {
				source: { items },
				path: `items[${index}].sku`,
				target: items[index],
				key: "sku",
			};
		}
		case "indexed-hole": {
			const target = new Array(128);
			target[0] = n;
			target[127] = n + 1;
			const key = 1 + (n % 126);
			return { source: { items: target }, path: ["items", key], target, key };
		}
		case "numeric-key": {
			const target = [n, n + 1, n + 2];
			const key = n % target.length;
			return { source: target, path: key, target, key };
		}
		case "quoted-literal":
		case "tuple-literal": {
			const target = { "delivery.zone": n, delivery: { zone: n + 1 } };
			const path =
				shape === "quoted-literal" ? "['delivery.zone']" : ["delivery.zone"];
			return { source: target, path, target, key: "delivery.zone" };
		}
		case "symbol-key": {
			const target = { value: n, [region]: n + 1 };
			return { source: target, path: region, target, key: region };
		}
		case "missing-branch": {
			const target = { orderId: n, status: "pending" };
			return {
				source: target,
				path: "delivery.address.postalCode",
				target,
				key: "delivery",
				branch: (value) => ({ address: { postalCode: value } }),
			};
		}
		case "null-prototype": {
			const target = nullRecord({ subtotal: n, currency: "EUR" });
			return {
				source: { totals: target },
				path: ["totals", "subtotal"],
				target,
				key: "subtotal",
			};
		}
		case "present-undefined": {
			const target = { coupon: undefined, orderId: n };
			return { source: target, path: "coupon", target, key: "coupon" };
		}
		default:
			throw new RangeError(`Unknown access shape: ${shape}`);
	}
}

function access({ api, shape }, n) {
	const { source, path, target, key, branch } = accessFixture(shape, n);
	const value = api === "get" ? "unavailable" : n + 100;
	const args =
		api === "get" || api === "set" ? [source, path, value] : [source, path];
	return {
		args,
		verify([input, actualPath], result) {
			switch (api) {
				case "get":
					assert.equal(result, target[key] === undefined ? value : target[key]);
					break;
				case "has":
					assert.equal(result, Object.hasOwn(target, key));
					break;
				case "set":
					assert.equal(result, input);
					target[key] = branch ? branch(value) : value;
					break;
				case "unset":
					assert.equal(result, true);
					delete target[key];
					break;
			}
			equalOrdered(input, source);
			assert.deepEqual(actualPath, path);
		},
	};
}

function phase1Access(size) {
	const invoices = Array.from({ length: size }, (_, i) => ({
		id: i,
		name: `item${i}`,
		details: { active: i % 3 === 0, amount: i * 7, tags: ["a", "b"] },
	}));
	const source = { invoices };
	return ({ api, form }, _n, index) => {
		const selectedIndex = form === "rotating" ? index % size : 17;
		const paths = {
			mixed: "invoices[17].details.amount",
			dotted: "invoices.17.details.amount",
			array: ["invoices", 17, "details", "amount"],
			quoted: "invoices[17]['details']['amount']",
			simple: "invoices",
			rotating: `invoices[${selectedIndex}].details.amount`,
		};
		const path = paths[form];
		const amount = 120;
		let receiver = source;
		if (api === "set") {
			const rows = invoices.slice();
			const invoice = invoices[17];
			rows[17] = { ...invoice, details: { ...invoice.details } };
			receiver = { invoices: rows };
		}
		return {
			args: api === "set" ? [receiver, path, amount] : [receiver, path],
			verify([input, actualPath, written], result) {
				if (api === "set") {
					assert.equal(written, amount);
					assert.equal(result, input);
					receiver.invoices[17].details.amount = amount;
				} else {
					assert.equal(
						result,
						form === "simple" ? input.invoices : selectedIndex * 7,
					);
				}
				equalOrdered(input, receiver);
				equalOrdered(actualPath, path);
			},
		};
	};
}

function phase1OmitSource(size) {
	return size
		? Array.from({ length: size }, (_, i) => i)
		: { a: 1, b: 2, c: 3, d: 4, e: 5 };
}

function phase1OmitRun({ size, fullResult }, omit) {
	if (fullResult) return ([source]) => omit(source, [1]);
	if (size === 5) return ([dense]) => omit(dense.slice(0, 5), [1])[4];
	if (size === 128) return ([dense]) => omit(dense, [1])[4];
	return ([row]) => omit(row, ["b"]).e;
}

function phase1Omit(entry, omit) {
	const { size, fullResult } = entry;
	const baseSize = size === 5 && !fullResult ? 128 : size;
	const source = phase1OmitSource(baseSize);
	return {
		maxBatchSize: size >= 128 ? 128 : 1024,
		prepare({ count }) {
			return Array.from({ length: count }, () => [source]);
		},
		run: phase1OmitRun(entry, omit),
		validate() {
			const expectedInput = phase1OmitSource(size);
			const expectedResult = phase1OmitSource(size);
			if (size) delete expectedResult[1];
			else delete expectedResult.b;
			const expectedBase = phase1OmitSource(baseSize);
			const verifyRun = phase1OmitRun(entry, (input, paths) => {
				const result = omit(input, paths);
				equalOrdered(input, expectedInput);
				equalOrdered(paths, size ? [1] : ["b"]);
				assert.notEqual(result, input);
				equalOrdered(result, expectedResult);
				return result;
			});
			for (const input of this.prepare({ count: 2 })) {
				const result = verifyRun(input);
				if (!fullResult) assert.equal(result, size ? 4 : 5);
				equalOrdered(input[0], expectedBase);
			}
		},
	};
}

function order(n) {
	return {
		orderId: n,
		customer: {
			name: `Customer ${n % 997}`,
			email: `buyer${n}@example.com`,
			address: { city: "Madrid", postalCode: n % 100000 },
		},
		receipt: new Date(1704067200000 + n),
		status: "pending",
	};
}

function selection(entry, n) {
	const pick = entry.api === "pick";
	const source = order(n);
	const { customer } = source;
	switch (entry.shape) {
		case "shallow-order":
			return selected(
				source,
				["receipt", "status"],
				(input) =>
					pick
						? { receipt: input.receipt, status: source.status }
						: { orderId: source.orderId, customer: input.customer },
				[[pick ? "receipt" : "customer"]],
			);
		case "shared-prefix":
			return selected(
				source,
				[
					"customer.address.postalCode",
					["customer", "name"],
					"customer.phone",
					"receipt",
				],
				(input) =>
					pick
						? {
								customer: {
									address: { postalCode: customer.address.postalCode },
									name: customer.name,
								},
								receipt: input.receipt,
							}
						: {
								orderId: source.orderId,
								customer: {
									email: customer.email,
									address: { city: customer.address.city },
								},
								status: source.status,
							},
				pick ? [["receipt"]] : [],
				[["customer"], ["customer", "address"]],
			);
		case "whole-prefix":
			return selected(
				source,
				["customer", "customer.address.postalCode"],
				(input) =>
					pick
						? { customer: input.customer }
						: {
								orderId: source.orderId,
								receipt: input.receipt,
								status: source.status,
							},
				[[pick ? "customer" : "receipt"]],
			);
		case "literal-symbol-keys": {
			const record = {
				"delivery.zone": n,
				status: "ready",
				[region]: n + 1,
				[owner]: source.receipt,
			};
			const input = pick ? record : nullRecord(record);
			return selected(
				input,
				[["delivery.zone"], region],
				(input) =>
					pick
						? { "delivery.zone": n, [region]: n + 1 }
						: nullRecord({ status: "ready", [owner]: input[owner] }),
				pick ? [] : [[owner]],
			);
		}
		case "indexed-sparse": {
			const items = new Array(128);
			const index = 1 + (n % 126);
			items[index] = { sku: n, quantity: 2 };
			items[127] = { sku: n + 1, quantity: 4 };
			return selected(
				{ items },
				[`items[${index}].sku`, ["items", 127], ["items", 0]],
				(input) => {
					const expected = new Array(128);
					expected[index] = { sku: n };
					expected[127] = input.items[127];
					return { items: expected };
				},
				[["items", 127]],
				[["items"], ["items", index]],
			);
		}
		case "wide-record": {
			const keys = Array.from({ length: entry.size }, (_, i) => `product${i}`);
			const catalog = Object.fromEntries(
				keys.map((key, i) => [key, { sku: n + i }]),
			);
			const paths = keys.filter((_, i) => i % 4 === n % 4).reverse();
			const outputKeys = pick ? paths : keys.filter((_, i) => i % 4 !== n % 4);
			return selected(
				catalog,
				paths,
				(input) =>
					Object.fromEntries(outputKeys.map((key) => [key, input[key]])),
				outputKeys.map((key) => [key]),
			);
		}
		case "sparse-array-metadata": {
			const items = new Array(entry.size);
			items[0] = { sku: n, cost: 5 };
			items[entry.size - 1] = { sku: n + 1, cost: 6 };
			items.batch = { source: "warehouse", internal: n };
			items[owner] = source.receipt;
			return selected(
				items,
				["[0].cost", ["batch", "internal"]],
				(input) => {
					const expected = new Array(entry.size);
					expected[0] = { sku: n };
					expected[entry.size - 1] = input[entry.size - 1];
					expected.batch = { source: "warehouse" };
					expected[owner] = input[owner];
					return expected;
				},
				[[entry.size - 1], [owner]],
				[[0], ["batch"]],
			);
		}
		default:
			throw new RangeError(`Unknown selection shape: ${entry.shape}`);
	}
}

function at(input, keys) {
	for (const key of keys) input = input[key];
	return input;
}

function selected(source, paths, expected, retained = [], copied = []) {
	return {
		args: [source, paths],
		verify([input, actualPaths], result) {
			equalOrdered(input, source);
			equalOrdered(actualPaths, paths);
			equalOrdered(result, expected(input));
			assert.notEqual(result, input);
			for (const path of retained)
				assert.equal(at(result, path), at(input, path));
			for (const path of copied)
				assert.notEqual(at(result, path), at(input, path));
		},
	};
}

function flatten(entry, n) {
	const { shape, size, delimiter } = entry;
	const join = delimiter ?? ".";
	let source;
	let expected;
	let retained;
	switch (shape) {
		case "empty":
			source = {};
			expected = () => ({});
			break;
		case "dotted-record":
		case "slash-record": {
			const forecasts = Object.fromEntries(
				Array.from({ length: size }, (_, i) => [
					`day${i}`,
					{ high: (n + i) % 35, low: ((n + i) % 35) - 8 },
				]),
			);
			source = nullRecord({
				station: { forecasts },
				measuredAt: new Date(1704067200000 + n),
			});
			expected = (input) => {
				const flat = {};
				for (let i = 0; i < size; i++) {
					const prefix = `station${join}forecasts${join}day${i}${join}`;
					flat[`${prefix}high`] = (n + i) % 35;
					flat[`${prefix}low`] = ((n + i) % 35) - 8;
				}
				flat.measuredAt = input.measuredAt;
				return flat;
			};
			retained = ["measuredAt"];
			break;
		}
		case "dense-rows":
			source = {
				items: Array.from({ length: size }, (_, i) => ({
					sku: n + i,
					quantity: (i % 12) + 1,
				})),
			};
			expected = () => {
				const flat = {};
				for (let i = 0; i < size; i++) {
					flat[`items[${i}].sku`] = n + i;
					flat[`items[${i}].quantity`] = (i % 12) + 1;
				}
				return flat;
			};
			break;
		case "sparse-array-metadata": {
			const items = new Array(size);
			items[0] = { sku: n };
			items[size - 1] = null;
			items.batch = { source: "warehouse" };
			items[owner] = "logistics";
			source = { items };
			expected = () => ({
				[`items[0]${join}sku`]: n,
				[`items[${size - 1}]`]: null,
				[`items${join}batch${join}source`]: "warehouse",
			});
			break;
		}
		default:
			throw new RangeError(`Unknown flatten shape: ${shape}`);
	}
	return {
		args: delimiter === undefined ? [source] : [source, { delimiter }],
		verify([input, options], result) {
			equalOrdered(input, source);
			assert.deepEqual(
				options,
				delimiter === undefined ? undefined : { delimiter },
			);
			equalOrdered(result, expected(input));
			assert.notEqual(result, input);
			if (retained) assert.equal(result[retained[0]], at(input, retained));
		},
	};
}

export function makeCase(entry, apiObject) {
	if (!entry) throw new RangeError("Unknown paths case");
	const fn = apiObject[entry.api];
	if (typeof fn !== "function")
		throw new TypeError(`Missing export: ${entry.api}`);
	if (entry.phase1 && entry.api === "omit") return phase1Omit(entry, fn);
	let fixture;
	let run;
	switch (entry.api) {
		case "get":
			fixture = access;
			run = entry.phase1
				? (args) => fn(args[0], args[1])
				: (args) => fn(args[0], args[1], args[2]);
			break;
		case "set":
			fixture = access;
			run = (args) => fn(args[0], args[1], args[2]);
			break;
		case "has":
		case "unset":
			fixture = access;
			run = (args) => fn(args[0], args[1]);
			break;
		case "pick":
		case "omit":
			fixture = selection;
			run = (args) => fn(args[0], args[1]);
			break;
		case "flattenObject":
			fixture = flatten;
			run =
				entry.delimiter === undefined
					? (args) => fn(args[0])
					: (args) => fn(args[0], args[1]);
			break;
		default:
			throw new RangeError(`Unknown paths API: ${entry.api}`);
	}
	const build = entry.phase1 ? phase1Access(entry.size) : fixture;
	return {
		maxBatchSize: entry.size >= 4096 ? 16 : entry.size >= 128 ? 128 : 1024,
		prepare({ seed, offset, count }) {
			return Array.from(
				{ length: count },
				(_, i) => build(entry, token(seed, offset + i), offset + i).args,
			);
		},
		run,
		validate(seed) {
			const offset = 7;
			const expected = entry.phase1 ? phase1Access(entry.size) : fixture;
			const inputs = this.prepare({ seed, offset, count: 2 });
			for (const [i, input] of inputs.entries()) {
				const references = saveReferences(input[0]);
				const result = this.run(input);
				expected(entry, token(seed, offset + i), offset + i).verify(
					input,
					result,
				);
				for (const [source, key, value] of references)
					assert.equal(source[key], value);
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
