import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { stableStringify } from "../src/hash/index.ts";

const depthError = "nesting deeper than 1000 levels";
const budgetError = "stableStringify shared expansion budget exceeded";

class Ticket {
	readonly id = 42;
}

const raw = runInNewContext('JSON.rawJSON("1e+002")');
const unsupported = [undefined, Symbol("ticket"), () => 1];

it.each<{ kind: string; value: unknown; json: string | undefined }>([
	{ kind: "undefined", value: unsupported[0], json: undefined },
	{ kind: "symbol", value: unsupported[1], json: undefined },
	{ kind: "function", value: unsupported[2], json: undefined },
	{ kind: "null", value: null, json: "null" },
	{ kind: "empty string", value: "", json: '""' },
	{ kind: "escaped astral text", value: '😀"\n', json: '"😀\\"\\n"' },
	{ kind: "finite number", value: 42, json: "42" },
	{ kind: "negative zero", value: -0, json: "0" },
	{
		kind: "non-finite numbers",
		value: [NaN, Infinity, -Infinity],
		json: "[null,null,null]",
	},
	{ kind: "booleans", value: [true, false], json: "[true,false]" },
	{ kind: "empty array", value: [], json: "[]" },
	{ kind: "sparse array", value: Array(1).concat(1), json: "[null,1]" },
	{
		kind: "unsupported array values",
		value: unsupported,
		json: "[null,null,null]",
	},
	{
		kind: "sorted nested keys and omitted values",
		value: {
			"2": true,
			"10": [{ z: 1, a: 2 }],
			fn: unsupported[2],
			sym: unsupported[1],
			unset: undefined,
		},
		json: '{"10":[{"a":2,"z":1}],"2":true}',
	},
	{
		kind: "null-prototype record",
		value: Object.assign(Object.create(null), {
			z: 1,
			a: 2,
			[Symbol("hidden")]: 3,
		}),
		json: '{"a":2,"z":1}',
	},
	{ kind: "class instance", value: new Ticket(), json: '{"id":42}' },
	{
		kind: "native objects by own enumerable keys",
		value: [
			new Uint8Array([5, 6]),
			new ArrayBuffer(2),
			new Map([["a", 1]]),
			new Set([1]),
			/a/,
			Promise.resolve(1),
			[1].values(),
		],
		json: '[{"0":5,"1":6},{},{},{},{},{},{}]',
	},
	{ kind: "date", value: new Date(0), json: '"1970-01-01T00:00:00.000Z"' },
	{
		kind: "wrapper coercion and tag handling",
		value: [
			Object.assign(Object(1), { valueOf: () => 2 }),
			Object.assign(Object("s"), {
				[Symbol.toPrimitive]: (hint: string) => hint,
				[Symbol.toStringTag]: "not a String",
			}),
			Object.assign(Object(false), { valueOf: () => true }),
			Object(Symbol("boxed")),
			{ x: 1, [Symbol.toStringTag]: "Number" },
		],
		json: '[2,"string",false,{},{"x":1}]',
	},
	{ kind: "raw JSON", value: raw, json: "1e+002" },
	{
		kind: "function returning raw JSON from toJSON",
		value: { result: Object.assign(() => 1, { toJSON: () => raw }) },
		json: '{"result":1e+002}',
	},
])("serializes $kind", ({ value, json }) => {
	expect(stableStringify(value)).toBe(json);
});

function arrayWithLength(readLength: () => unknown): number[] {
	return new Proxy([3, 5], {
		get: (target, key, receiver) =>
			key === "length" ? readLength() : Reflect.get(target, key, receiver),
	});
}

it.each([
	{ length: 1.9, json: "[3]" },
	{ length: "2", json: "[3,5]" },
	{ length: -1, json: "[]" },
	{ length: NaN, json: "[]" },
])("converts proxy array length $length", ({ length, json }) => {
	expect(stableStringify(arrayWithLength(() => length))).toBe(json);
});

