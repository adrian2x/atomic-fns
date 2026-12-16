import assert from "node:assert/strict";

export function createFrom(cases, makeCase) {
	return async function create({
		caseId,
		implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
	}) {
		return makeCase(
			cases.find((entry) => entry.id === caseId),
			await import(implementationUrl),
		);
	};
}

export function makeSeededCase(id, { input, expected, run, maxBatchSize }) {
	const at = (seed, index) => ((seed % input.length) + index) % input.length;
	return {
		maxBatchSize,
		prepare({ seed, offset, count }) {
			return Array.from(
				{ length: count },
				(_, index) => input[at(seed, offset + index)],
			);
		},
		run,
		validate(seed) {
			const offset = seed >>> 16;
			const values = this.prepare({ seed, offset, count: input.length });
			for (const [index, value] of values.entries()) {
				const message = `${id}, seed ${seed}, index ${offset + index}`;
				assert.deepEqual(
					this.run(value),
					expected[at(seed, offset + index)],
					message,
				);
			}
		},
	};
}

export function mix32(value) {
	value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
	value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
	return (value ^ (value >>> 16)) >>> 0;
}

export function wordAt(seed, index) {
	return mix32(seed + Math.imul(index, 0x9e3779b9));
}
