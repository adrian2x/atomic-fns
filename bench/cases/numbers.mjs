import assert from "node:assert/strict";

const sizes = [8, 128, 4096];

function meanEntry(shape, input, size, error) {
	return {
		id: `numbers/mean/${shape}-${input}-${size}`,
		api: "mean",
		shape,
		input,
		size,
		...(error && { error }),
	};
}

function bytesEntry(shape, options, error) {
	return {
		id: `numbers/formatBytes/${shape}`,
		api: "formatBytes",
		shape,
		...(options && { options }),
		...(error && { error }),
	};
}

function sumEntry(shape, input, size, error) {
	return {
		id: `numbers/sum/${shape}-${input}-${size}`,
		api: "sum",
		shape,
		input,
		size,
		...(error && { error }),
	};
}

function preciseEntry(shape, size) {
	return {
		id: `numbers/sumPrecise/${shape}-${size}`,
		api: "sumPrecise",
		shape,
		input: "array",
		size,
		candidateOnly: true,
	};
}

function roundEntry(api, shape, digits) {
	return { id: `numbers/${api}/${shape}`, api, shape, digits };
}

export const cases = [
	...sizes.flatMap((size) => [
		sumEntry("ordinary", "array", size),
		sumEntry("ordinary", "generator", size),
		sumEntry("ordinary", "float64", size),
		sumEntry("cancellation", "array", size),
	]),
	sumEntry("ordinary", "set", 128),
	sumEntry("empty", "array", 0),
	sumEntry("non-number", "array", 8, "TypeError"),
	sumEntry("non-iterable", "scalar", 0, "TypeError"),
	...[8, 128, 4096].flatMap((size) => [
		preciseEntry("ordinary", size),
		preciseEntry("cancellation", size),
		preciseEntry("decimal-fractions", size),
	]),
	preciseEntry("empty", 0),
	preciseEntry("negative-zero", 4),
	preciseEntry("overflow-recovers", 3),
	roundEntry("round", "cents", 2),
	roundEntry("round", "integers", 0),
	roundEntry("round", "hundreds", -2),
	roundEntry("floor", "cents", 2),
	roundEntry("ceil", "cents", 2),
	roundEntry("round", "invalid-digits", 0.5),
	...sizes.flatMap((size) => [
		meanEntry("ordinary", "array", size),
		meanEntry("ordinary", "generator", size),
		meanEntry("ordinary", "float64", size),
		meanEntry("overflow", "array", size),
		meanEntry("cancellation", "array", size),
		meanEntry("subnormal", "array", size),
	]),
	meanEntry("ordinary", "set", 128),
	meanEntry("ordinary", "array", 1),
	meanEntry("empty", "array", 0),
	meanEntry("normal-tie", "array", 2),
	meanEntry("subnormal-underflow", "array", 2),
	meanEntry("signed-zero", "array", 1),
	meanEntry("mixed-extremes", "array", 9),
	meanEntry("infinity", "array", 8),
	meanEntry("opposite-infinities", "array", 8),
	meanEntry("nan", "array", 8),
	meanEntry("holes", "array", 8, "TypeError"),
	meanEntry("non-number-after-infinity", "generator", 8, "TypeError"),
	meanEntry("non-iterable", "scalar", 0, "TypeError"),
	bytesEntry("si-scales"),
	bytesEntry("iec-scales", { binary: true }),
	bytesEntry("si-thresholds"),
	bytesEntry("iec-thresholds", { binary: true }),
	bytesEntry("fractional-bytes"),
	bytesEntry("si-de-tag", { binary: false, locale: "de-DE" }),
	bytesEntry("iec-fr-list", {
		binary: true,
		locale: ["zz-ZZ", "fr-FR", "en-US"],
	}),
	bytesEntry("si-ar-object", { locale: "ar-EG", localeObject: true }),
	bytesEntry("non-finite", undefined, "RangeError"),
	bytesEntry("non-number", undefined, "TypeError"),
	bytesEntry("invalid-locale", { locale: "" }, "RangeError"),
];

function mix(value) {
	value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
	value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
	return (value ^ (value >>> 16)) >>> 0;
}

