import { deepStrictEqual, strictEqual } from "node:assert";

const filters = {
	"filter-small": 16,
	"filter-medium": 256,
	"filter-large": 4096,
	"filter-nested": 256,
	"filter-unordered-tags": 256,
};

export const cases = [
	"construct",
	"reuse-hit",
	"reuse-miss",
	...Object.keys(filters),
].map((shape) => ({ id: `matches/matches/${shape}`, api: "matches", shape }));

function fixture(shape, team, size) {
	let source = { active: true, team };
	let row = (id, hit) => ({ id, active: true, team: hit ? team : team + 1 });
	if (shape === "filter-nested") {
		source = { profile: Object.freeze({ team }) };
		row = (id, hit) => ({
			id,
			profile: { team: hit ? team : team + 1, active: true },
		});
	} else if (shape === "filter-unordered-tags") {
		const tag = `team-${team}`;
		source = { tags: Object.freeze([tag, "public"]) };
		row = (id, hit) => ({
			id,
			tags: ["public", "local", hit ? tag : "guest"],
		});
	}
	const targets = [];
	const expected = [];
	for (let i = 0; i < (size ?? 16); i++) {
		const hit = size ? (i * 7 + team) % 13 < 5 : i % 2 === 0;
		targets.push(row(i, hit));
		if (hit) expected.push(i);
	}
	return { source: Object.freeze(source), targets, expected };
}

export function makeCase({ shape }, { matches }) {
	if (!cases.some((entry) => entry.shape === shape))
		throw new RangeError(`Unknown matches shape: ${shape}`);
	if (typeof matches !== "function") throw new TypeError("Expected matches");

	const size = filters[shape];
	const construct = shape === "construct";
	const hit = shape === "reuse-hit";
	const poolSize = size ? 4 : 16;
	const sample = (seed, i) => fixture(shape, (seed + i) >>> 0, size);

	function runFilter({ targets, source }) {
		return targets.filter(matches(source));
	}

	function runCall({ predicate, target }) {
		return predicate(target);
	}

	return {
		// Limit retained filter results to at most 65,536 rows per window.
		maxBatchSize: size ? 65536 / size : 4096,
		prepare({ seed, offset, count }) {
			const pool = Array.from({ length: poolSize }, (_, i) => {
				const input = sample(seed, i);
				if (construct) return input.source;
				if (size) return input;
				const { source, targets } = input;
				const predicate = matches(source);
				return targets
					.filter((target) => (target.id % 2 === 0) === hit)
					.map((target) => ({ predicate, target, source }));
			});
			return Array.from({ length: count }, (_, i) => {
				const index = offset + i;
				const item = pool[index % poolSize];
				if (construct || size) return item;
				return item[Math.floor(index / poolSize) % item.length];
			});
		},
		run: construct ? matches : size ? runFilter : runCall,
		validate(seed) {
			const offset = poolSize - 1;
			const inputs = this.prepare({ seed, offset, count: poolSize });
			const originals = inputs.map((input) => input.targets?.slice());
			const outputs = inputs.map((input) => this.run(input));
			for (const [i, input] of inputs.entries()) {
				const index = offset + i;
				const { source, targets, expected } = sample(seed, index % poolSize);
				const output = outputs[i];
				if (size) {
					for (let pass = 0; pass < 2; pass++) {
						const result = pass === 0 ? output : this.run(input);
						strictEqual(result.length, expected.length);
						for (const [j, id] of expected.entries())
							strictEqual(result[j], originals[i][id]);
						deepStrictEqual(input.targets, targets);
					}
				} else {
					const before = structuredClone(targets);
					for (const [id, target] of targets.entries()) {
						const result = construct
							? output(target)
							: this.run({ ...input, target });
						strictEqual(result, expected.includes(id));
					}
					deepStrictEqual(targets, before);
					if (!construct) {
						strictEqual(output, hit);
						strictEqual(this.run(input), hit);
						const id = 2 * Math.floor(index / poolSize) + Number(!hit);
						deepStrictEqual(input.target, targets[id]);
					}
				}
				deepStrictEqual(construct ? input : input.source, source);
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find((candidate) => candidate.id === caseId);
	if (!entry) throw new RangeError(`Unknown matches case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
