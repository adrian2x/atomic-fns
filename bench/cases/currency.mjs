import assert from "node:assert/strict";

export const cases = [
	{
		id: "currency/construct/usd",
		api: "construct",
		build: () => ({
			input: [
				["12.50", "usd"],
				["1234.5", "EUR"],
			],
			run: (Currency, [amount, code]) => new Currency(amount, code).toString(),
			expected: ["12.5 USD", "1234.5 EUR"],
		}),
	},
	{
		id: "currency/add/usd",
		api: "add",
		build: (Currency) => ({
			input: [[new Currency("0.1", "USD"), new Currency("0.2", "USD")]],
			run: (_, [left, right]) => left.add(right).toString(),
			expected: ["0.3 USD"],
		}),
	},
	{
		id: "currency/multiply/price-quantity",
		api: "multiply",
		build: (Currency) => ({
			input: [[new Currency("19.99", "USD"), 3]],
			run: (_, [price, quantity]) => price.multiply(quantity).toString(),
			expected: ["59.97 USD"],
		}),
	},
	{
		id: "currency/divide-round/split",
		api: "divide-round",
		build: (Currency) => ({
			input: [[new Currency(10, "USD"), 3]],
			run: (_, [total, parts]) => total.divide(parts).round().toString(),
			expected: ["3.33 USD"],
		}),
	},
	{
		id: "currency/round/minor-units",
		api: "round",
		build: (Currency) => ({
			input: [
				[new Currency("2.675", "USD"), undefined],
				[new Currency("1234.5", "JPY"), undefined],
				[new Currency("2.665", "USD"), "halfExpand"],
			],
			run: (_, [amount, mode]) => amount.round(undefined, mode).toString(),
			expected: ["2.68 USD", "1234 JPY", "2.67 USD"],
		}),
	},
	{
		id: "currency/compare/sort",
		api: "compare",
		build: (Currency) => ({
			input: [["5", "2", "3.5", "2.00"].map((v) => new Currency(v, "EUR"))],
			run: (_, list) =>
				list
					.toSorted(Currency.compare)
					.map((amount) => amount.toString())
					.join(","),
			expected: ["2 EUR,2 EUR,3.5 EUR,5 EUR"],
		}),
	},
	{
		id: "currency/format/en-US",
		api: "format",
		build: (Currency) => ({
			input: [new Currency("59.97", "USD"), new Currency("1234.5", "USD")],
			run: (_, amount) => amount.format("en-US"),
			expected: ["$59.97", "$1,234.50"],
		}),
	},
	{
		id: "currency/format/de-DE",
		api: "format",
		build: (Currency) => ({
			input: [new Currency("1234.5", "EUR")],
			run: (_, amount) => amount.format("de-DE"),
			expected: ["1.234,50 €"],
		}),
	},
	{
		id: "currency/toJSON/raw",
		api: "toJSON",
		build: (Currency) => ({
			input: [
				{
					price: new Currency("19.99", "USD"),
					fee: new Currency("0.5", "USD"),
				},
			],
			run: (_, record) => JSON.stringify(record),
			expected: ['{"price":"19.99 USD","fee":"0.5 USD"}'],
		}),
	},
];

export function makeCase(entry, { Currency }) {
	if (entry === undefined)
		throw new RangeError("Unknown currency benchmark case");
	if (typeof Currency !== "function")
		throw new TypeError(`Missing Currency export for ${entry.id}`);
	const { input, run, expected } = entry.build(Currency);
	const at = (seed, index) => ((seed % input.length) + index) % input.length;
	return {
		maxBatchSize: 4096,
		prepare({ seed, offset, count }) {
			return Array.from(
				{ length: count },
				(_, index) => input[at(seed, offset + index)],
			);
		},
		run: (value) => run(Currency, value),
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
