import assert from "node:assert/strict";

const inspectKey = "nodejs.util.inspect.custom";
const inspect = Symbol.for(inspectKey);
const definitions = new Map();

function addCase(operation, shape, rows, result = "value") {
	const id = `currency/${operation}/${shape}`;
	let member = operation;
	if (operation === "static-compare") member = "static.compare";
	if (operation === "inspect") member = "Symbol.inspect.custom";
	const entry = { id, api: `Currency.${member}`, shape, result };
	if (operation === "inspect") entry.symbolKey = inspectKey;
	definitions.set(id, { entry, operation, rows });
}

const decimal = (amount, exact = String(amount)) => ({
	kind: "decimal",
	amount,
	exact,
});
const money = (amount, unit, exact = amount?.exact ?? String(amount)) => ({
	kind: "currency",
	amount,
	unit,
	exact,
});

addCase(
	"constructor",
	"number",
	[
		[[0.1, "usd"], "0.1"],
		[[-125.5, "eUr"], "-125.5"],
		[[-0, "JPY"], "0"],
	],
	"currency",
);
addCase(
	"constructor",
	"string",
	[
		[["12.500", "uSd"], "12.5"],
		[["-0.000", "EUR"], "0"],
		[["-1.25e2", "IQD"], "-125"],
	],
	"currency",
);
addCase(
	"constructor",
	"large-string",
	[
		[
			["9007199254740993.50000000000000001", "CHF"],
			"9007199254740993.50000000000000001",
		],
		[["-9999999999999999.99", "EUR"], "-9999999999999999.99"],
	],
	"currency",
);
addCase(
	"constructor",
	"bigint",
	[
		[[9007199254740993n, "jpy"], "9007199254740993"],
		[[-50n, "GBP"], "-50"],
		[[0n, "USD"], "0"],
	],
	"currency",
);
addCase(
	"constructor",
	"decimal",
	[
		[[decimal("19.990", "19.99"), "usd"], "19.99"],
		[[decimal("-0.125"), "IQD"], "-0.125"],
		[[decimal(0), "JPY"], "0"],
	],
	"currency",
);
addCase(
	"constructor",
	"invalid-code",
	[[[1, "US"]], [["1.25", "EURO"]], [[0n, "JP1"]]],
	"RangeError",
);
addCase(
	"constructor",
	"non-string-code",
	[[[1, 840]], [[2, undefined]], [[0, ["USD"]]]],
	"TypeError",
);
addCase(
	"constructor",
	"invalid-amount",
	[[["1.25 USD", "USD"]], [[Infinity, "EUR"]], [[NaN, "JPY"]]],
	"RangeError",
);
addCase(
	"constructor",
	"unsupported-amount-type",
	[[[false, "USD"]], [[null, "EUR"]], [[undefined, "JPY"]]],
	"TypeError",
);

const balances = [
	money(decimal("12.500", "12.5"), "usd"),
	money(decimal("-0.125"), "IQD"),
	money(decimal(0), "jpy"),
	money(decimal("9007199254740993.5"), "CHF"),
];
addCase(
	"amount",
	"stored-decimal",
	balances.map((value) => [[value], value.exact]),
	"decimal",
);
addCase(
	"currency",
	"normalized-code",
	balances.map((value) => [[value], value.unit.toUpperCase()]),
);

const arithmetic = [
	[
		"compact",
		[
			[[money("0.1", "USD"), money("0.2", "usd")], "0.3", "-0.1"],
			[[money("-9.5", "EUR"), money("9.5", "EUR")], "0", "-19"],
			[[money("20", "JPY"), money("-32", "JPY")], "-12", "52"],
		],
	],
	[
		"zero-operand",
		[
			[[money("0", "JPY"), money("-32", "JPY")], "-32", "32"],
			[[money("1", "IQD"), money("0", "IQD")], "1", "1"],
			[[money("-0.125", "EUR"), money("0", "EUR")], "-0.125", "-0.125"],
		],
	],
	[
		"large-mixed-scale",
		[
			[
				[money("9999999999999999.99", "CHF"), money("0.01", "CHF")],
				"10000000000000000",
				"9999999999999999.98",
			],
			[
				[money("9007199254740993", "USD"), money("0.00000000000000001", "USD")],
				"9007199254740993.00000000000000001",
				"9007199254740992.99999999999999999",
			],
			[
				[money("-123456789012345678901", "IQD"), money("-0.125", "IQD")],
				"-123456789012345678901.125",
				"-123456789012345678900.875",
			],
		],
	],
];
for (const [shape, rows] of arithmetic) {
	addCase(
		"add",
		shape,
		rows.map(([args, sum]) => [args, sum]),
		"currency",
	);
	addCase(
		"subtract",
		shape,
		rows.map(([args, , difference]) => [args, difference]),
		"currency",
	);
}

