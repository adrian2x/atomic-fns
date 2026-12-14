import assert from "node:assert/strict";

const sizes = [
	["empty", 0],
	["singleton", 1],
	["small", 8],
	["medium", 128],
	["large", 4096],
];
const mutationSizes = sizes.slice(0, -1);
const materializers = [
	"keys",
	"values",
	"entries",
	"Symbol.iterator",
	"forEach",
];
const mutations = ["add", "delete", "clear"];
const setResults = [
	"difference",
	"intersection",
	"union",
	"symmetricDifference",
];
const predicates = ["isSubsetOf", "isSupersetOf", "isDisjointFrom"];

function row(operation, shape, size, details) {
	return {
		id: `frozen/${operation}/${shape}`,
		api: `FrozenSet.${operation}`,
		size,
		...details,
	};
}

export const cases = [
	...sizes.map(([shape, size]) =>
		row("constructor", `${shape}-array`, size, {
			source: "array",
			...(shape === "medium" ? { snapshot: true } : {}),
		}),
	),
	row("constructor", "omitted", 0, { source: "omitted" }),
	row("constructor", "null", 0, { source: "null" }),
	row("constructor", "non-iterable", 0, { source: "non-iterable" }),
	row("constructor", "mixed-duplicates", 8, { source: "mixed-duplicates" }),
	row("constructor", "medium-generator", 128, { source: "generator" }),
	row("constructor", "large-native-set", 4096, { source: "set" }),
	row("constructor", "medium-sparse", 128, { source: "sparse" }),
	row("constructor", "large-very-sparse", 4096, {
		source: "sparse",
		stride: 4096,
	}),
	row("constructor", "inherited-index", 8, { source: "inherited-index" }),
	row("constructor", "non-enumerable-index", 8, {
		source: "non-enumerable-index",
	}),
	row("constructor", "custom-array-iterator", 8, { source: "custom-iterator" }),
	row("constructor", "snapshot-set", 128, { source: "snapshot-set" }),
	...["size", ...materializers].flatMap((operation) =>
		sizes.map(([shape, size]) => row(operation, shape, size)),
	),
	row("Symbol.iterator", "snapshot-array", 128, { source: "snapshot-array" }),
	row("Symbol.toStringTag", "empty", 0),
	row("Symbol.toStringTag", "medium", 128),
	...sizes.flatMap(([shape, size]) =>
		(size === 0 ? ["miss"] : ["first", "last", "miss"]).map((query) =>
			row("has", `${shape}-${query}`, size, { query }),
		),
	),
	...["nan", "negative-zero", "identity", "distinct-object"].map((query) =>
		row("has", query, 6, { query, source: "mixed" }),
	),
	...mutations.flatMap((operation) =>
		mutationSizes.map(([shape, size]) =>
			row(operation, shape, size, {
				query: operation === "add" ? "miss" : "first",
			}),
		),
	),
	row("add", "existing-member", 8, { query: "first" }),
	row("delete", "missing-member", 8, { query: "miss" }),
	...[...setResults, ...predicates].flatMap((operation) =>
		[
			["empty-left", 0, { size: 8, start: 0 }],
			["empty-right", 8, { size: 0, start: 0 }],
			["singleton-equal", 1, { size: 1, start: 0 }],
			["singleton-disjoint", 1, { size: 1, start: 1 }],
			["small-overlap", 8, { size: 8, start: 4 }],
			["medium-map-equal", 128, { size: 128, start: 0, kind: "map" }],
			["large-balanced", 4096, { size: 4096, start: 2048 }],
			["large-left-superset", 4096, { size: 8, start: 31 }],
			["large-right-superset", 8, { size: 4096, start: 0 }],
		].map(([shape, size, other]) => row(operation, shape, size, { other })),
	),
	row("isDisjointFrom", "medium-first-overlap", 128, {
		leftOrder: "ascending",
		other: { size: 128, start: -127 },
	}),
	row("isDisjointFrom", "medium-last-overlap", 128, {
		leftOrder: "ascending",
		other: { size: 128, start: 127 },
	}),
	row("isDisjointFrom", "medium-disjoint", 128, {
		other: { size: 128, start: 128 },
	}),
];

function numbers(base, size, slot, start = 0, direction = 1) {
	return Array.from(
		{ length: size },
		(_, i) => base + start + ((slot + direction * i + size) % size),
	);
}

function mixed([first, second]) {
	return [NaN, -0, { first }, `value-${second}`, undefined, false];
}

function* generate(values) {
	yield* values;
}

