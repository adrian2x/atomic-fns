import assert from "node:assert/strict";

const priceCount = 256;
const prices = Array.from({ length: priceCount }, (_, index) => {
	const cents = 1234567n + 123451n + 100n * BigInt(index);
	return cents;
});
const pricesTotal = prices.reduce((total, cents) => total + cents, 0n);

function centsText(cents) {
	const sign = cents < 0n ? "-" : "";
	const digits = (cents < 0n ? -cents : cents).toString().padStart(3, "0");
	return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

const priceTexts = prices.map(centsText);

export const cases = [
	{
		id: "decimal/parse/ledger",
		api: "parse",
		build: () => ({
			input: ["12345.67", "-0.05", "1000000.00", "3.14159"],
			run: (Decimal, value) => new Decimal(value).toString(),
			expected: ["12345.67", "-0.05", "1000000", "3.14159"],
		}),
	},
	{
		id: "decimal/add/ledger",
		api: "add",
		build: (Decimal) => ({
			input: [[new Decimal("12345.67"), "12.34"]],
			run: (_, [left, right]) => left.add(right).toString(),
			expected: ["12358.01"],
		}),
	},
	{
		id: "decimal/subtract/ledger",
		api: "subtract",
		build: (Decimal) => ({
			input: [[new Decimal("12345.67"), "12.34"]],
			run: (_, [left, right]) => left.subtract(right).toString(),
			expected: ["12333.33"],
		}),
	},
	{
		id: "decimal/multiply/price-quantity",
		api: "multiply",
		build: (Decimal) => ({
			input: [[new Decimal("19.99"), 3]],
			run: (_, [left, right]) => left.multiply(right).toString(),
			expected: ["59.97"],
		}),
	},
	{
		id: "decimal/divide/default",
		api: "divide",
		build: (Decimal) => ({
			input: [[new Decimal(1), 3]],
			run: (_, [left, right]) => left.divide(right).toString(),
			expected: [`0.${"3".repeat(34)}`],
		}),
	},
	{
		id: "decimal/divide/options",
		api: "divide",
		build: (Decimal) => ({
			input: [[new Decimal(2), 3]],
			run: (_, [left, right]) =>
				left.divide(right, { precision: 3, roundingMode: "trunc" }).toString(),
			expected: ["0.666"],
		}),
	},
	{
		id: "decimal/abs/ledger",
		api: "abs",
		build: (Decimal) => ({
			input: [new Decimal("-12345.67"), new Decimal("12345.67")],
			run: (_, value) => value.abs().toString(),
			expected: ["12345.67", "12345.67"],
		}),
	},
	{
		id: "decimal/round/half-even",
		api: "round",
		build: (Decimal) => ({
			input: [
				new Decimal("2.675"),
				new Decimal("2.665"),
				new Decimal("12345.67"),
			],
			run: (_, value) => value.round(2).toString(),
			expected: ["2.68", "2.66", "12345.67"],
		}),
	},
	{
		id: "decimal/toFixed/half-expand",
		api: "toFixed",
		build: (Decimal) => ({
			input: [
				new Decimal("2.665"),
				new Decimal("1234.5"),
				new Decimal("-12345.67"),
			],
			run: (_, value) => value.toFixed(2),
			expected: ["2.67", "1234.50", "-12345.67"],
		}),
	},
	{
		id: "decimal/compare/static",
		api: "compare",
		build: () => ({
			input: [
				["1.10", "1.1"],
				["-2", "1"],
				["10", "9.99"],
			],
			run: (Decimal, [left, right]) => Decimal.compare(left, right),
			expected: [0, -1, 1],
		}),
	},
	{
		id: "decimal/sum/prices",
		api: "sum",
		build: () => ({
			input: [priceTexts],
			run: (Decimal, values) =>
				values
					.reduce((total, value) => total.add(value), new Decimal(0))
					.toString(),
			expected: [centsText(pricesTotal)],
		}),
	},
	{
		id: "decimal/toJSON/raw",
		api: "toJSON",
		build: (Decimal) => ({
			input: [{ total: new Decimal("12345.67"), fee: new Decimal("-0.05") }],
			run: (_, record) => JSON.stringify(record),
			expected: ['{"total":"12345.67","fee":"-0.05"}'],
		}),
	},
	{
		id: "decimal/sqrt/options",
		api: "sqrt",
		build: (Decimal) => ({
			input: [new Decimal(2)],
			run: (_, value) => value.sqrt({ precision: 10 }).toString(),
			expected: ["1.414213562"],
		}),
	},
];

export function makeCase(entry, { Decimal }) {
	if (entry === undefined)
		throw new RangeError("Unknown decimal benchmark case");
	if (typeof Decimal !== "function")
		throw new TypeError(`Missing Decimal export for ${entry.id}`);
	const { input, run, expected } = entry.build(Decimal);
	const at = (seed, index) => ((seed % input.length) + index) % input.length;
	return {
		maxBatchSize: entry.id === "decimal/sum/prices" ? 64 : 4096,
		prepare({ seed, offset, count }) {
			return Array.from(
				{ length: count },
				(_, index) => input[at(seed, offset + index)],
			);
		},
		run: (value) => run(Decimal, value),
		validate(seed) {
			const offset = seed >>> 16;
			const values = this.prepare({ seed, offset, count: input.length });
			for (const [index, value] of values.entries()) {
				const message = `${entry.id}, seed ${seed}, index ${offset + index}`;
				assert.deepEqual(
					this.run(value),
					expected[at(seed, offset + index)],
					message,
				);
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