addCase(
	"multiply",
	"compact",
	[
		[[money("19.99", "USD"), 3n], "59.97"],
		[[money("-5", "EUR"), "0.125"], "-0.625"],
		[[money("67", "JPY"), 0], "0"],
		[[money("1.234", "IQD"), decimal(1)], "1.234"],
	],
	"currency",
);
addCase(
	"multiply",
	"large-mixed-scale",
	[
		[[money("9007199254740993", "JPY"), 2], "18014398509481986"],
		[
			[money("-12345678901234567890.5", "CHF"), "0.002"],
			"-24691357802469135.781",
		],
	],
	"currency",
);
addCase(
	"multiply",
	"currency-factor",
	[
		[[money("3", "USD"), money("2", "USD")]],
		[[money("0.01", "CHF"), money("0", "EUR")]],
	],
	"TypeError",
);

addCase(
	"divide",
	"exact",
	[
		[[money("10", "USD"), 8n], "1.25"],
		[[money("-9007199254740993", "CHF"), "2"], "-4503599627370496.5"],
	],
	"currency",
);
addCase(
	"divide",
	"zero-dividend",
	[
		[[money("0", "JPY"), 2], "0"],
		[[money("0", "EUR"), "-0.125"], "0"],
	],
	"currency",
);
addCase(
	"divide",
	"recurring-default",
	[
		[[money("1", "USD"), 3], `0.${"3".repeat(34)}`],
		[[money("-10", "EUR"), "3"], `-3.${"3".repeat(33)}`],
		[[money("2", "IQD"), decimal(3)], `0.${"6".repeat(33)}7`],
	],
	"currency",
);
addCase(
	"divide",
	"precision-and-rounding",
	[
		[[money("1.30", "USD", "1.3"), 2, { precision: 1 }], "0.6"],
		[
			[money("2", "IQD"), decimal(3), { precision: 2, roundingMode: "trunc" }],
			"0.66",
		],
		[
			[money("-10", "EUR"), "3", { precision: 4, roundingMode: "floor" }],
			"-3.334",
		],
		[
			[
				money("19.998", "CHF"),
				2n,
				{ precision: 3, roundingMode: "halfExpand" },
			],
			"10",
		],
	],
	"currency",
);
addCase(
	"divide",
	"zero-divisor",
	[
		[[money("1", "USD"), 0]],
		[[money("0", "JPY"), "-0.0"]],
		[[money("-5", "EUR"), 0n]],
	],
	"RangeError",
);
addCase(
	"divide",
	"currency-divisor",
	[
		[[money("1", "USD"), money("2", "USD")]],
		[[money("5", "EUR"), money("2", "JPY")]],
	],
	"TypeError",
);
addCase(
	"divide",
	"non-object-options",
	[[[money("1", "USD"), 3, null]], [[money("2", "JPY"), 3, 4]]],
	"TypeError",
);
addCase(
	"divide",
	"invalid-option-member-type",
	[
		[[money("2", "EUR"), 3, { precision: "4" }]],
		[[money("4", "IQD"), 3, { roundingMode: 1 }]],
	],
	"TypeError",
);
addCase(
	"divide",
	"invalid-options-value",
	[
		[[money("1", "USD"), 3, { precision: 0 }]],
		[[money("2", "EUR"), 3, { precision: 1.5 }]],
		[[money("4", "IQD"), 3, { roundingMode: "halfUp" }]],
	],
	"RangeError",
);

addCase(
	"negate",
	"signs",
	[
		[[money("5", "USD")], "-5"],
		[[money("-0.125", "EUR")], "0.125"],
		[[money("0", "JPY")], "0"],
		[[money("-9007199254740993", "CHF")], "9007199254740993"],
	],
	"currency",
);
addCase(
	"abs",
	"negative",
	[
		[[money("-0.125", "EUR")], "0.125"],
		[[money("-9007199254740993", "CHF")], "9007199254740993"],
	],
	"currency",
);
addCase(
	"abs",
	"nonnegative",
	[
		[[money("5", "USD")], "5"],
		[[money("0", "JPY")], "0"],
	],
	"currency",
);