function prepareBatch(seed, offset, count, inputAt) {
	const inputs = [];
	for (let i = 0; i < count; i++) inputs.push(inputAt(seed, offset + i));
	return inputs;
}

function* generate(values, completed, index) {
	yield* values;
	completed?.add(index);
}

function meanFixture({ shape, input, size }, seed, index, completed) {
	const word = mix(seed + index);
	const center = (word % 1023) - 511;
	const sign = word & 1 ? -1 : 1;
	const tiny = Number.MIN_VALUE;
	const max = Number.MAX_VALUE;
	const lower = word % 16;
	const even = lower + (lower % 2);
	let values;
	let expected;

	switch (shape) {
		case "ordinary": {
			const stride = (word >>> 16) | 1;
			const bump = size === 1 ? 0 : 1 + (word % 7);
			values = [];
			for (let i = 0; i < size; i++) {
				const position = (i * stride + word) & (size - 1);
				const value = 2 * position - (size - 1) + center;
				values.push((value + (position === size - 1 ? bump : 0)) / 8);
			}
			expected = (center + bump / size) / 8;
			break;
		}
		case "overflow":
			values = new Array(size).fill(sign * max);
			expected = sign * max;
			break;
		case "cancellation": {
			const huge = 2 ** (100 + (word % 900));
			const small = center / 8;
			values = [];
			for (let i = 0; i < size; i += 4) {
				values.push(sign * huge, small, -sign * huge, small);
			}
			expected = small / 2;
			break;
		}
		case "subnormal":
			values = [];
			for (let i = 0; i < size; i += 2) {
				values.push(lower * tiny, (lower + 1) * tiny);
			}
			expected = even * tiny;
			break;
		case "mixed-extremes":
			values = [
				sign * max,
				sign * max,
				-sign * max,
				-sign * max,
				sign * tiny,
				sign * tiny,
				sign * tiny,
				sign * tiny,
				sign * tiny,
			];
			expected = sign * tiny;
			break;
		case "normal-tie":
			values = [1 + lower * Number.EPSILON, 1 + (lower + 1) * Number.EPSILON];
			expected = 1 + even * Number.EPSILON;
			break;
		case "subnormal-underflow":
			values = word & 1 ? [-tiny, 0] : [0, -tiny];
			expected = -0;
			break;
		case "signed-zero":
			values = [-0];
			expected = 0;
			break;
		case "empty":
			values = [];
			expected = NaN;
			break;
		case "infinity":
		case "opposite-infinities":
		case "nan":
			values = new Array(size).fill(center);
			values[word % size] = sign * Infinity;
			if (shape === "opposite-infinities") {
				values[(word + 1) % size] = -sign * Infinity;
			} else if (shape === "nan") {
				values[(word + 1) % size] = NaN;
			}
			expected = shape === "infinity" ? sign * Infinity : NaN;
			break;
		case "holes":
			values = new Array(size).fill(center);
			delete values[word % size];
			break;
		case "non-number-after-infinity":
			values = new Array(size).fill(center);
			values[0] = sign * Infinity;
			values[1 + (word % (size - 1))] = null;
			break;
		case "non-iterable":
			values = word & 1 ? null : center;
			break;
		default:
			throw new RangeError(`Unknown mean shape: ${shape}`);
	}

	return { input: wrapInput(values, input, completed, index), expected };
}

