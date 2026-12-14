import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { stableStringify } from "../src/hash/index.ts";

const depthError = "nesting deeper than 1000 levels";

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

it.each([
	{
		kind: "through an array and a record",
		make() {
			const array: unknown[] = [];
			array.push({ array });
			return array;
		},
	},
	{
		kind: "returned by toJSON",
		make() {
			const record = { child: { toJSON: () => record } };
			return record;
		},
	},
])("rejects a cycle $kind", ({ make }) => {
	expect(() => stableStringify(make())).toThrow(TypeError);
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