addCase(
	"round",
	"minor-units",
	[
		[[money("2.665", "USD")], "2.66"],
		[[money("-0.005", "USD")], "0"],
		[[money("1234.5", "JPY")], "1234"],
		[[money("1.2345", "IQD")], "1.234"],
		[[money("1.23455", "CLF")], "1.2346"],
	],
	"currency",
);
addCase(
	"round",
	"already-rounded",
	[
		[[money("3.45", "USD")], "3.45"],
		[[money("-12", "JPY")], "-12"],
		[[money("0", "IQD")], "0"],
	],
	"currency",
);
addCase(
	"round",
	"explicit-precision-and-mode",
	[
		[[money("2.665", "USD"), undefined, "halfExpand"], "2.67"],
		[[money("1.235", "XAU"), 2, undefined], "1.24"],
		[[money("1250", "JPY"), -2, "halfFloor"], "1200"],
		[[money("-1250", "JPY"), -2, "halfCeil"], "-1200"],
		[[money("9.995", "CHF"), 2, "halfTrunc"], "9.99"],
		[[money("-9.991", "EUR"), 2, "floor"], "-10"],
		[[money("-9.999", "EUR"), 2, "ceil"], "-9.99"],
		[[money("-9.999", "EUR"), 2, "expand"], "-10"],
		[[money("9.999", "EUR"), 2, "trunc"], "9.99"],
	],
	"currency",
);
addCase(
	"round",
	"no-minor-units",
	[[[money("1", "XAU")]], [[money("2.5", "XXX")]], [[money("-0.125", "ZZZ")]]],
	"RangeError",
);
addCase(
	"round",
	"invalid-options-type",
	[[[money("1", "USD"), null, undefined]], [[money("2", "EUR"), 2, false]]],
	"TypeError",
);
addCase(
	"round",
	"invalid-options-value",
	[
		[[money("1", "USD"), 10_001, undefined]],
		[[money("2", "EUR"), 1.5, undefined]],
		[[money("2", "JPY"), 0, "halfUp"]],
	],
	"RangeError",
);

const ordered = [
	[[money("0", "JPY"), money("1", "JPY")], -1],
	[[money("-2.5", "EUR"), money("-2.500", "eur", "-2.5")], 0],
	[[money("0.125", "IQD"), money("0", "IQD")], 1],
];
const orderedLarge = [
	[[money("9007199254740993", "USD"), money("9007199254740994", "USD")], -1],
	[
		[
			money("9007199254740993", "CHF"),
			money("9007199254740993.00", "chf", "9007199254740993"),
		],
		0,
	],
	[
		[
			money("-9007199254740992", "EUR"),
			money("-9007199254740992.00001", "EUR"),
		],
		1,
	],
];
const crossUnit = [
	[[money("1.25", "USD"), money("1.25", "EUR")]],
	[[money("20", "JPY"), money("-0.125", "IQD")]],
	[[money("0", "CHF"), money("0", "USD")]],
];
const nonCurrency = [
	[[money("1.25", "USD"), decimal("1.25")]],
	[[money("0", "JPY"), 0]],
	[[money("-5", "EUR"), null]],
];

for (const [operation, expected] of [
	["compare", (order) => order],
	["static-compare", (order) => order],
	["equals", (order) => order === 0],
	["lessThan", (order) => order < 0],
	["lessThanOrEqual", (order) => order <= 0],
	["greaterThan", (order) => order > 0],
	["greaterThanOrEqual", (order) => order >= 0],
]) {
	addCase(
		operation,
		"same-unit",
		ordered.map(([args, order]) => [args, expected(order)]),
	);
	addCase(
		operation,
		"same-unit-large",
		orderedLarge.map(([args, order]) => [args, expected(order)]),
	);
}
for (const operation of [
	"add",
	"subtract",
	"compare",
	"static-compare",
	"lessThan",
	"lessThanOrEqual",
	"greaterThan",
	"greaterThanOrEqual",
]) {
	addCase(operation, "cross-unit", crossUnit, "RangeError");
	addCase(operation, "non-currency", nonCurrency, "TypeError");
}
addCase(
	"static-compare",
	"non-currency-left",
	nonCurrency.map(([[a, b]]) => [[b, a]]),
	"TypeError",
);
addCase(
	"equals",
	"cross-unit",
	crossUnit.map(([args]) => [args, false]),
);
addCase(
	"equals",
	"non-currency",
	nonCurrency.map(([args]) => [args, false]),
);

