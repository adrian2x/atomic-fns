import { runInNewContext } from "node:vm";
import { assertPredicate } from "../predicate-state.mjs";

const VARIANTS = 16;

class ApplicationError extends Error {}

class Message {
	constructor(message) {
		this.message = message;
	}
}

const errorInputs = {
	error: (message) => new Error(message),
	subclass: (message) => new ApplicationError(message),
	"type-error": (message) => new TypeError(message),
	"foreign-error": runInNewContext("(message) => new Error(message)"),
	record: (message) => ({ name: "Error", message }),
	primitive: (message) => message,
	null: () => null,
	"message-class": (message) => new Message(message),
};

function row(api, shape, fields = {}) {
	return { id: `floor/${api}/${shape}`, api, shape, ...fields };
}

export const cases = [
	row("isError", "error", { expected: true }),
	row("isError", "subclass", { expected: true }),
	row("isError", "type-error", { expected: true }),
	row("isError", "foreign-error", { expected: true }),
	row("isError", "record", { expected: false }),
	row("isError", "primitive", { expected: false }),
	row("isError", "null", { expected: false }),
	row("isError", "message-class", { expected: false }),
];

function validationBatch(seed) {
	return { seed, offset: 13, count: 8 };
}

function mix(word) {
	word = Math.imul(word ^ (word >>> 16), 0x7feb352d);
	word = Math.imul(word ^ (word >>> 15), 0x846ca68b);
	return (word ^ (word >>> 16)) >>> 0;
}

function wordAt(seed, index) {
	return mix(seed + Math.imul(index, 0x9e3779b9));
}

function reuseInputs({ seed, offset, count }, make) {
	const pool = new Array(VARIANTS);
	return Array.from({ length: count }, (_, i) => {
		const slot = (offset + i) % VARIANTS;
		if (!(slot in pool)) pool[slot] = make(wordAt(seed, slot));
		return pool[slot];
	});
}

function messageOf(word) {
	return `Request ${word} failed`;
}

function errorCase({ shape, expected }, isError) {
	return {
		prepare(batch) {
			return reuseInputs(batch, (word) => errorInputs[shape](messageOf(word)));
		},
		run: isError,
		validate(seed) {
			for (const input of this.prepare(validationBatch(seed))) {
				assertPredicate(this, input, expected, shape, shape, 2);
			}
		},
	};
}

export function makeCase(entry, apiObject) {
	const operation = apiObject[entry.api];
	if (typeof operation !== "function") {
		throw new TypeError(`Missing benchmark API ${entry.api}`);
	}
	switch (entry.api) {
		case "isError":
			return errorCase(entry, operation);
		default:
			throw new RangeError(`Unknown floor benchmark API ${entry.api}`);
	}
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find((candidate) => candidate.id === caseId);
	if (!entry) throw new RangeError(`Unknown floor benchmark case ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