it("reads and coerces the array length once on each visit", () => {
	const lengths = [1.9, 0].values();
	let reads = 0;
	const array = arrayWithLength(() => {
		reads++;
		return { valueOf: () => lengths.next().value };
	});
	expect(stableStringify([array, array])).toBe("[[3],[]]");
	expect(reads).toBe(2);
});

it("uses the same length for the sparse-array check and serialization", () => {
	const lengths = [Infinity, 1].values();
	const array = arrayWithLength(() => lengths.next().value);
	expect(() => stableStringify(array)).toThrow(
		new RangeError("sparse array too large"),
	);
	expect(lengths.next().value).toBe(1);
});

function nestArrays(value: unknown, depth: number): unknown {
	for (let i = 0; i < depth; i++) value = [value];
	return value;
}

it.each([
	{ kind: "arrays", wrap: "[value]", open: "[", close: "]" },
	{ kind: "objects", wrap: "{ a: value }", open: '{"a":', close: "}" },
])(
	"enforces the depth limit for $kind on a small stack",
	({ wrap, open, close }) => {
		const entry = new URL("../src/hash/index.ts", import.meta.url).href;
		execFileSync(
			process.execPath,
			[
				"--stack-size=256",
				"--input-type=module",
				"--eval",
				`
			import assert from "node:assert/strict";
			import { stableStringify } from ${JSON.stringify(entry)};

			let value = 0;
			for (let i = 0; i < 1000; i++) value = ${wrap};
			const expected = ${JSON.stringify(open)}.repeat(1000) + "0" + ${JSON.stringify(close)}.repeat(1000);
			assert.equal(stableStringify(value), expected);
			assert.throws(() => stableStringify(${wrap}), (error) => {
				assert.ok(error instanceof RangeError);
				assert.equal(error.message, ${JSON.stringify(depthError)});
				assert.equal(error.cause, undefined);
				return true;
			});
			`,
			],
			{ timeout: 5000 },
		);
	},
);

it("shares depth with reentrant hooks and releases it after a caught failure", () => {
	const unencodable = { count: 1n };
	const leaf = {
		toJSON() {
			expect(() => stableStringify(unencodable)).toThrow(TypeError);
			expect(() => stableStringify([[0]])).toThrow(
				expect.objectContaining({ name: "RangeError", message: depthError }),
			);
			return stableStringify([0]);
		},
	};
	expect(stableStringify(nestArrays({ leaf }, 998))).toBe(
		`${"[".repeat(998)}{"leaf":"[0]"}${"]".repeat(998)}`,
	);
});

it("propagates hook errors and releases depth after they escape", () => {
	const failure = new Error("nested JSON failed");
	const value = {
		toJSON() {
			return stableStringify([
				{
					toJSON() {
						throw failure;
					},
				},
			]);
		},
	};
	expect(() => stableStringify([value])).toThrow(failure);
	expect(stableStringify(nestArrays(0, 1000))).toBe(
		`${"[".repeat(1000)}0${"]".repeat(1000)}`,
	);
});

it("calls toJSON with its receiver and key before reading the next sorted property", () => {
	const calls: string[] = [];
	class Cell {
		toJSON(key: string) {
			expect(this).toBe(cell);
			calls.push(`child ${key}`);
			return {
				get value() {
					calls.push("read value");
					return 1;
				},
				toJSON() {
					throw new Error("replacement hook called");
				},
			};
		}
	}
	const cell = new Cell();
	Object.assign(cell.toJSON, { call: 0 });
	const input = {
		get z() {
			calls.push("read z");
			return cell;
		},
		get a() {
			calls.push("read a");
			return [cell];
		},
		toJSON(key: string) {
			expect(this).toBe(input);
			calls.push(`root ${JSON.stringify(key)}`);
			return this;
		},
	};
	expect(stableStringify(input)).toBe('{"a":[{"value":1}],"z":{"value":1}}');
	expect(calls).toEqual([
		'root ""',
		"read a",
		"child 0",
		"read value",
		"read z",
		"child z",
		"read value",
	]);
});

