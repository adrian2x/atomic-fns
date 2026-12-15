import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";

class EmptyPoint {}

class Point {
	constructor(x) {
		this.x = x;
		this.y = x + 1;
	}
}

const foreign = runInNewContext(`(() => {
	class EmptyPoint {}
	class Point {
		constructor(x) {
			this.x = x;
			this.y = x + 1;
		}
	}
	return {
		record: (value) => ({ a: value }),
		nullRecord: (value) => Object.assign(Object.create(null), { a: value }),
		tagged: (value) => ({ a: value, [Symbol.toStringTag]: "Record" }),
		emptyPoint: () => new EmptyPoint(),
		point: (value) => new Point(value),
	};
})()`);

function argumentsOf(_value) {
	// biome-ignore lint/complexity/noArguments: the arguments object is the fixture
	return arguments;
}

function sizedRecord(value, size) {
	return Object.fromEntries(
		Array.from({ length: size }, (_, i) => [`field${i}`, value + i]),
	);
}

const namespaces = [Math, JSON, Reflect];
const numericEdges = [NaN, -0, Infinity];

const fixtures = {
	"record-empty": [true, () => ({}), 0],
	"record-singleton": [true, (value) => ({ a: value }), 1],
	"record-small": [true, sizedRecord, 8],
	"record-medium": [true, sizedRecord, 128],
	"record-large": [true, sizedRecord, 4096],
	"record-iterable": [
		true,
		(value) => ({
			*[Symbol.iterator]() {
				yield value;
			},
		}),
	],
	"null-prototype-empty": [true, () => Object.create(null)],
	"null-prototype-populated": [
		true,
		(value) => Object.assign(Object.create(null), { a: value }),
	],
	"foreign-record": [true, foreign.record],
	"foreign-null-prototype": [true, foreign.nullRecord],
	"class-empty": [false, () => new EmptyPoint()],
	"class-populated": [false, (value) => new Point(value)],
	"foreign-class-empty": [false, foreign.emptyPoint],
	"foreign-class-populated": [false, foreign.point],
	"custom-prototype": [
		false,
		(value) => Object.create({ constructor: Object, a: value }),
	],
	"null-rooted-prototype": [
		false,
		(value) => Object.assign(Object.create(Object.create(null)), { a: value }),
	],
	"own-tag": [false, (value) => ({ a: value, [Symbol.toStringTag]: "Thing" })],
	"own-object-tag": [
		false,
		(value) => ({ a: value, [Symbol.toStringTag]: "Object" }),
	],
	"foreign-own-tag": [false, foreign.tagged],
	"array-empty": [false, () => []],
	"array-dense": [false, (value) => [value, value + 1]],
	"array-sparse": [
		false,
		(value) => {
			const array = new Array(8);
			array[value % array.length] = value;
			return array;
		},
	],
	"typed-array-uint8": [false, (value) => Uint8Array.of(value, value >>> 8)],
	"typed-array-float64": [false, (value) => Float64Array.of(value / 2)],
	"array-buffer": [false, (value) => Uint32Array.of(value).buffer],
	"data-view": [false, (value) => new DataView(Uint32Array.of(value).buffer)],
	map: [false, (value) => new Map([["a", value]])],
	set: [false, (value) => new Set([value])],
	date: [false, (value) => new Date(value)],
	regexp: [false, (value) => new RegExp(`a${value % 10}`)],
	promise: [false, (value) => Promise.resolve(value)],
	iterator: [false, (value) => [value, value + 1].values()],
	function: [false, (value) => () => value],
	arguments: [false, argumentsOf],
	"native-namespace": [false, (value) => namespaces[value % namespaces.length]],
	nullish: [false, (value) => (value % 2 === 0 ? null : undefined)],
	boolean: [false, (value) => value % 2 === 0],
	number: [false, (value) => value + 1],
	"number-special": [
		false,
		(value) => numericEdges[value % numericEdges.length],
	],
	"string-empty": [false, () => ""],
	"string-astral": [false, (value) => `😀${value}`],
	bigint: [false, (value) => BigInt(value)],
	symbol: [false, (value) => Symbol(String(value))],
	"boxed-boolean": [false, (value) => Object(value % 2 === 0)],
	"boxed-number": [false, (value) => Object(value + 1)],
	"boxed-string": [false, (value) => Object(`😀${value}`)],
	"boxed-bigint": [false, (value) => Object(BigInt(value))],
	"boxed-symbol": [false, (value) => Object(Symbol(String(value)))],
};

