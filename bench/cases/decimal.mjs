import assert from "node:assert/strict";
import { inspect } from "node:util";

const LIMIT = 10_000;
const WIDE_WINDOW = 128;
const definitions = new Map();
export const cases = [];

function define(member, shape, fixture, options = {}) {
	const { invoke, prepare, ...metadata } = options;
	const operation =
		member === "Symbol.inspect.custom"
			? "inspect"
			: member.replaceAll(/[._]/g, "-");
	const id = `decimal/${operation}/${shape}`;
	const entry = { id, api: `Decimal.${member}`, ...metadata };
	cases.push(entry);
	definitions.set(id, { entry, member, fixture, invoke, prepare });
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

const errorTypes = { RangeError, TypeError };
const optionIndices = new Map([
	["divide", 2],
	["sqrt", 1],
	["toLocaleString", 2],
]);

function invocation(member, Decimal, arity) {
	if (member === "constructor") return ([value]) => new Decimal(value);
	if (member === "static.compare") return ([a, b]) => Decimal.compare(a, b);
	if (member.startsWith("static.")) {
		const getter = member.slice("static.".length);
		return () => Decimal[getter];
	}
	const method = member === "Symbol.inspect.custom" ? inspect.custom : member;
	if (arity === 1) return ([receiver]) => receiver[method]();
	if (arity === 2) return ([receiver, arg]) => receiver[method](arg);
	return ([receiver, first, second]) => receiver[method](first, second);
}

export function makeCase(entry, { Decimal }) {
	const definition = definitions.get(entry?.id);
	if (!definition) throw new RangeError(`Unknown Decimal case: ${entry?.id}`);
	const { member, fixture, invoke, prepare } = definition;
	const {
		decimalArgs = [],
		result,
		error,
		maxBatchSize,
		operationsPerCall,
	} = definition.entry;
	const ErrorType = errorTypes[error];
	const optionIndex = optionIndices.get(member);
	const fixtureAt = typeof fixture === "function" ? fixture : () => fixture;
	const materialize = prepare
		? prepare(Decimal)
		: (args) => {
				if (decimalArgs.length === 0) return args;
				const input = args.slice();
				for (const index of decimalArgs)
					input[index] = new Decimal(args[index]);
				return input;
			};
	const fixed =
		typeof fixture === "function" ? undefined : materialize(fixture[0]);
	const fixedOptions = fixed?.[optionIndex];
	const run = invoke
		? invoke(Decimal)
		: invocation(member, Decimal, fixtureAt(0)[0].length);
	return {
		maxBatchSize,
		operationsPerCall,
		prepare({ seed, offset, count }) {
			return Array.from({ length: count }, (_, i) => {
				if (!fixed) return materialize(fixtureAt((seed + offset + i) >>> 0)[0]);
				if (fixedOptions === null || typeof fixedOptions !== "object")
					return fixed;
				const input = fixed.slice();
				input[optionIndex] = { ...fixedOptions };
				return input;
			});
		},
		run: ErrorType
			? (input) => {
					try {
						run(input);
					} catch (caught) {
						if (!(caught instanceof ErrorType)) throw caught;
						return caught;
					}
					assert.fail(`Expected ${ErrorType.name} to be thrown`);
				}
			: run,
		validate(seed) {
			const offset = 17;
			const inputs = this.prepare({ seed, offset, count: 8 });
			for (const [i, input] of inputs.entries()) {
				const [, expected] = fixtureAt((seed + offset + i) >>> 0);
				const before = decimalArgs.map((index) => input[index].toPlainString());
				const locale =
					member === "toLocaleString" && Array.isArray(input[1])
						? input[1].slice()
						: undefined;
				const options = input[optionIndex];
				const snapshot =
					options !== null && typeof options === "object"
						? Object.getOwnPropertyDescriptors(options)
						: undefined;
				const optionsPrototype = snapshot && Object.getPrototypeOf(options);
				let actual = this.run(input);
				if (ErrorType) {
					assert.equal(Object.getPrototypeOf(actual), ErrorType.prototype);
				} else {
					if (result === "decimal") {
						assert.ok(actual instanceof Decimal);
						if (member !== "constructor") {
							assert.equal(
								Object.getPrototypeOf(actual),
								Object.getPrototypeOf(input[0]),
							);
						}
						for (const index of decimalArgs)
							assert.notEqual(actual, input[index]);
						actual = actual.toPlainString();
					}
					if (typeof expected === "function") expected(actual, input);
					else assert.deepEqual(actual, expected);
				}
				assert.deepEqual(
					decimalArgs.map((index) => input[index].toPlainString()),
					before,
				);
				if (locale) assert.deepEqual(input[1], locale);
				if (snapshot) {
					assert.equal(Object.getPrototypeOf(options), optionsPrototype);
					assert.deepEqual(Object.getOwnPropertyDescriptors(options), snapshot);
				}
			}
		},
	};
}

function mix(key) {
	const bits = Math.imul(key ^ (key >>> 16), 0x45d9f3b);
	return (bits ^ (bits >>> 16)) >>> 0;
}

function magnitude(key) {
	return 1000 + (mix(key) % 9000);
}

function signed(key) {
	return key & 1 ? -magnitude(key) : magnitude(key);
}

function plain(coefficient, places) {
	const sign = coefficient < 0n ? "-" : "";
	const digits = String(coefficient < 0n ? -coefficient : coefficient);
	if (places <= 0) return sign + digits + "0".repeat(-places);
	const padded = digits.padStart(places + 1, "0");
	return `${sign}${padded.slice(0, -places)}.${padded.slice(-places)}`;
}

function exact(coefficient, places = 0) {
	if (coefficient === 0n) return "0";
	const text = plain(coefficient, places);
	return places > 0 ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
}

function halfEven(numerator, denominator) {
	const quotient = numerator / denominator;
	const twiceRemainder = 2n * (numerator % denominator);
	const up =
		twiceRemainder > denominator ||
		(twiceRemainder === denominator && quotient % 2n !== 0n);
	return up ? quotient + 1n : quotient;
}

function decimal(member, shape, fixture, options = {}) {
	define(member, shape, fixture, {
		decimalArgs: [0],
		result: "decimal",
		...options,
	});
}

function error(member, shape, args, name = "RangeError", options = {}) {
	define(
		member,
		shape,
		typeof args === "function" ? (key) => [args(key)] : [args],
		{
			decimalArgs:
				member === "constructor" || member.startsWith("static.") ? [] : [0],
			error: name,
			...options,
		},
	);
}

for (const getter of ["MAX_DIGITS", "MAX_EXPONENT", "MAX_PRECISION"]) {
	define(`static.${getter}`, "limit", [[], LIMIT]);
}

for (const [shape, fixture] of [
	["compact-string", (key) => [[`${signed(key)}.1250`], `${signed(key)}.125`]],
	[
		"scientific-string",
		(key) => [
			[`  +.${magnitude(key)}1E+2  `],
			exact(BigInt(`${magnitude(key)}1`), 3),
		],
	],
	[
		"fractional-number",
		(key) => [[signed(key) / 8], exact(BigInt(signed(key)) * 125n, 3)],
	],
	[
		"bigint",
		(key) => {
			const value =
				(10n ** 35n + BigInt(magnitude(key))) * (key & 1 ? -1n : 1n);
			return [[value], String(value)];
		},
	],
	["decimal-copy", (key) => [[`${signed(key)}.125`], `${signed(key)}.125`]],
	["signed-zero", [["-0.00"], "0"]],
	["max-digits", [["7".repeat(LIMIT)], "7".repeat(LIMIT)]],
	["max-exponent", [[`1e${LIMIT}`], `1${"0".repeat(LIMIT)}`]],
]) {
	decimal("constructor", shape, fixture, {
		decimalArgs: shape === "decimal-copy" ? [0] : [],
		...(shape.startsWith("max-") && { maxBatchSize: WIDE_WINDOW }),
	});
}

error("constructor", "invalid-string", (key) => [
	["", "1.2.3", "0x10", "1e", "1_000", "Infinity", "3,5", "NaN"][key % 8],
]);
error("constructor", "nonfinite-number", (key) => [
	[NaN, Infinity, -Infinity][key % 3],
]);
error(
	"constructor",
	"unsupported-type",
	(key) => [
		[null, undefined, true, Symbol.for("decimal"), {}, [], () => 1, Object(1)][
			key % 8
		],
	],
	"TypeError",
);
error("constructor", "digit-overflow", ["9".repeat(LIMIT + 1)], "RangeError", {
	maxBatchSize: WIDE_WINDOW,
});
error("constructor", "exponent-overflow", (key) => [
	`1e${key & 1 ? "-" : "+"}${LIMIT + 1 + (key % 10)}`,
]);
error(
	"constructor",
	"input-too-long",
	[`${" ".repeat(3 * LIMIT + 32)}1`],
	"RangeError",
	{ maxBatchSize: WIDE_WINDOW },
);

const arithmetic = {
	add: (a, b, places) => exact(a + b, places),
	subtract: (a, b, places) => exact(a - b, places),
	multiply: (a, b, places) => exact(a * b, places * 2),
	remainder: (a, b, places) => exact(a % b, places),
};
for (const [member, expected] of Object.entries(arithmetic)) {
	decimal(member, "compact-integers", (key) => {
		const a = signed(key);
		const b = signed(key + 3);
		return [[String(a), b], expected(BigInt(a), BigInt(b), 0)];
	});
	decimal(
		member,
		"exact-cents",
		(key) => {
			const a = BigInt(signed(key));
			const b = BigInt(signed(key + 2));
			return [[plain(a, 2), plain(b, 2)], expected(a, b, 2)];
		},
		{ decimalArgs: [0, 1] },
	);
	decimal(member, "large-mixed-scale", (key) => {
		const a = 123456789012345678901234567890123456n + BigInt(signed(key));
		const b = BigInt(signed(key + 3)) * 10n ** 9n;
		return [[plain(a, 13), exact(b, 13)], expected(a, b, 13)];
	});
	decimal(member, "zero", (key) => {
		const n = BigInt(signed(key));
		const [a, b] = member !== "remainder" && key & 2 ? [n, 0n] : [0n, n];
		return [[String(a), b], expected(a, b, 0)];
	});
}
error("add", "result-digit-overflow", ["1e10000", 1]);
error("subtract", "result-digit-overflow", ["1e10000", -1]);
error("multiply", "exponent-overflow", ["1e5000", "1e5001"], "RangeError", {
	decimalArgs: [0, 1],
});

for (const [member, apply] of [
	["negate", (n) => -n],
	["abs", (n) => (n < 0n ? -n : n)],
]) {
	decimal(member, "signed-fraction", (key) => {
		const n = BigInt(signed(key));
		return [[plain(n, 3)], exact(apply(n), 3)];
	});
	decimal(member, "zero", [["0"], "0"]);
	decimal(member, "extreme", [["-1e9999"], `1${"0".repeat(9999)}`], {
		maxBatchSize: WIDE_WINDOW,
	});
}

const comparisons = {
	compare: (order) => order,
	"static.compare": (order) => order,
	equals: (order) => order === 0,
	lessThan: (order) => order < 0,
	lessThanOrEqual: (order) => order <= 0,
	greaterThan: (order) => order > 0,
	greaterThanOrEqual: (order) => order >= 0,
};
for (const [member, expected] of Object.entries(comparisons)) {
	const rawArgs = member === "static.compare" ? [] : [0];
	define(
		member,
		"compact",
		(key) => {
			const n = signed(key);
			const order = (key % 3) - 1;
			return [[`${n}.2500`, `${n - order}.25`], expected(order)];
		},
		{ decimalArgs: rawArgs },
	);
	define(
		member,
		"wide-mixed-scale",
		(key) => {
			const n = 123456789012345678901234567890123456n + BigInt(signed(key));
			const order = (key % 3) - 1;
			return [
				[plain(n * 100n, 7), plain(n * 100n - BigInt(order), 7)],
				expected(order),
			];
		},
		{ decimalArgs: [0, 1] },
	);
	define(
		member,
		"extreme-and-zero",
		(key) => {
			const [left, right, order] = [
				["1e-9999", "1e9999", -1],
				["-1e-9999", "-1e9999", 1],
				["0", "-0", 0],
				["0", "1e-9999", -1],
			][key % 4];
			return [[left, right], expected(order)];
		},
		{ decimalArgs: [0, 1] },
	);
}

const tieSteps = {
	ceil: [1, 0, 1, 0],
	floor: [0, 1, 0, 1],
	expand: [1, 1, 1, 1],
	trunc: [0, 0, 0, 0],
	halfCeil: [1, 0, 1, 0],
	halfFloor: [0, 1, 0, 1],
	halfExpand: [1, 1, 1, 1],
	halfTrunc: [0, 0, 0, 0],
	halfEven: [0, 0, 1, 1],
};

function roundingSample(key, steps, nearest, nonTie, signed = true) {
	const index = signed ? key % 4 : (key % 2) * 2;
	const n = BigInt(10 + 2 * (mix(key) % 40) + (index >> 1));
	const sign = index % 2 === 0 ? 1n : -1n;
	const above = signed ? (key >>> 2) & 1 : (key >>> 1) & 1;
	const fraction = nonTie ? (above ? 6n : 4n) : 5n;
	const step = nonTie && nearest ? above : steps[index];
	return [sign * (10n * n + fraction), sign * (n + BigInt(step))];
}

for (const [roundingMode, steps] of Object.entries(tieSteps)) {
	const nearest = roundingMode.startsWith("half");
	for (const nonTie of [false, true]) {
		const shape = `${nonTie ? "non-ties" : "ties"}-${roundingMode}`;
		const sample = (key, signed) =>
			roundingSample(key, steps, nearest, nonTie, signed);
		decimal(
			"round",
			shape,
			(key) => {
				const [value, rounded] = sample(key);
				return [[plain(value, 3), 2, roundingMode], exact(rounded, 2)];
			},
			{ roundingMode, digits: 2 },
		);
		define(
			"toFixed",
			shape,
			(key) => {
				const [value, rounded] = sample(key);
				return [[plain(value, 3), 2, roundingMode], plain(rounded, 2)];
			},
			{ decimalArgs: [0], roundingMode, digits: 2 },
		);
		decimal(
			"divide",
			shape,
			(key) => {
				const [value, rounded] = sample(key);
				const operands = nonTie
					? [String(value), 1000]
					: [String(value / 5n), 200];
				return [
					[...operands, { precision: 2, roundingMode }],
					exact(rounded, 2),
				];
			},
			{ roundingMode, precision: 2 },
		);
		decimal(
			"sqrt",
			shape,
			(key) => {
				const [value, rounded] = sample(key, false);
				return [
					[plain(value ** 2n, 6), { precision: 2, roundingMode }],
					exact(rounded, 2),
				];
			},
			{ roundingMode, precision: 2 },
		);
	}
}

decimal("round", "default-digits", (key) => {
	const fractions = [".4", ".5", ".6"];
	const n = BigInt(magnitude(key));
	const fraction = key % 3;
	const up = fraction === 2 || (fraction === 1 && n % 2n === 1n);
	return [[`${n}${fractions[fraction]}`], String(up ? n + 1n : n)];
});
decimal(
	"round",
	"negative-digits-carry",
	(key) => {
		const n = BigInt(magnitude(key)) * 1000n;
		return [[String(n + 995n), -1], String(n + 1000n)];
	},
	{ digits: -1 },
);
decimal(
	"round",
	"already-exact",
	(key) => [[`${signed(key)}.25`, 4], `${signed(key)}.25`],
	{ digits: 4 },
);

decimal("divide", "exact", (key) => {
	const a = BigInt(signed(key));
	return [[String(a), 8], exact(a * 125n, 3)];
});
decimal("divide", "recurring-default", (key) => {
	const index = key % 4;
	const sign = index & 1 ? "-" : "";
	const [n, digits] =
		index & 2 ? [2, `${"6".repeat(33)}7`] : [1, "3".repeat(34)];
	return [[`${sign}${n}`, 3], `${sign}0.${digits}`];
});
decimal("divide", "zero", [["-0", 3], "0"]);
decimal("sqrt", "perfect-square", (key) => {
	const root = BigInt(magnitude(key));
	return [[plain(root ** 2n, 4)], exact(root, 2)];
});
decimal(
	"sqrt",
	"irrational-default",
	(key) =>
		[
			[["2"], "1.414213562373095048801688724209698"],
			[["3"], "1.732050807568877293527446341505872"],
		][key % 2],
);
decimal("sqrt", "zero", [["-0"], "0"]);

for (const member of ["divide", "remainder"]) {
	error(member, "zero-divisor", (key) => [
		String(signed(key)),
		key & 1 ? "-0.00" : 0n,
	]);
}
error("sqrt", "negative", (key) => [`-${magnitude(key)}.125`]);
error("divide", "result-exponent-overflow", ["1e-9990", 3]);
for (const member of ["divide", "sqrt"]) {
	const args = member === "divide" ? ["2", 3] : ["2"];
	error(member, "invalid-options-type", [...args, null], "TypeError");
	error(
		member,
		"invalid-precision-type",
		[...args, { precision: "2" }],
		"TypeError",
	);
	error(member, "precision-out-of-range", (key) => [
		...args,
		{ precision: key & 1 ? 0 : LIMIT + 1 },
	]);
	error(member, "invalid-rounding-mode", [
		...args,
		{ roundingMode: "nearest" },
	]);
	error(
		member,
		"invalid-rounding-type",
		[...args, { roundingMode: 1 }],
		"TypeError",
	);
}
for (const member of ["round", "toFixed"]) {
	error(member, "digits-out-of-range", (key) => [
		"1.25",
		key & 1 ? LIMIT + 1 : -LIMIT - 1,
	]);
	error(member, "invalid-digits-type", ["1.25", "2"], "TypeError");
	error(member, "invalid-rounding-mode", ["1.25", 2, "nearest"]);
	error(member, "invalid-rounding-type", ["1.25", 2, 1], "TypeError");
}
error("toFixed", "negative-digits", ["1.25", -1]);
error("compare", "invalid-operand", ["1", "abc"]);
error(
	"static.compare",
	"invalid-operand-type",
	["1", Symbol.for("decimal")],
	"TypeError",
);

const formatting = {
	toString: (text) => text,
	toPlainString: (text) => text,
	toJSON: (text) => text,
	"Symbol.inspect.custom": (text) => `Decimal { ${text} }`,
};
for (const [member, format] of Object.entries(formatting)) {
	define(
		member,
		"compact",
		(key) => {
			const text = `${signed(key)}.125`;
			return [[`${text}00`], format(text)];
		},
		{ decimalArgs: [0] },
	);
	define(
		member,
		"wide-coefficient",
		[["7".repeat(LIMIT)], format("7".repeat(LIMIT))],
		{
			decimalArgs: [0],
			maxBatchSize: WIDE_WINDOW,
		},
	);
	define(
		member,
		"extreme-exponent",
		(key) => {
			const value = key & 1 ? "-1e9999" : "1e-9999";
			const text =
				member === "toPlainString"
					? key & 1
						? `-1${"0".repeat(9999)}`
						: `0.${"0".repeat(9998)}1`
					: key & 1
						? "-1e+9999"
						: "1e-9999";
			return [[value], format(text)];
		},
		{ decimalArgs: [0], maxBatchSize: WIDE_WINDOW },
	);
}
define(
	"toString",
	"notation-boundary",
	(key) =>
		[
			[["1e64"], `1${"0".repeat(64)}`],
			[["1e65"], "1e+65"],
			[["1e-65"], `0.${"0".repeat(64)}1`],
			[["1e-66"], "1e-66"],
		][key % 4],
	{ decimalArgs: [0] },
);

define(
	"toFixed",
	"default-half-expand",
	(key) => {
		const n = magnitude(key);
		const sign = key & 1 ? "-" : "";
		return [[`${sign}${n}.5`], `${sign}${n + 1}`];
	},
	{ decimalArgs: [0] },
);
define("toFixed", "round-to-negative-zero", [["-0.004", 2], "-0.00"], {
	decimalArgs: [0],
	digits: 2,
});
define(
	"toFixed",
	"pad-maximum-digits",
	[["1.25", LIMIT], `1.25${"0".repeat(LIMIT - 2)}`],
	{
		decimalArgs: [0],
		digits: LIMIT,
		maxBatchSize: WIDE_WINDOW,
	},
);
define(
	"toLocaleString",
	"en-us-currency",
	(key) => {
		const n = String(magnitude(key));
		const sign = key & 1 ? "-" : "";
		return [
			[`${sign}${n}.125`, "en-US", { style: "currency", currency: "USD" }],
			`${sign}$${n[0]},${n.slice(1)}.13`,
		];
	},
	{ decimalArgs: [0] },
);
define(
	"toLocaleString",
	"de-de-exact",
	[
		["12345678901234567.25", "de-DE", { maximumFractionDigits: 2 }],
		"12.345.678.901.234.567,25",
	],
	{
		decimalArgs: [0],
	},
);
error("toLocaleString", "outside-number-range", (key) => [
	key & 1 ? "1e400" : "1e-400",
	"en-US",
]);
error("toLocaleString", "invalid-locale", ["1", "en_US"]);
error("toLocaleString", "invalid-locale-type", ["1", [1]], "TypeError");
error("toLocaleString", "invalid-option", ["1", "en-US", { style: "money" }]);

define(
	"toNumber",
	"fractional",
	(key) => [[plain(BigInt(signed(key)), 3)], signed(key) / 1000],
	{ decimalArgs: [0] },
);
define(
	"toNumber",
	"nearest-double",
	(key) =>
		[
			[["9007199254740993"], 9007199254740992],
			[["9007199254740995"], 9007199254740996],
		][key % 2],
	{ decimalArgs: [0] },
);
define(
	"toNumber",
	"overflow-and-underflow",
	(key) =>
		[
			[["1e400"], Infinity],
			[["-1e400"], -Infinity],
			[["1e-400"], 0],
			[["-1e-400"], -0],
		][key % 4],
	{ decimalArgs: [0] },
);
define(
	"toBigInt",
	"integer",
	(key) => [[`${signed(key)}e+32`], BigInt(signed(key)) * 10n ** 32n],
	{ decimalArgs: [0] },
);
define("toBigInt", "extreme-exponent", [[`1e${LIMIT}`], 10n ** BigInt(LIMIT)], {
	decimalArgs: [0],
	maxBatchSize: WIDE_WINDOW,
});
error("toBigInt", "fractional", (key) => [`${signed(key)}.25`]);
error(
	"valueOf",
	"implicit-coercion",
	(key) => [String(signed(key))],
	"TypeError",
);

const parserShapes = {
	digits: (n) => `${"1".repeat(n)}x`,
	"leading-dot": (n) => `.${"1".repeat(n - 1)}x`,
	"signed-digits": (n) => `-${"1".repeat(n - 1)}x`,
	"trailing-dot": (n) => `${"1".repeat(n - 2)}.x`,
	"bad-exponent": (n) => `${"1".repeat(n - 2)}ex`,
	spaces: (n) => `${" ".repeat(n)}x`,
	"padded-digit": (n) =>
		`${" ".repeat(Math.floor(n / 2))}1${" ".repeat(Math.ceil(n / 2) - 2)}x`,
};
for (const [shape, text] of Object.entries(parserShapes)) {
	for (const [size, length] of [
		["small", 3753],
		["large", 30031],
	]) {
		const value = text(length);
		error("constructor", `phase1-${shape}-${size}`, [value], "RangeError", {
			length: value.length,
			maxBatchSize: WIDE_WINDOW,
		});
	}
}

for (const [shape, exponent, base] of [
	["odd-bigint-small", 131_072n, 2n],
	["odd-bigint-large", 2_097_152n, 2n],
	["trailing-zeros-small", 262_144n, 10n],
	["trailing-zeros-large", 1_048_576n, 10n],
]) {
	let value;
	error(
		"constructor",
		`phase1-${shape}`,
		() => {
			value ??= base === 2n ? (1n << exponent) + 1n : 10n ** exponent;
			return [value];
		},
		"RangeError",
		{ maxBatchSize: WIDE_WINDOW },
	);
}

decimal(
	"add",
	"phase1-wide-scale",
	[["1e-9999", 1], `1.${"0".repeat(9998)}1`],
	{ maxBatchSize: WIDE_WINDOW },
);
const totalAdds = 1400;
decimal("add", "phase1-running-totals", [[0], `7${"0".repeat(9982)}.0000007`], {
	workload: "running-total",
	operationsPerCall: totalAdds,
	maxBatchSize: 16,
	invoke:
		() =>
		([initial]) => {
			let total = initial;
			for (let i = 0; i < totalAdds; i++)
				total = total.add(i % 2 ? "1e-9" : "1e9980");
			return total;
		},
});

const ledgerStart = "12345.67";
const ledgerOperand = "12.34";
const longInput = "123456789".repeat(16);
decimal("constructor", "phase1-compact-parse", [[ledgerStart], ledgerStart], {
	decimalArgs: [],
});
decimal("constructor", "phase1-144-digit-parse", [[longInput], longInput], {
	decimalArgs: [],
});
for (const [member, expected] of [
	["add", "12358.01"],
	["multiply", "152345.5678"],
	["divide", exact(halfEven(1234567n * 10n ** 30n, 1234n), 30)],
]) {
	decimal(
		member,
		"phase1-compact-ledger",
		[[ledgerStart, ledgerOperand], expected],
		{ decimalArgs: [0, 1] },
	);
}
define("toString", "phase1-compact-ledger", [[ledgerStart], ledgerStart], {
	decimalArgs: [0],
});

const priceCount = 256;
const prices = Array.from({ length: priceCount }, (_, i) =>
	plain(123451n + 100n * BigInt(i), 2),
);
const pricesTotal = 1234567n + 256n * 123451n + 100n * ((255n * 256n) / 2n);
decimal(
	"add",
	"phase1-price-sum",
	[
		[ledgerStart, prices],
		(text, [, inputs]) => {
			assert.equal(text, exact(pricesTotal, 2));
			assert.deepEqual(
				inputs.map((price) => price.toPlainString()),
				prices,
			);
		},
	],
	{
		workload: "price-sum",
		size: priceCount,
		operationsPerCall: priceCount,
		maxBatchSize: WIDE_WINDOW,
		prepare:
			(Decimal) =>
			([start, items]) => [
				new Decimal(start),
				items.map((item) => new Decimal(item)),
			],
		invoke:
			() =>
			([start, items]) =>
				items.reduce((total, item) => total.add(item), start),
	},
);

function uint64Boundary(key) {
	return 2n ** 64n + BigInt((key % 3) - 1);
}
for (const [exponent, order] of [
	[19, 1],
	[20, -1],
]) {
	define(
		"compare",
		`phase1-uint64-boundary-${exponent}`,
		(key) => [[uint64Boundary(key), 10n ** BigInt(exponent)], order],
		{
			decimalArgs: [0],
		},
	);
}
decimal("divide", "phase1-uint64-boundary", (key) => [
	[-uint64Boundary(key), uint64Boundary(key)],
	"-1",
]);

const tinyExponent = "1e-9999";
const largeExponent = "1e9999";
const sortInputs = Array.from({ length: 200 }, (_, i) =>
	i % 2 ? tinyExponent : largeExponent,
);
define(
	"static.compare",
	"phase1-extreme-sort",
	[
		[sortInputs],
		(sorted, [input]) => {
			assert.notEqual(sorted, input);
			assert.deepEqual(
				sorted.map((number) => number.toString()),
				[...Array(100).fill(tinyExponent), ...Array(100).fill("1e+9999")],
			);
			assert.deepEqual(
				input.map((number) => number.toString()),
				sortInputs.map((text) => (text === largeExponent ? "1e+9999" : text)),
			);
		},
	],
	{
		workload: "sort",
		size: 200,
		maxBatchSize: WIDE_WINDOW,
		prepare:
			(Decimal) =>
			([values]) => [values.map((value) => new Decimal(value))],
		invoke:
			(Decimal) =>
			([values]) =>
				values.toSorted(Decimal.compare),
	},
);

define(
	"compare",
	"phase1-wide-coefficient",
	[[`1${"9".repeat(9999)}`, `2${"9".repeat(9999)}`], -1],
	{
		decimalArgs: [0, 1],
		maxBatchSize: WIDE_WINDOW,
	},
);
const largeFactor = "7".repeat(5000);
decimal(
	"multiply",
	"phase1-5000-digit",
	[[largeFactor, largeFactor], String(BigInt(largeFactor) ** 2n)],
	{
		decimalArgs: [0, 1],
		maxBatchSize: WIDE_WINDOW,
	},
);

let fibonacci;
decimal(
	"divide",
	"phase1-10000-digit-coprime",
	() => {
		if (!fibonacci) {
			const threshold = 10n ** 9999n;
			let [previous, current] = [0n, 1n];
			while (current < threshold)
				[previous, current] = [current, previous + current];
			fibonacci = [current, previous];
		}
		return [fibonacci, "1.618033988749894848204586834365638"];
	},
	{ decimalArgs: [0, 1], maxBatchSize: WIDE_WINDOW },
);

function precision500(key) {
	const n = (key % 97) + 1;
	const whole = Math.floor(n / 3);
	const places = whole === 0 ? 500 : 500 - String(whole).length;
	return [
		[n, 3, { precision: 500 }],
		exact((BigInt(n) * 10n ** BigInt(places) + 1n) / 3n, places),
	];
}

decimal("divide", "phase1-precision-500", precision500, { precision: 500 });
define("divide", "phase1-precision-500-formatted", precision500, {
	workload: "formatted-division",
	operationsPerCall: 3,
	precision: 500,
	invoke:
		(Decimal) =>
		([n, divisor, options]) =>
			new Decimal(n).divide(divisor, options).toString(),
});
decimal(
	"divide",
	"phase1-precision-10000",
	[[1, 3, { precision: LIMIT }], `0.${"3".repeat(LIMIT)}`],
	{
		precision: LIMIT,
		maxBatchSize: WIDE_WINDOW,
	},
);

decimal(
	"sqrt",
	"phase1-extreme-exponent",
	[["1e10000"], `1${"0".repeat(5000)}`],
	{ maxBatchSize: WIDE_WINDOW },
);
define(
	"sqrt",
	"phase1-precision-10000",
	[
		["2e10000", { precision: LIMIT, roundingMode: "trunc" }],
		(text) => {
			assert.match(text, /^[1-9]\d{5000}\.\d{4999}$/);
			const root = BigInt(text.replace(".", ""));
			const radicand = 2n * 10n ** 19998n;
			assert.ok(root ** 2n <= radicand && (root + 1n) ** 2n > radicand);
		},
	],
	{
		decimalArgs: [0],
		result: "decimal",
		precision: LIMIT,
		roundingMode: "trunc",
		maxBatchSize: WIDE_WINDOW,
	},
);

define(
	"sqrt",
	"phase1-mixed-default-precision",
	(key) => [
		[`${key % 997}.125`],
		(text) => {
			// (i + .125 + .875) * 1.25 / 3 = 5 * (i + 1) / 12, before rounding.
			const numerator = 5n * BigInt((key % 997) + 1);
			const whole = numerator / 12n;
			const dividePlaces = whole === 0n ? 34 : 34 - String(whole).length;
			const rounded = halfEven(numerator * 10n ** BigInt(dividePlaces), 12n);
			const rootPlaces =
				whole === 0n ? 34 : 33 - Math.floor((String(whole).length - 1) / 2);
			assert.match(text, /^(?:0|[1-9]\d*)(?:\.\d*[1-9])?$/);
			const [integer, fraction = ""] = text.split(".");
			assert.ok(fraction.length <= rootPlaces);
			const root = BigInt(integer + fraction.padEnd(rootPlaces, "0"));
			const square =
				4n * rounded * 10n ** BigInt(2 * rootPlaces - dividePlaces);
			const lower = (2n * root - 1n) ** 2n;
			const upper = (2n * root + 1n) ** 2n;
			assert.ok(
				(lower < square && square < upper) ||
					(root % 2n === 0n && (lower === square || upper === square)),
			);
		},
	],
	{
		workload: "mixed-arithmetic",
		operationsPerCall: 6,
		invoke:
			(Decimal) =>
			([text]) =>
				new Decimal(text)
					.add("0.875")
					.multiply("1.25")
					.divide(3)
					.sqrt()
					.toString(),
	},
);