it("snapshots keys and array length while reading values live", () => {
	const array: unknown[] = [
		{
			toJSON() {
				array[1] = 2;
				array.push(3);
				return undefined;
			},
		},
		Symbol(),
	];
	const record: { readonly a: unknown[]; b?: number } = {
		get a() {
			delete record.b;
			Object.assign(record, { c: 3 });
			return array;
		},
		b: 1,
	};
	expect(stableStringify(record)).toBe('{"a":[null,2]}');
});

it.each<{ kind: string; make: () => unknown; error: ErrorConstructor }>([
	{
		kind: "a cycle through an array and a record",
		make() {
			const array: unknown[] = [];
			array.push({ array });
			return array;
		},
		error: TypeError,
	},
	{
		kind: "a cycle returned by toJSON",
		make() {
			const record = { child: { toJSON: () => record } };
			return record;
		},
		error: TypeError,
	},
	{ kind: "a bigint", make: () => ({ n: 1n }), error: TypeError },
	{ kind: "a boxed bigint", make: () => Object(1n), error: TypeError },
	{
		kind: "a number wrapper that coerces to bigint",
		make: () => Object.assign(Object(1), { valueOf: () => 2n }),
		error: TypeError,
	},
	{
		kind: "a bigint array length",
		make: () => arrayWithLength(() => 1n),
		error: TypeError,
	},
	{
		kind: "a symbol array length",
		make: () => arrayWithLength(() => Symbol()),
		error: TypeError,
	},
	{
		kind: "a huge sparse array",
		make: () => Array(2 ** 25),
		error: RangeError,
	},
])("rejects $kind", ({ make, error }) => {
	expect(() => stableStringify(make())).toThrow(error);
});

it("serializes a bigint through its inherited toJSON", () => {
	const prototype = BigInt.prototype as { toJSON?: () => string };
	prototype.toJSON = function (this: bigint) {
		return this.toString();
	};
	try {
		expect(stableStringify({ n: 1n })).toBe('{"n":"1"}');
	} finally {
		delete prototype.toJSON;
	}
});

it("serializes shared data again and accepts a cycle removed by toJSON", () => {
	const shared = { value: 1 };
	const cyclic = {
		get self() {
			return cyclic;
		},
		toJSON: () => shared,
	};
	expect(stableStringify({ outer: [shared, cyclic], alias: shared })).toBe(
		'{"alias":{"value":1},"outer":[{"value":1},{"value":1}]}',
	);
});

it("charges empty shared containers once per repeat and resets after failure", () => {
	const empty = arrayWithLength(() => NaN);
	const input = Array(250_003).fill([]);
	input.fill(empty, 0, 2);
	expect(() => stableStringify(input)).toThrow(RangeError);
	input.pop();
	expect(stableStringify(input)).toBe(`[${"[],".repeat(250_001)}[]]`);
});

it("allows first expansions even when there are more than 250,000 containers", () => {
	const input = Array.from({ length: 250_002 }, () => ({}));
	expect(stableStringify(input)).toBe(`[${"{},".repeat(250_001)}{}]`);
});

it.each([
	{
		kind: "record",
		make: () =>
			Object.fromEntries(
				Array.from({ length: 16 }, (_, i) => [`k${i}`, undefined]),
			),
	},
	{ kind: "sparse array", make: () => Array(17) },
])(
	"charges a wide $kind returned by toJSON before reading its children",
	({ make }) => {
		const wide = make();
		let first = true;
		Object.defineProperty(wide, "0", {
			enumerable: true,
			get() {
				if (!first) throw new Error("read a child beyond the expansion budget");
				first = false;
				return 1;
			},
		});
		const input: unknown[] = Array(250_000).fill([]);
		input.push({ toJSON: () => wide }, { toJSON: () => wide });
		expect(() => stableStringify(input)).toThrow(new RangeError(budgetError));
	},
);