const localeDefaults = [
	[[money("0.125", "USD"), "en-US"], "$0.125"],
	[[money("1234.5", "EUR"), "de-DE"], "1.234,50\u00a0€"],
	[[money("1234", "JPY"), "ja-JP"], "￥1,234"],
	[[money("0", "GBP"), "en-GB"], "£0.00"],
];
const localeExact = [
	[
		[money("12345678901234567.25", "USD"), "en-US"],
		"$12,345,678,901,234,567.25",
	],
	[
		[money("1.123456789012345678905", "USD"), "en-US"],
		"$1.12345678901234567891",
	],
	[
		[money("-1.123456789012345678905", "EUR"), "de-DE"],
		"-1,12345678901234567891\u00a0€",
	],
];
const localePrecision = [
	[[money("0.125", "USD"), "en-US", { maximumFractionDigits: 2 }], "$0.13"],
	[
		[
			money("2.665", "EUR"),
			"de-DE",
			{ maximumFractionDigits: 2, roundingMode: "halfEven" },
		],
		"2,66\u00a0€",
	],
	[[money("1.25", "GBP"), "en-GB", { minimumFractionDigits: 3 }], "£1.250"],
	[
		[
			money("1234.5678", "USD"),
			["en-US", "de-DE"],
			{ maximumSignificantDigits: 3 },
		],
		"$1,230",
	],
	[[money("1.03", "CHF"), "en-US", { roundingIncrement: 5 }], "CHF\u00a01.05"],
];
const localeDisplay = [
	[[money("-5", "USD"), "en-US", { currencySign: "accounting" }], "($5.00)"],
	[[money("1234567", "GBP"), "en-GB", { notation: "compact" }], "£1.2m"],
	[
		[money("5", "USD"), "en-US", { currencyDisplay: "name" }],
		"5.00 US dollars",
	],
	[
		[
			money("5", "USD"),
			"en-US",
			{ style: "decimal", currency: "EUR", currencyDisplay: "code" },
		],
		"USD\u00a05.00",
	],
];
for (const operation of ["format", "toLocaleString"]) {
	addCase(operation, "locales", localeDefaults);
	addCase(operation, "exact-and-cap", localeExact);
	for (const [index, shape] of [
		"maximum-fraction",
		"round-half-even",
		"minimum-fraction",
		"significant-digits",
		"rounding-increment",
		"accounting",
		"compact",
		"display-name",
		"display-code",
	].entries()) {
		addCase(operation, shape, [[...localePrecision, ...localeDisplay][index]]);
	}
	addCase(
		operation,
		"out-of-number-range",
		[[[money("1e+309", "USD"), "en-US"]], [[money("-1e-400", "EUR"), "de-DE"]]],
		"RangeError",
	);
	addCase(
		operation,
		"invalid-locale",
		[[[money("0", "JPY"), "ja_JP"]], [[money("1", "USD"), "en_US"]]],
		"RangeError",
	);
	addCase(
		operation,
		"invalid-rounding-option",
		[
			[[money("1", "USD"), "en-US", { roundingMode: "halfUp" }]],
			[[money("2", "EUR"), "de-DE", { maximumFractionDigits: -1 }]],
		],
		"RangeError",
	);
}

const strings = balances.map((value) => [
	[value],
	`${value.exact} ${value.unit.toUpperCase()}`,
]);
addCase("toString", "canonical", strings);
addCase("toJSON", "canonical", strings);
addCase(
	"inspect",
	"custom",
	strings.map(([args, value]) => [args, `Currency { ${value} }`]),
);
addCase(
	"valueOf",
	"reject-coercion",
	balances.map((value) => [[value]]),
	"TypeError",
);

export const cases = Array.from(definitions.values(), ({ entry }) => entry);

function selectRun(Currency, operation, arity) {
	switch (operation) {
		case "constructor":
			return (input) => new Currency(input[0], input[1]);
		case "amount":
			return (value) => value.amount;
		case "currency":
			return (value) => value.currency;
		case "static-compare":
			return (input) => Currency.compare(input[0], input[1]);
		case "inspect":
			return (value) => value[inspect]();
	}
	switch (arity) {
		case 1:
			return (value) => value[operation]();
		case 2:
			return (input) => input[0][operation](input[1]);
		case 3:
			return (input) => input[0][operation](input[1], input[2]);
		default:
			throw new RangeError(`Unsupported fixture arity: ${arity}`);
	}
}

