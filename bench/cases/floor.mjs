import assert from "node:assert/strict";

function row(api, shape, fields = {}) {
	return { id: `floor/${api}/${shape}`, api, shape, ...fields };
}

export const cases = [
	row("uuidv7", "single"),
	row("uuidv7", "burst", { operationsPerCall: 8 }),
];

function validationBatch(seed) {
	return { seed, offset: 13, count: 8 };
}

const UUID_V7 =
	/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function uuidCase({ operationsPerCall = 1 }, uuidv7) {
	const single = operationsPerCall === 1;
	let previous = "";
	return {
		prepare: ({ count }) => new Array(count).fill(undefined),
		run: single
			? () => uuidv7()
			: () => {
					const ids = new Array(operationsPerCall);
					for (let i = 0; i < ids.length; i++) ids[i] = uuidv7();
					return ids;
				},
		validate(seed) {
			for (const input of this.prepare(validationBatch(seed))) {
				const result = this.run(input);
				const ids = single ? [result] : result;
				assert.equal(ids.length, operationsPerCall);
				for (const id of ids) {
					assert.match(id, UUID_V7);
					assert.equal(id.length, 36);
					assert(previous < id, `UUIDv7 ${id} did not follow ${previous}`);
					previous = id;
				}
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
		case "uuidv7":
			return uuidCase(entry, operation);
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