const decimalUnits = ["B", "kB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
const binaryUnits = [
	"B",
	"KiB",
	"MiB",
	"GiB",
	"TiB",
	"PiB",
	"EiB",
	"ZiB",
	"YiB",
];

function scaleFixtures(base, units) {
	return units.flatMap((unit, exponent) => {
		const scale = base ** exponent;
		return [
			[1.251 * scale, 1.25, unit],
			[-16.27 * scale, -16.3, unit],
			[123.25 * scale, 123, unit],
		];
	});
}

const decimalScales = scaleFixtures(1000, decimalUnits);
const binaryScales = scaleFixtures(1024, binaryUnits);

const byteFixtures = {
	"si-scales": [...decimalScales, [1e30, 1_000_000, "YB"]],
	"iec-scales": [...binaryScales, [2 ** 90, 1024, "YiB"]],
	"si-thresholds": [
		[999.49, 999, "B"],
		[999.5, 1, "kB"],
		[1000, 1, "kB"],
		[1005, 1.01, "kB"],
		[-1005, -1.01, "kB"],
		[999_499, 999, "kB"],
		[999_500, 1, "MB"],
		[1_000_000, 1, "MB"],
	],
	"iec-thresholds": [
		[1023.49, 1023, "B"],
		[1023.5, 1, "KiB"],
		[1024, 1, "KiB"],
		[1_048_063, 1023, "KiB"],
		[1_048_064, 1, "MiB"],
		[-1_048_064, -1, "MiB"],
		[1_048_576, 1, "MiB"],
	],
	"fractional-bytes": [
		[0, 0, "B"],
		[-0, 0, "B"],
		[-0.001, 0, "B"],
		[Number.MIN_VALUE, 0, "B"],
		[0.0049, 0, "B"],
		[0.005, 0.01, "B"],
		[0.5, 0.5, "B"],
		[1.005, 1.01, "B"],
		[9.995, 10, "B"],
		[99.95, 100, "B"],
	],
	"si-de-tag": decimalScales,
	"iec-fr-list": [...binaryScales, [2 ** 90, 1024, "YiB"]],
	"si-ar-object": [...decimalScales, [1e30, 1_000_000, "YB"]],
	"non-finite": [[NaN], [Infinity], [-Infinity]],
	"non-number": [["1536"], [1536n], [null], [undefined]],
	"invalid-locale": [[1536], [1e6]],
};

const errorTypes = { TypeError, RangeError };

function observeError(run, ErrorType) {
	return (input) => {
		try {
			run(input);
		} catch (error) {
			if (error?.constructor !== ErrorType) throw error;
			return ErrorType;
		}
		return undefined;
	};
}

function wrapInput(values, input, completed, index) {
	switch (input) {
		case "generator":
			return generate(values, completed, index);
		case "float64":
			return Float64Array.from(values);
		case "set":
			return new Set(values);
		default:
			return values;
	}
}

function leftToRight(values) {
	let total = 0;
	for (const value of values) total += value;
	return total;
}

function sumFixture({ shape, input, size }, seed, index, completed) {
	const word = mix(seed + index);
	const center = (word % 1023) - 511;
	const sign = word & 1 ? -1 : 1;
	let values;
	switch (shape) {
		case "ordinary":
			values = [];
			for (let i = 0; i < size; i++) {
				values.push((((mix(word + i) % 2047) - 1023) * (i + 1)) / 8 + center);
			}
			break;
		case "cancellation": {
			const huge = 2 ** (60 + (word % 900));
			values = [];
			for (let i = 0; i < size; i += 4) {
				values.push(sign * huge, center / 8, -sign * huge, center / 8);
			}
			break;
		}
		case "empty":
			values = [];
			break;
		case "non-number":
			values = new Array(size).fill(center);
			values[word % size] = word & 2 ? String(center) : null;
			break;
		case "non-iterable":
			return { input: word & 1 ? null : center };
		default:
			throw new RangeError(`Unknown sum shape: ${shape}`);
	}
	const expected = leftToRight(input === "set" ? new Set(values) : values);
	return { input: wrapInput(values, input, completed, index), expected };
}

const MIN_EXPONENT = 1074n;

function exactParts(value) {
	const view = new DataView(new ArrayBuffer(8));
	view.setFloat64(0, value);
	const bits = view.getBigUint64(0);
	const negative = bits >> 63n === 1n;
	const biased = (bits >> 52n) & 0x7ffn;
	const fraction = bits & 0xfffffffffffffn;
	const mantissa = biased === 0n ? fraction : fraction | (1n << 52n);
	const shift = biased === 0n ? 0n : biased - 1n;
	const scaled = mantissa << shift;
	return negative ? -scaled : scaled;
}

function bitLength(value) {
	return value.toString(2).length;
}

function scaledToNumber(scaled) {
	if (scaled === 0n) return 0;
	const negative = scaled < 0n;
	let magnitude = negative ? -scaled : scaled;
	let exponent = -Number(MIN_EXPONENT);
	const length = bitLength(magnitude);
	if (length > 53) {
		const drop = BigInt(length - 53);
		const kept = magnitude >> drop;
		const rest = magnitude - (kept << drop);
		const half = 1n << (drop - 1n);
		magnitude =
			rest > half || (rest === half && (kept & 1n) === 1n) ? kept + 1n : kept;
		exponent += Number(drop);
	}
	let result = Number(magnitude);
	while (exponent > 0) {
		const step = Math.min(exponent, 1000);
		result *= 2 ** step;
		exponent -= step;
	}
	while (exponent < 0) {
		const step = Math.max(exponent, -1000);
		result *= 2 ** step;
		exponent -= step;
	}
	return negative ? -result : result;
}

export function exactSum(values) {
	let total = 0n;
	let allNegativeZero = true;
	for (const value of values) {
		if (!Object.is(value, -0)) allNegativeZero = false;
		total += exactParts(value);
	}
	return allNegativeZero ? -0 : scaledToNumber(total);
}

function preciseFixture({ shape, size }, seed, index) {
	const word = mix(seed + index);
	const center = (word % 1023) - 511;
	const sign = word & 1 ? -1 : 1;
	const max = Number.MAX_VALUE;
	let values;
	switch (shape) {
		case "ordinary":
			values = [];
			for (let i = 0; i < size; i++) {
				values.push((((mix(word + i) % 2047) - 1023) * (i + 1)) / 8 + center);
			}
			break;
		case "cancellation": {
			const huge = 2 ** (60 + (word % 900));
			values = [];
			for (let i = 0; i < size; i += 4) {
				values.push(sign * huge, center / 10, -sign * huge, center / 10);
			}
			break;
		}
		case "decimal-fractions":
			values = [];
			for (let i = 0; i < size; i++) {
				values.push(((mix(word + i) % 100_001) - 50_000) / 100);
			}
			break;
		case "empty":
			values = [];
			break;
		case "negative-zero":
			values = new Array(size).fill(-0);
			break;
		case "overflow-recovers":
			values = [sign * max, sign * max, -sign * max];
			break;
		default:
			throw new RangeError(`Unknown sumPrecise shape: ${shape}`);
	}
	return { input: values, expected: exactSum(values) };
}

const roundFixtures = {
	"round/cents": (k) => [k / 1000, Math.floor((k + 5) / 10) / 100],
	"floor/cents": (k) => [k / 1000, Math.floor(k / 10) / 100],
	"ceil/cents": (k) => [k / 1000, Math.ceil(k / 10) / 100],
	"round/integers": (k) => [k / 10, Math.floor((k + 5) / 10)],
	"round/hundreds": (k) => [k, Math.floor((k + 50) / 100) * 100],
	"round/invalid-digits": (k) => [k / 1000],
};

function roundAdapter(entry, operation, ErrorType) {
	const fixtureOf = roundFixtures[`${entry.api}/${entry.shape}`];
	if (!fixtureOf) throw new RangeError(`Unknown rounding case: ${entry.id}`);
	const fixtureAt = (seed, index) => {
		const word = mix(seed + index);
		const magnitude = 1000 + (word % 999_000);
		return fixtureOf(word & 1 ? -magnitude : magnitude);
	};
	const run = (value) => operation(value, entry.digits);
	return {
		prepare({ seed, offset, count }) {
			return prepareBatch(
				seed,
				offset,
				count,
				(seed, index) => fixtureAt(seed, index)[0],
			);
		},
		run: ErrorType ? observeError(run, ErrorType) : run,
		validate(seed) {
			const offset = 19;
			const count = 64;
			const inputs = this.prepare({ seed, offset, count });
			for (let i = 0; i < count; i++) {
				const [value, expected] = fixtureAt(seed, offset + i);
				const actual = this.run(inputs[i]);
				assert.equal(actual, ErrorType ?? expected, `${entry.id}: ${value}`);
			}
		},
	};
}

function iterableAdapter(entry, operation, ErrorType, fixture) {
	return {
		maxBatchSize: Math.min(4096, Math.floor(262_144 / Math.max(1, entry.size))),
		prepare({ seed, offset, count }, completed) {
			return prepareBatch(
				seed,
				offset,
				count,
				(seed, index) => fixture(entry, seed, index, completed).input,
			);
		},
		run: ErrorType ? observeError(operation, ErrorType) : operation,
		validate(seed) {
			const offset = 19;
			const count = Math.min(8, this.maxBatchSize);
			const completed = new Set();
			const inputs = this.prepare({ seed, offset, count }, completed);
			for (let i = 0; i < count; i++) {
				const actual = this.run(inputs[i]);
				const expected = fixture(entry, seed, offset + i);
				if (ErrorType) {
					assert.equal(actual, ErrorType, entry.id);
				} else {
					assert.equal(actual, expected.expected, entry.id);
					if (entry.input === "generator") {
						assert.equal(completed.has(offset + i), true, entry.id);
					}
				}
				if (entry.input !== "generator") {
					assert.deepEqual(inputs[i], expected.input, entry.id);
				}
			}
		},
	};
}

function bytesOptions(options) {
	if (!options) return undefined;
	const { localeObject, ...result } = structuredClone(options);
	if (localeObject) result.locale = new Intl.Locale(result.locale);
	return result;
}

function bytesAdapter(entry, formatBytes, ErrorType) {
	const fixtures = byteFixtures[entry.shape];
	if (!fixtures)
		throw new RangeError(`Unknown formatBytes shape: ${entry.shape}`);
	const options = bytesOptions(entry.options);
	const run = options
		? (value) => formatBytes(value, options)
		: (value) => formatBytes(value);
	const fixtureAt = (seed, index) =>
		fixtures[(mix(seed) + index) % fixtures.length];

	return {
		prepare({ seed, offset, count }) {
			return prepareBatch(
				seed,
				offset,
				count,
				(seed, index) => fixtureAt(seed, index)[0],
			);
		},
		run: ErrorType ? observeError(run, ErrorType) : run,
		validate(seed) {
			const offset = 19;
			const count = fixtures.length;
			const inputs = this.prepare({ seed, offset, count });
			const expectedOptions = bytesOptions(entry.options);
			const formatter = ErrorType
				? undefined
				: new Intl.NumberFormat(expectedOptions?.locale, {
						maximumFractionDigits: 2,
					});
			for (let i = 0; i < count; i++) {
				const actual = this.run(inputs[i]);
				assert.deepEqual(options, expectedOptions, entry.id);
				if (options) assert.ok(Object.isExtensible(options), entry.id);
				if (typeof options?.locale === "object")
					assert.ok(Object.isExtensible(options.locale), entry.id);
				if (entry.options?.localeObject) {
					assert.equal(String(options.locale), entry.options.locale, entry.id);
				}
				if (ErrorType) {
					assert.equal(actual, ErrorType, entry.id);
				} else {
					const [value, rounded, unit] = fixtureAt(seed, offset + i);
					assert.equal(
						actual,
						`${formatter.format(rounded)} ${unit}`,
						`${entry.id}: ${value}`,
					);
				}
			}
		},
	};
}

export function makeCase(entry, apiObject) {
	if (!entry) throw new RangeError("Unknown numbers case");
	const operation = apiObject[entry.api];
	if (typeof operation !== "function") {
		throw new TypeError(`Missing operation: ${entry.api}`);
	}
	const ErrorType =
		errorTypes[entry.error] ??
		(entry.shape === "invalid-digits" ? RangeError : undefined);
	switch (entry.api) {
		case "mean":
			return iterableAdapter(entry, operation, ErrorType, meanFixture);
		case "sum":
			return iterableAdapter(entry, operation, ErrorType, sumFixture);
		case "sumPrecise":
			return iterableAdapter(entry, operation, ErrorType, preciseFixture);
		case "round":
		case "floor":
		case "ceil":
			return roundAdapter(entry, operation, ErrorType);
		case "formatBytes":
			return bytesAdapter(entry, operation, ErrorType);
		default:
			throw new RangeError(`Unknown numbers operation: ${entry.api}`);
	}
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
