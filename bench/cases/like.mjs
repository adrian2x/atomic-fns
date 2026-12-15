import { assertPredicate } from "../predicate-state.mjs";

function argumentsOf(_value) {
	// biome-ignore lint/complexity/noArguments: the arguments object is the fixture
	return arguments;
}

const fixtures = {
	"array-empty": [true, () => []],
	"array-dense": [true, (value) => [value, value + 1]],
	"array-sparse": [
		true,
		(value) => {
			const array = new Array(8);
			array[7] = value;
			return array;
		},
	],
	"typed-array": [true, (value) => Uint8Array.of(value)],
	"string-empty": [true, () => ""],
	string: [true, (value) => `item-${value}`],
	arguments: [true, argumentsOf],
	indexed: [true, (value) => ({ 0: value, length: 1 })],
	"length-only": [true, (value) => ({ length: value % 16 })],
	"length-max": [true, () => ({ length: Number.MAX_SAFE_INTEGER })],
	"length-negative": [false, () => ({ length: -1 })],
	"length-fractional": [false, () => ({ length: 1.5 })],
	"length-unsafe": [false, () => ({ length: 2 ** 53 })],
	"length-string": [false, (value) => ({ length: String(value) })],
	record: [false, (value) => ({ value })],
	set: [false, (value) => new Set([value])],
	function: [false, (value) => (index) => value + index],
	number: [false, (value) => value],
	null: [false, () => null],
	undefined: [false, () => undefined],
};

const mixed = Object.values(fixtures);
export const cases = [...Object.keys(fixtures), "mixed"].map((shape) => ({
	id: `like/isArrayLike/${shape}`,
	api: "isArrayLike",
	shape,
}));

export function makeCase({ shape }, { isArrayLike }) {
	if (shape !== "mixed" && !Object.hasOwn(fixtures, shape))
		throw new RangeError(`Unknown array-like shape: ${shape}`);
	if (typeof isArrayLike !== "function")
		throw new TypeError("Expected isArrayLike");

	const samples = shape === "mixed" ? mixed : [fixtures[shape]];
	const poolSize = shape === "mixed" ? samples.length : 16;
	const sampleAt = (seed, index) =>
		samples[((seed >>> 0) + index) % samples.length];
	return {
		prepare({ seed, offset, count }) {
			const pool = Array.from({ length: poolSize }, (_, i) => {
				const [, make] = sampleAt(seed, i);
				return make((seed + i) >>> 0);
			});
			return Array.from(
				{ length: count },
				(_, i) => pool[(offset + i) % poolSize],
			);
		},
		run: isArrayLike,
		validate(seed) {
			const offset = 13;
			const inputs = this.prepare({ seed, offset, count: poolSize });
			for (const [i, input] of inputs.entries()) {
				const [expected] = sampleAt(seed, offset + i);
				assertPredicate(
					this,
					input,
					expected,
					`${shape}, index ${i}`,
					shape,
					2,
				);
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find((candidate) => candidate.id === caseId);
	if (!entry) throw new RangeError(`Unknown array-like case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