function construction(entry, values) {
	switch (entry.source) {
		case "omitted":
			return { expected: [] };
		case "null":
			return { source: null, expected: [] };
		case "non-iterable":
			return { source: 42 };
		case "generator":
			return { source: generate(values), expected: values };
		case "set":
		case "snapshot-set":
			return { source: new Set(values), expected: values };
		case "mixed-duplicates": {
			const distinct = mixed(values);
			const source = [distinct[0], ...distinct, 0];
			const expected = distinct.with(1, 0);
			return { source, expected };
		}
		case "sparse": {
			const source = new Array(values.length);
			const expected = [undefined];
			const stride = entry.stride ?? 4;
			for (let i = stride - 1; i < values.length; i += stride) {
				source[i] = values[i];
				expected.push(values[i]);
			}
			return { source, expected };
		}
		case "inherited-index":
		case "non-enumerable-index": {
			const source = values.slice();
			delete source[1];
			if (entry.source === "inherited-index") {
				const prototype = Object.create(Array.prototype, {
					1: { value: values[1], enumerable: true },
				});
				Object.setPrototypeOf(source, prototype);
			} else if (entry.source === "non-enumerable-index") {
				Object.defineProperty(source, 1, { value: values[1] });
			}
			return { source, expected: values.with(1, undefined) };
		}
		case "custom-iterator": {
			const expected = values.toReversed().slice(0, -1);
			const source = Object.assign(values.slice(), {
				*[Symbol.iterator]() {
					for (let i = this.length - 1; i > 0; i--) yield this[i];
				},
			});
			return { source, expected };
		}
		case "array":
			return { source: values.slice(), expected: values };
		default:
			throw new RangeError(`Unknown FrozenSet source: ${entry.source}`);
	}
}

function queryValue(query, values, missing) {
	switch (query) {
		case "first":
		case "nan":
			return values[0];
		case "last":
			return values.at(-1);
		case "negative-zero":
			return -0;
		case "identity":
			return values[2];
		case "distinct-object":
			return { ...values[2] };
		case "miss":
			return missing;
	}
}

function receiverInput(FrozenSet, entry, base, slot, numbersInOrder) {
	const members =
		entry.source === "mixed"
			? mixed(numbersInOrder).with(1, 0)
			: numbersInOrder;
	const source = members.slice();
	const receiver = new FrozenSet(source);
	if (entry.source === "snapshot-array")
		source.splice(0, source.length, base - 1);
	if (entry.other) {
		const { size, start, kind } = entry.other;
		const otherMembers = numbers(base, size, slot, start, -1);
		const other =
			kind === "map"
				? new Map(otherMembers.map((value) => [value, null]))
				: new Set(otherMembers);
		return { receiver, members, other, otherMembers };
	}
	return {
		receiver,
		members,
		query: queryValue(entry.query, members, base - 1),
		hit:
			members.length > 0 &&
			entry.query !== "miss" &&
			entry.query !== "distinct-object",
	};
}

function expectedAlgebra(operation, left, right) {
	const leftIndex = new Map(left.map((value, i) => [value, i]));
	const rightIndex = new Map(right.map((value, i) => [value, i]));
	const leftOnly = () => left.filter((value) => !rightIndex.has(value));
	const rightOnly = () => right.filter((value) => !leftIndex.has(value));
	switch (operation) {
		case "difference":
			return leftOnly();
		case "intersection":
			return left.length <= right.length
				? left.filter((value) => rightIndex.has(value))
				: right.filter((value) => leftIndex.has(value));
		case "union":
			return [...left, ...rightOnly()];
		case "symmetricDifference":
			return [...leftOnly(), ...rightOnly()];
		case "isSubsetOf":
			return left.every((value) => rightIndex.has(value));
		case "isSupersetOf":
			return right.every((value) => leftIndex.has(value));
		case "isDisjointFrom":
			return left.every((value) => !rightIndex.has(value));
	}
}

function captureTypeError(run) {
	return (input) => {
		try {
			run(input);
		} catch (error) {
			if (!(error instanceof TypeError)) throw error;
			return error;
		}
		return undefined;
	};
}

function visit(value) {
	this.push(value);
}

const reads = {
	size: ({ receiver }) => receiver.size,
	has: ({ receiver, query }) => receiver.has(query),
	keys: ({ receiver }) => [...receiver.keys()],
	values: ({ receiver }) => [...receiver.values()],
	entries: ({ receiver }) => [...receiver.entries()],
	forEach: ({ receiver, callback, visited }) =>
		receiver.forEach(callback, visited),
	"Symbol.iterator": ({ receiver }) => [...receiver[Symbol.iterator]()],
	"Symbol.toStringTag": ({ receiver }) => receiver[Symbol.toStringTag],
};

function assertMembers(iterable, expected) {
	const actual = [...iterable];
	assert.equal(actual.length, expected.length);
	for (const [i, value] of expected.entries()) assert.equal(actual[i], value);
}

