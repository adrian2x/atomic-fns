import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { stableStringify } from "../src/hash/index.ts";

const depthError = "nesting deeper than 1000 levels";

it("keeps frames private when a getter replaces array methods", () => {
	const entry = new URL("../src/hash/index.ts", import.meta.url).href;
	execFileSync(process.execPath, [
		"--input-type=module",
		"--eval",
		`
		import assert from "node:assert/strict";
		import { stableStringify } from ${JSON.stringify(entry)};
		const pop = Array.prototype.pop;
		const push = Array.prototype.push;
		let result;
		try {
			result = stableStringify({
				get a() {
					Array.prototype.pop = () => { throw new Error("pop disabled"); };
					Array.prototype.push = function (...values) {
						if (typeof values[0] === "object") throw new Error("private frame");
						return Reflect.apply(push, this, values);
					};
					return {};
				}
			});
		} finally {
			Array.prototype.pop = pop;
			Array.prototype.push = push;
		}
		assert.equal(result, '{"a":{}}');
		`,
	]);
});

it.each([
	{ open: "[", close: "]", wrap: "[value]", kind: "arrays" },
	{ open: '{"a":', close: "}", wrap: "({ a: value })", kind: "objects" },
])(
	"serializes nested $kind with a small native stack",
	({ open, close, wrap }) => {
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

				function nested(depth) {
					let value = 0;
					for (let i = 0; i < depth; i++) value = ${wrap};
					return value;
				}

				for (const depth of [800, 1000]) {
					const expected = ${JSON.stringify(open)}.repeat(depth) + "0" + ${JSON.stringify(close)}.repeat(depth);
					assert.equal(stableStringify(nested(depth)), expected);
				}
				assert.throws(() => stableStringify(nested(1001)), (error) => {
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

it("shares depth with reentrant hooks and unwinds a caught failure", () => {
	const failure = new Error("ownKeys failed");
	const unlistable = new Proxy(
		{},
		{
			ownKeys() {
				throw failure;
			},
		},
	);
	let value: unknown = {
		get leaf() {
			return {
				toJSON() {
					expect(() => stableStringify(unlistable)).toThrow(failure);
					expect(() => stableStringify([[0]])).toThrow(depthError);
					return stableStringify([0]);
				},
			};
		},
	};
	for (let i = 0; i < 998; i++) value = [value];
	expect(stableStringify(value)).toBe(
		`${"[".repeat(998)}{"leaf":"[0]"}${"]".repeat(998)}`,
	);
});

it("releases the depth after a reentrant failure escapes", () => {
	const failure = new Error("getter failed");
	const input = {
		get leaf() {
			return stableStringify([
				{
					get nested() {
						throw failure;
					},
				},
			]);
		},
	};
	expect(() => stableStringify(input)).toThrow(failure);
	let deep: unknown = 0;
	for (let i = 0; i < 1000; i++) deep = [deep];
	expect(stableStringify(deep)).toBe(`${"[".repeat(1000)}0${"]".repeat(1000)}`);
});

it("finishes a hooked child before reading the next sorted getter", () => {
	const calls: string[] = [];
	const hooked = {
		get toJSON() {
			calls.push("get child toJSON");
			return function (this: unknown, key: string) {
				expect(this).toBe(hooked);
				calls.push(`call child toJSON ${key}`);
				return {
					get value() {
						calls.push("get child value");
						return 1;
					},
				};
			};
		},
	};
	const input = {
		get z() {
			calls.push("get z");
			return 2;
		},
		get a() {
			calls.push("get a");
			return [hooked];
		},
		toJSON(key: string) {
			expect(this).toBe(input);
			calls.push(`call root toJSON ${JSON.stringify(key)}`);
			return this;
		},
	};
	expect(stableStringify(input)).toBe('{"a":[{"value":1}],"z":2}');
	expect(calls).toEqual([
		'call root toJSON ""',
		"get a",
		"get child toJSON",
		"call child toJSON 0",
		"get child value",
		"get z",
	]);
});

it("snapshots object keys and array length while reading values live", () => {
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

it("matches native JSON for primitive wrappers and raw JSON", () => {
	const rawJSON = (JSON as JSON & { rawJSON(text: string): object }).rawJSON;
	const raw = rawJSON("1e+20");
	const input = {
		a: [
			Object.assign(Object(1), { valueOf: () => 2 }),
			Object.assign(Object("x"), { toString: () => "y" }),
			Object.assign(Object(false), { valueOf: () => true }),
			Object.assign(Object(Symbol()), { x: 1 }),
		],
		b: raw,
		c: { toJSON: () => raw },
		d: Object.assign(Object(1n), { toJSON: () => "1" }),
	};
	expect(stableStringify(input)).toBe(JSON.stringify(input));
	expect(stableStringify(raw)).toBe("1e+20");
	expect(() => stableStringify(Object(1n))).toThrow(TypeError);
});