function expectThrow(run, ErrorClass) {
	return (input) => {
		try {
			run(input);
		} catch (error) {
			if (error?.constructor !== ErrorClass) throw error;
			return error;
		}
		throw new Error(`Expected ${ErrorClass.name} from Currency`);
	};
}

function rowAt(rows, seed, index) {
	const block = Math.floor(index / rows.length);
	const rotation = Math.imul((seed + block) >>> 0, 0x9e3779b1) >>> 0;
	return rows[((index % rows.length) + rotation) % rows.length];
}

export function makeCase(entry, { Currency, Decimal }) {
	const definition = definitions.get(entry?.id);
	if (!definition) throw new RangeError(`Unknown Currency case: ${entry?.id}`);
	const { operation, rows } = definition;
	const { result } = definition.entry;
	const arity = rows[0][0].length;
	const ErrorClass = { TypeError, RangeError }[result];
	const invoke = selectRun(Currency, operation, arity);
	const run = ErrorClass ? expectThrow(invoke, ErrorClass) : invoke;

	function makeOperand(spec) {
		if (spec?.kind === "decimal") return new Decimal(spec.amount);
		if (spec?.kind === "currency") {
			return new Currency(makeOperand(spec.amount), spec.unit);
		}
		if (Array.isArray(spec)) return spec.slice();
		if (spec && typeof spec === "object") return { ...spec };
		return spec;
	}

	function checkMoney(value, exact, unit) {
		assert.ok(value instanceof Currency);
		assert.ok(value.amount instanceof Decimal);
		assert.equal(value.amount.toString(), exact);
		assert.equal(value.currency, unit.toUpperCase());
	}

	return {
		maxBatchSize: 1024,
		prepare({ seed, offset, count }) {
			return Array.from({ length: count }, (_, i) => {
				const [specs] = rowAt(rows, seed, offset + i);
				return arity === 1 ? makeOperand(specs[0]) : specs.map(makeOperand);
			});
		},
		run,
		validate(seed) {
			const offset = rows.length * (seed % 31);
			const inputs = this.prepare({ seed, offset, count: rows.length });
			for (const [index, input] of inputs.entries()) {
				const [specs, expected] = rowAt(rows, seed, offset + index);
				const operands = arity === 1 ? [input] : input;
				const amounts = operands.map((value) =>
					value instanceof Currency ? value.amount : undefined,
				);
				if (operation === "valueOf")
					assert.equal(typeof input.valueOf, "function");
				const output = this.run(input);
				if (ErrorClass) {
					assert.ok(Error.isError(output));
					assert.equal(output.constructor, ErrorClass);
				} else if (result === "currency") {
					const constructing = operation === "constructor";
					const unit = constructing ? specs[1] : specs[0].unit;
					const results = new Set(operands);
					const decimals = new Set([...amounts, ...operands]);
					for (let i = 0; i < 3; i++) {
						const value = i === 0 ? output : this.run(input);
						checkMoney(value, expected, unit);
						assert.equal(Object.getPrototypeOf(value), Currency.prototype);
						assert.ok(!results.has(value));
						results.add(value);
						if (constructing && input[0] instanceof Decimal) {
							assert.equal(value.amount, input[0]);
						} else {
							assert.equal(
								Object.getPrototypeOf(value.amount),
								Decimal.prototype,
							);
							assert.ok(!decimals.has(value.amount));
							decimals.add(value.amount);
						}
					}
				} else if (result === "decimal") {
					assert.equal(output, amounts[0]);
					assert.equal(output.toString(), expected);
				} else {
					assert.equal(output, expected);
				}
				for (const [i, spec] of specs.entries()) {
					if (spec?.kind === "currency") {
						checkMoney(operands[i], spec.exact, spec.unit);
						assert.equal(operands[i].amount, amounts[i]);
					} else if (spec?.kind === "decimal") {
						assert.equal(operands[i].toString(), spec.exact);
					} else {
						assert.deepEqual(operands[i], spec);
					}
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
		cases.find((entry) => entry.id === caseId),
		await import(implementationUrl),
	);
}