export function makeCase(entry, { FrozenSet }) {
	if (!entry) throw new RangeError("Unknown FrozenSet benchmark case");
	if (typeof FrozenSet !== "function")
		throw new TypeError("Expected FrozenSet export");

	const operation = entry.api.slice("FrozenSet.".length);
	const construct = operation === "constructor";
	const rejectMutation = mutations.includes(operation);
	const rejects = rejectMutation || entry.source === "non-iterable";
	const returnsSet = setResults.includes(operation);
	const returnsSequence = materializers.includes(operation);
	const fresh = construct || rejectMutation;
	let run;
	if (construct) {
		run =
			entry.source === "omitted"
				? () => new FrozenSet()
				: ({ source }) => new FrozenSet(source);
	} else if (rejectMutation) {
		if (typeof FrozenSet.prototype[operation] !== "function") {
			throw new TypeError(`Missing FrozenSet.${operation}`);
		}
		run =
			operation === "clear"
				? ({ receiver }) => receiver.clear()
				: ({ receiver, query }) => receiver[operation](query);
	} else if (entry.other) {
		run = ({ receiver, other }) => receiver[operation](other);
	} else if (Object.hasOwn(reads, operation)) {
		run = reads[operation];
	} else {
		throw new RangeError(`Unknown FrozenSet operation: ${operation}`);
	}

	let fixtureSeed;
	const fixtures = new Map();
	const liveSlots =
		entry.size * (operation === "entries" ? 3 : 1) + (entry.other?.size ?? 0);
	return {
		maxBatchSize:
			fresh || returnsSet || returnsSequence
				? Math.min(4096, Math.floor(131072 / Math.max(1, liveSlots)))
				: 4096,
		prepare({ seed, offset, count }) {
			if (seed !== fixtureSeed) {
				fixtures.clear();
				fixtureSeed = seed;
			}
			return Array.from({ length: count }, (_, i) => {
				const index = offset + i;
				// Bound live read-only receivers even for large inputs and cheap reads.
				const slot = index % 8;
				let fixture = fresh ? undefined : fixtures.get(slot);
				if (!fixture) {
					const base =
						Math.imul(seed ^ (fresh ? index : slot), 0x9e3779b1) >>> 0;
					const rotation =
						entry.leftOrder === "ascending" ? 0 : (seed + index) % 8;
					const values = numbers(base, entry.size, rotation);
					fixture = construct
						? construction(entry, values)
						: receiverInput(FrozenSet, entry, base, rotation, values);
					if (!fresh) fixtures.set(slot, fixture);
				}
				return operation === "forEach"
					? { ...fixture, callback: visit, visited: [] }
					: fixture;
			});
		},
		run: rejects ? captureTypeError(run) : run,
		validate(seed) {
			for (const input of this.prepare({ seed, offset: 7, count: 3 })) {
				const sourceDescriptors = Array.isArray(input.source)
					? Object.getOwnPropertyDescriptors(input.source)
					: undefined;
				const result = this.run(input);
				if (rejects) {
					assert.equal(result?.constructor, TypeError);
				} else if (construct) {
					assert.ok(result instanceof FrozenSet);
					if (sourceDescriptors) {
						assert.deepEqual(
							Object.getOwnPropertyDescriptors(input.source),
							sourceDescriptors,
						);
					}
					if (entry.snapshot) {
						input.source.splice(0, input.source.length, -1);
					} else if (entry.source === "snapshot-set") {
						assertMembers(input.source, input.expected);
						input.source.clear();
						input.source.add(-1);
					}
					assertMembers(result, input.expected);
				} else if (entry.other) {
					const expected = expectedAlgebra(
						operation,
						input.members,
						input.otherMembers,
					);
					if (returnsSet) {
						assert.equal(Object.getPrototypeOf(result), Set.prototype);
						assertMembers(result, expected);
						assert.equal(result.add(-1), result);
						assertMembers(result, [...expected, -1]);
					} else {
						assert.equal(result, expected);
					}
					if (entry.other.kind === "map") {
						assert.deepEqual(
							[...input.other],
							input.otherMembers.map((value) => [value, null]),
						);
					} else {
						assertMembers(input.other, input.otherMembers);
					}
				} else if (operation === "size") {
					assert.equal(result, input.members.length);
				} else if (operation === "has") {
					assert.equal(result, input.hit);
				} else if (operation === "Symbol.toStringTag") {
					assert.equal(result, "FrozenSet");
					assert.equal(
						Object.prototype.toString.call(input.receiver),
						"[object FrozenSet]",
					);
				} else if (operation === "entries") {
					assert.equal(result.length, input.members.length);
					for (const [i, pair] of result.entries()) {
						assert.equal(pair.length, 2);
						assert.equal(pair[0], input.members[i]);
						assert.equal(pair[1], input.members[i]);
					}
				} else if (operation === "forEach") {
					assert.equal(result, undefined);
					assertMembers(input.visited, input.members);
					const callbacks = [];
					this.run({
						...input,
						visited: callbacks,
						callback(value, key, receiver) {
							assert.equal(this, callbacks);
							assert.equal(key, value);
							assert.equal(receiver, input.receiver);
							this.push(value);
						},
					});
					assertMembers(callbacks, input.members);
				} else {
					assertMembers(result, input.members);
				}
				if (!construct) assertMembers(input.receiver, input.members);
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