export const cases = Object.entries(fixtures).map(
	([shape, [expected, , size]]) => ({
		id: `plain/isPlainObject/${shape}`,
		api: "isPlainObject",
		shape,
		expected,
		...(size === undefined ? {} : { size }),
	}),
);

function snapshot(input, shape) {
	if (
		input === null ||
		(typeof input !== "object" && typeof input !== "function")
	) {
		return;
	}
	let contents;
	if (input instanceof Map || input instanceof Set) contents = [...input];
	else if (input instanceof Date) contents = input.getTime();
	else if (input instanceof RegExp) contents = [input.source, input.flags];
	else if (shape === "custom-prototype") {
		const prototype = Object.getPrototypeOf(input);
		contents = [
			Object.isExtensible(prototype),
			Object.getOwnPropertyDescriptors(prototype),
		];
	} else if (input instanceof ArrayBuffer) {
		contents = [...new Uint8Array(input)];
	} else if (input instanceof DataView) {
		contents = [
			...new Uint8Array(input.buffer, input.byteOffset, input.byteLength),
		];
	}
	return {
		prototype: Object.getPrototypeOf(input),
		extensible: Object.isExtensible(input),
		properties: Reflect.ownKeys(input).map((key) => [
			key,
			Object.getOwnPropertyDescriptor(input, key),
		]),
		contents,
	};
}

export function makeCase({ shape }, { isPlainObject }) {
	if (!Object.hasOwn(fixtures, shape))
		throw new RangeError(`Unknown shape: ${shape}`);
	if (typeof isPlainObject !== "function")
		throw new TypeError("Expected isPlainObject");
	const [expected, build, size] = fixtures[shape];
	const poolSize = 64;
	let poolSeed;
	let pool;
	return {
		prepare({ seed, offset, count }) {
			if (size >= 128) {
				if (poolSeed !== seed) {
					pool = Array.from({ length: poolSize }, (_, i) =>
						build((seed + i) >>> 0, size),
					);
					poolSeed = seed;
				}
				return Array.from(
					{ length: count },
					(_, i) => pool[(offset + i) % poolSize],
				);
			}
			return Array.from({ length: count }, (_, i) =>
				build((seed + offset + i) >>> 0, size),
			);
		},
		run: isPlainObject,
		after(_inputs, outputs) {
			for (const result of outputs) assert.equal(result, expected, shape);
		},
		async validate(seed) {
			const offset = 13;
			const inputs = await this.prepare({ seed, offset, count: 4 });
			assert.equal(inputs.length, 4);
			for (const [i, input] of inputs.entries()) {
				const message = `${shape}, seed ${seed}, index ${offset + i}`;
				const before = snapshot(input, shape);
				const repetitions = size >= 128 ? 3 : 1;
				for (let call = 0; call < repetitions; call++) {
					assert.equal(this.run(input), expected, message);
				}
				const after = snapshot(input, shape);
				assert.equal(after?.prototype, before?.prototype, message);
				assert.deepEqual(after, before, message);
				const value = (seed + offset + i) >>> 0;
				if (shape === "iterator")
					assert.deepEqual([...input], [value, value + 1], message);
				if (shape === "record-iterable")
					assert.deepEqual([...input], [value], message);
				if (shape === "promise") assert.equal(await input, value, message);
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const entry = cases.find((candidate) => candidate.id === caseId);
	if (!entry) throw new RangeError(`Unknown case: ${caseId}`);
	return makeCase(entry, await import(implementationUrl));
}
