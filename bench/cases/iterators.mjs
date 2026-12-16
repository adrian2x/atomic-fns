import assert from "node:assert/strict";

// Node 26.15.0 ships none of Iterator.prototype.includes, Iterator.prototype.chunks or
// Iterator.zip, so expectations come from the plain references below. Builds without the lazy
// export (npm 2.1.0 and the stack parent) run the unchanged eager control on the same input.
// Lazy chunks and zip rows are materialized with toArray, so each side returns the same arrays.
// Both includes sides consume a fresh array iterator. The chunks and zip controls are not
// equivalent: eager `chunk` slices and eager `zip` indexes the arrays, skipping the iterator
// protocol the lazy exports pay, and `zip` only pads to the longest input, hence longest mode.
// Compare the control rows as a floor, not a like-for-like regression gate.
const lazyExport = {
	includes: "iteratorIncludes",
	chunks: "iteratorChunks",
	zip: "iteratorZip",
};
const eagerControl = { includes: "includes", chunks: "chunk", zip: "zip" };

function row(api, shape, details) {
	return { id: `iterators/${api}/${shape}`, api, shape, ...details };
}

export const cases = [
	row("includes", "early-hit-16", { length: 16, position: "early" }),
	row("includes", "late-hit-1024", { length: 1024, position: "late" }),
	row("includes", "miss-1024", { length: 1024, position: "missing" }),
	row("includes", "nan-hit-256", { length: 256, position: "nan" }),
	row("chunks", "small-tail", { length: 8, width: 3 }),
	row("chunks", "medium-narrow", { length: 128, width: 2 }),
	row("chunks", "large-wide", { length: 4096, width: 256 }),
	row("zip", "pairs-equal-64", { lengths: [64, 64] }),
	row("zip", "records-uneven-256", { lengths: [256, 200, 256] }),
	row("zip", "pairs-large-4096", { lengths: [4096, 4096] }),
];

function random(seed, offset) {
	let state = (seed ^ Math.imul(offset + 1, 0x9e3779b1)) >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let mixed = Math.imul(state ^ (state >>> 15), state | 1);
		mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
		return (mixed ^ (mixed >>> 14)) >>> 0;
	};
}

function numbers(length, draw) {
	return Array.from({ length }, () => draw() % 100_000);
}

function includesInput(entry, draw) {
	const items = numbers(entry.length, draw);
	const needle = 100_000 + (draw() % 1000);
	switch (entry.position) {
		case "early":
			items[draw() % Math.min(4, entry.length)] = needle;
			return { items, needle };
		case "late":
			items[entry.length - 1 - (draw() % 4)] = needle;
			return { items, needle };
		case "nan":
			items[entry.length - 1 - (draw() % 16)] = NaN;
			return { items, needle: NaN };
		default:
			return { items, needle };
	}
}

function zipInput(entry, draw) {
	return entry.lengths.map((length, column) =>
		column === 1
			? Array.from({ length }, () => `k${draw() % 4096}`)
			: numbers(length, draw),
	);
}

function referenceIncludes(items, needle) {
	for (const item of items) {
		if (item === needle || (item !== item && needle !== needle)) return true;
	}
	return false;
}

function referenceChunks(items, width) {
	const blocks = [];
	for (let start = 0; start < items.length; start += width) {
		blocks.push(items.slice(start, start + width));
	}
	return blocks;
}

function referenceZipLongest(columns) {
	let length = 0;
	for (const column of columns) length = Math.max(length, column.length);
	const rows = [];
	for (let i = 0; i < length; i++)
		rows.push(columns.map((column) => column[i]));
	return rows;
}

const lazyRuns = {
	includes: (operation, { items, needle }) => operation(items.values(), needle),
	chunks: (operation, { items, width }) =>
		operation(items.values(), width).toArray(),
	zip: (operation, { columns }) =>
		operation(columns, { mode: "longest" }).toArray(),
};

const eagerRuns = {
	includes: (operation, { items, needle }) => operation(items.values(), needle),
	chunks: (operation, { items, width }) => operation(items, width),
	zip: (operation, { columns }) => operation(...columns),
};

function expectedFor(entry, input) {
	switch (entry.api) {
		case "includes":
			return referenceIncludes(input.items, input.needle);
		case "chunks":
			return referenceChunks(input.items, input.width);
		default:
			return referenceZipLongest(input.columns);
	}
}

function bytesPerCall(entry) {
	switch (entry.api) {
		case "includes":
			return entry.length * 16 + 256;
		case "chunks":
			return entry.length * 24 + Math.ceil(entry.length / entry.width) * 64;
		default: {
			const rows = Math.max(...entry.lengths);
			return rows * (entry.lengths.length * 24 + 64) + rows * 32;
		}
	}
}

export function makeCase(entry, apiObject) {
	if (!entry) throw new RangeError("Unknown iterators benchmark case");
	const lazy = apiObject[lazyExport[entry.api]];
	const name =
		typeof lazy === "function"
			? lazyExport[entry.api]
			: eagerControl[entry.api];
	const operation = apiObject[name];
	if (typeof operation !== "function") {
		throw new TypeError(`Missing iterators benchmark operation: ${name}`);
	}
	const call = (typeof lazy === "function" ? lazyRuns : eagerRuns)[entry.api];

	function makeInput(draw) {
		switch (entry.api) {
			case "includes":
				return includesInput(entry, draw);
			case "chunks":
				return { items: numbers(entry.length, draw), width: entry.width };
			default:
				return { columns: zipInput(entry, draw) };
		}
	}

	return {
		operation: name,
		maxBatchSize: Math.min(
			4096,
			Math.floor((4 * 1024 ** 2) / Math.max(128, bytesPerCall(entry))),
		),
		prepare({ seed, offset, count }) {
			return Array.from({ length: count }, (_, i) =>
				makeInput(random(seed, offset + i)),
			);
		},
		run: (input) => call(operation, input),
		after(inputs, outputs, { seed, offset }) {
			if (offset !== 0) return;
			const [input] = this.prepare({ seed, offset, count: 1 });
			assert.deepEqual(inputs[0], input);
			assert.deepEqual(outputs[0], expectedFor(entry, input));
		},
		validate(seed) {
			for (const input of this.prepare({ seed, offset: 7, count: 3 })) {
				const snapshot = structuredClone(input);
				const result = this.run(input);
				assert.deepEqual(input, snapshot);
				assert.deepEqual(result, expectedFor(entry, input));
				if (entry.api === "includes") {
					assert.equal(result, entry.position !== "missing");
				} else {
					assert.equal(new Set(result).size, result.length);
				}
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	return makeCase(
		cases.find(({ id }) => id === caseId),
		await import(implementationUrl),
	);
}
