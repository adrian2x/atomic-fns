import { describe, expect, expectTypeOf, it } from "vitest";
import { defaultsDeep, merge } from "../src/object/index.ts";
import { sparse } from "./sparse.ts";

class Settings {
	retries = 2;
}

const leaves = [
	["null", null],
	["boolean", false],
	["signed zero", -0],
	["NaN", NaN],
	["infinity", Infinity],
	["empty string", ""],
	["astral string", "🌱"],
	["bigint", 1n],
	["symbol", Symbol("leaf")],
	["class instance", new Settings()],
	["typed array", Uint8Array.of(1, 2)],
	["buffer", new ArrayBuffer(2)],
	["map", new Map([["retries", 2]])],
	["set", new Set([1])],
	["date", new Date(0)],
	["regular expression", /a/],
	["function", () => 1],
	["iterator", [1].values()],
	["promise", Promise.resolve(1)],
] as const;

describe.each([
	{ name: "merge", combine: merge, overlay: true },
	{ name: "defaultsDeep", combine: defaultsDeep, overlay: false },
])("$name", ({ name, combine, overlay }) => {
	it("updates and returns the target with left-to-right precedence", () => {
		const target = { settings: { existing: 3, unchanged: 4 } };
		expectTypeOf<typeof combine<typeof target>>().returns.toEqualTypeOf<
			typeof target
		>();
		expect(
			combine(
				target,
				undefined,
				null,
				false,
				NaN,
				"",
				"🌱",
				1n,
				Symbol(),
				() => 1,
				{
					settings: {
						existing: 7,
						unchanged: undefined,
						added: 5,
						later: undefined,
					},
				},
				{ settings: { added: 9, later: 2, explicit: undefined } },
			),
		).toBe(target);
		expect(target).toStrictEqual({
			settings: {
				existing: overlay ? 7 : 3,
				unchanged: 4,
				added: overlay ? 9 : 5,
				later: 2,
				explicit: undefined,
			},
		});
	});

	it.each(leaves)("treats a nested %s as a leaf", (_kind, value) => {
		const existing = { retries: 3 };
		const target = { existing, missing: undefined as unknown };
		combine(target, { existing: value, missing: value });
		expect(target.existing).toBe(overlay ? value : existing);
		expect(target.missing).toBe(value);
	});

	it("does not merge arrays and records into one container", () => {
		const original = { x: { a: 1 }, y: [2] };
		const target = { ...original };
		const source = { x: [3], y: { b: 4 } };
		combine(target, source);
		expect(target).toStrictEqual(overlay ? source : { x: { a: 1 }, y: [2] });
		expect(target.x).not.toBe(source.x);
		expect(target.y).not.toBe(source.y);
		if (!overlay) {
			expect(target.x).toBe(original.x);
			expect(target.y).toBe(original.y);
		}
	});

	it("copies only own enumerable keys and reads their current values", () => {
		const key = Symbol("included");
		const hidden = Symbol("hidden");
		const source = {
			get first() {
				this.later = 7;
				Object.defineProperty(this, "late", { value: 9, enumerable: true });
				return 1;
			},
			later: 2,
			get [key]() {
				return this.later;
			},
		};
		Object.setPrototypeOf(source, { inherited: 8 });
		Object.defineProperties(source, {
			hidden: { value: 5 },
			[hidden]: { value: 6 },
		});

		expect(combine({}, source)).toStrictEqual({ first: 1, later: 7, [key]: 7 });
	});

	it("uses one key snapshot and visits strings before interleaved symbols", () => {
		const first = Symbol("first");
		const second = Symbol("second");
		let next = 0;
		const source = new Proxy(
			{
				get a() {
					return ++next;
				},
				get b() {
					return ++next;
				},
				get [first]() {
					return ++next;
				},
				get [second]() {
					return ++next;
				},
			},
			{
				ownKeys(record) {
					const keys = Object.hasOwn(record, "late")
						? [first, "a", second, "b", "late"]
						: [first, "a", second, "b"];
					Object.defineProperty(record, "late", {
						value: 5,
						enumerable: true,
						configurable: true,
					});
					return keys;
				},
				getOwnPropertyDescriptor(record, key) {
					if (key === first) {
						Object.defineProperty(record, "a", { enumerable: false });
					}
					return Reflect.getOwnPropertyDescriptor(record, key);
				},
			},
		);

		expect(combine({}, source)).toStrictEqual({
			a: 1,
			b: 2,
			[first]: 3,
			[second]: 4,
		});
	});

	it("merges array indices while retaining holes, explicit undefined and own metadata", () => {
		class Rows extends Array<unknown> {}
		const key = Symbol("label");
		const source = Object.assign(new Rows(5), {
			0: 9,
			1: undefined,
			3: 7,
			[key]: "rows",
		});
		const rows = [1];
		const target = { rows, copy: undefined as Rows | undefined };
		combine(target, { rows: source, copy: source }, { rows: [] });

		expect(target.rows).toBe(rows);
		expect(rows).toStrictEqual(
			Object.assign(sparse(5, { 0: overlay ? 9 : 1, 1: undefined, 3: 7 }), {
				[key]: "rows",
			}),
		);
		expect(target.copy).toBeInstanceOf(Rows);
		expect(target.copy).not.toBe(source);
		expect(Object.getOwnPropertyDescriptors(target.copy)).toEqual(
			Object.getOwnPropertyDescriptors(source),
		);
	});

	it.each(["existing", "copied"])(
		"uses the first source array length for an %s array",
		(kind) => {
			const source = new Proxy(new Array<unknown>(4), {
				get(array, key, receiver) {
					const value: unknown = Reflect.get(array, key, receiver);
					if (key === "length") array.length = 2;
					return value;
				},
			});
			const target: { rows?: unknown[] } =
				kind === "existing" ? { rows: [] } : {};

			combine(target, { rows: source });

			expect(target.rows).toStrictEqual(sparse(4, {}));
		},
	);

	it("preserves the cycles and identities of separate branches", () => {
		type Branch = { value?: number; link?: Branch; root?: object };
		const shared = Object.assign(Object.create(null) as Branch, { value: 7 });
		const source = { existing: shared, left: shared, right: shared };
		shared.root = source;
		shared.link = shared;
		const existing: Branch = { value: 1 };
		const target: { existing: Branch; left?: Branch; right?: Branch } = {
			existing,
		};

		combine(target, source);

		expect(target.existing).toBe(existing);
		expect(existing.value).toBe(overlay ? 7 : 1);
		expect(target.left).not.toBe(target.right);
		for (const branch of [target.existing, target.left, target.right]) {
			expect(branch).not.toBe(shared);
			expect(branch?.link).toBe(branch);
			expect(branch?.root).toBe(target);
			expect(branch?.value).toBe(branch === existing && !overlay ? 1 : 7);
		}
		expect(Object.getPrototypeOf(target.left)).toBeNull();
	});

	it("preserves the first value when both branches share the same pair", () => {
		let next = 0;
		const source = {
			get value() {
				return ++next === 1 ? undefined : 2;
			},
		};
		const shared = {};
		const target = { a: shared, b: shared };
		combine(target, { a: source, b: source });
		expect(target.a).toBe(shared);
		expect(target.b).toBe(shared);
		expect(shared).toStrictEqual({ value: undefined });
	});

	it("fills a cyclic container through a nonwritable descriptor", () => {
		const source: { self?: object; added: number } = { added: 1 };
		source.self = source;
		const child: { self?: object; added?: number } = {};
		const target = Object.defineProperty({ self: child }, "self", {
			writable: false,
		});
		const descriptor = Object.getOwnPropertyDescriptor(target, "self");

		combine(target, source);

		expect(target.self).toBe(child);
		expect(child.added).toBe(1);
		expect(child.self).toBe(overlay ? target : child);
		expect(Object.getOwnPropertyDescriptor(target, "self")).toEqual(descriptor);
	});

	it.each(["source", "target"])(
		"fills the current container when a %s getter replaces it",
		(side) => {
			const stale = {};
			const current = {};
			const nested = { added: 1 };
			const target = { child: stale };
			const source = { child: nested };
			Object.defineProperty(side === "target" ? target : source, "child", {
				get() {
					Object.defineProperty(target, "child", {
						value: current,
						writable: true,
					});
					return side === "target" ? stale : nested;
				},
			});

			combine(target, source);

			expect(target.child).toBe(current);
			expect(current).toStrictEqual(nested);
			expect(stale).toStrictEqual({});
		},
	);

	it("uses existing setters and defines missing symbols as own data", () => {
		const own = Symbol("own");
		const inherited = Symbol("inherited");
		const released: object[] = [];
		const nested = { child: { ready: true } };
		const target = {
			set [own](value: object) {
				expect(value).toStrictEqual(nested);
				released.push(value);
			},
		};
		Object.setPrototypeOf(target, {
			set [inherited](value: object) {
				released.push(value);
			},
		});

		combine(target, { [own]: nested, [inherited]: 3 });

		expect(released).toHaveLength(1);
		expect(released[0]).not.toBe(nested);
		expect(Object.getOwnPropertyDescriptor(target, inherited)).toStrictEqual({
			value: 3,
			writable: true,
			enumerable: true,
			configurable: true,
		});
	});

	it.each([
		{ kind: "ordinary", proto: Object.prototype },
		{ kind: "null-prototype", proto: null },
	])(
		"writes eligible special keys as own data on a $kind target",
		({ proto }) => {
			const target = Object.create(proto) as object;
			combine(target, {
				["__proto__"]: { added: 1 },
				constructor: undefined,
				prototype: 2,
			});
			expect(Object.getPrototypeOf(target)).toBe(proto);
			expect(
				Object.getOwnPropertyDescriptor(target, "__proto__")?.value,
			).toEqual(overlay || proto === null ? { added: 1 } : undefined);
			expect(
				Object.getOwnPropertyDescriptor(target, "constructor"),
			).toStrictEqual({
				value: undefined,
				writable: true,
				enumerable: true,
				configurable: true,
			});
			expect(Object.getOwnPropertyDescriptor(target, "prototype")?.value).toBe(
				2,
			);
		},
	);

	it("preserves an existing constructor function", () => {
		function Config() {}
		const target = { constructor: Config };
		combine(target, { constructor: { added: 1 } });
		expect(target.constructor).toBe(Config);
	});

	it.each([
		["invalid target", null, {}, TypeError, `${name} target must be an object`],
		[
			"read-only key",
			Object.defineProperty({}, "prototype", { value: undefined }),
			{ prototype: 1 },
			TypeError,
			"cannot write a read-only property",
		],
		[
			"out-of-range target index",
			[],
			{ 2: 1 },
			RangeError,
			"array index 2 is past the end",
		],
		[
			"huge sparse array on a record",
			{},
			sparse(2 ** 32 - 1, { 0: 1 }),
			RangeError,
			"sparse array too large",
		],
		[
			"huge sparse array",
			{ nested: [] },
			{ nested: sparse(2 ** 32 - 1, { 0: 1 }) },
			RangeError,
			"sparse array too large",
		],
		[
			"non-number source length",
			[],
			new Proxy([], { get: (_, key) => (key === "length" ? "2" : undefined) }),
			TypeError,
			"array length must be a number",
		],
		[
			"fractional source length",
			[],
			new Proxy([], { get: (_, key) => (key === "length" ? 1.5 : undefined) }),
			RangeError,
			"invalid array length",
		],
	] as const)("rejects %s", (_kind, target, source, error, message) => {
		expect(() => combine(target as object, source)).toThrow(
			expect.objectContaining({ constructor: error, message }),
		);
	});

	it("honors an existing target array's refusal to set length", () => {
		const target: unknown[] = [];
		const proxy = new Proxy(target, {
			set: (array, key, value, receiver) =>
				key !== "length" && Reflect.set(array, key, value, receiver),
		});

		expect(() => combine(proxy, sparse(1024, {}))).toThrow(TypeError);
		expect(target).toStrictEqual([]);
	});

	it("bounds repeated expansion of shared containers", () => {
		let branch: object = {};
		for (let level = 0; level < 5; level++)
			branch = Array<object>(16).fill(branch);

		expect(() => combine([], branch)).toThrow(
			expect.objectContaining({
				constructor: RangeError,
				message: "input repeats shared objects past 500000 units of work",
			}),
		);
	});

	it("handles inherited target data without descending into it", () => {
		const inherited = { value: 1 };
		const prototype = { nested: inherited };
		const target = Object.create(prototype) as typeof prototype;
		combine(target, { nested: { value: 2 } });
		expect(inherited).toStrictEqual({ value: 1 });
		expect(target.nested).toStrictEqual({ value: overlay ? 2 : 1 });
		expect(Object.hasOwn(target, "nested")).toBe(overlay);
	});
});

it("merge limits length writes from record sources", () => {
	const target = [1, 2];
	expect(merge(target, { length: 1 })).toStrictEqual([1]);
	expect(() => merge(target, { length: 3 })).toThrow(
		expect.objectContaining({
			constructor: RangeError,
			message: "array length can only shrink, to a primitive number",
		}),
	);
});

it("defaultsDeep inspects the source before reading a getter-only child", () => {
	const events: string[] = [];
	const child = [1];
	const target = {
		get child() {
			events.push("target");
			return child;
		},
	};
	defaultsDeep(
		target,
		{
			get child() {
				events.push("scalar");
				return 2;
			},
		},
		{
			get child() {
				events.push("array");
				return [9, 2];
			},
		},
	);
	expect(child).toStrictEqual([1, 2]);
	expect(events).toEqual(["scalar", "array", "target"]);
});

it("defaultsDeep revisits a shared pair for a later source argument", () => {
	let next: number | undefined;
	const shared = {
		get retries() {
			const value = next;
			next = 7;
			return value;
		},
	};
	const target = {
		first: undefined as { retries?: number } | undefined,
		get alias() {
			return this.first;
		},
	};
	defaultsDeep(
		target,
		{ first: shared, alias: shared },
		{
			get first() {
				expect(target.first).toStrictEqual({ retries: undefined });
				return shared;
			},
		},
	);

	expect(target.first).toStrictEqual({ retries: 7 });
	expect(target.alias).toBe(target.first);
});

it("defaultsDeep keeps existing cyclic branches and restores the outer link", () => {
	type Branch = { self?: object; value: number };
	const first: Branch = { value: 1 };
	const second: Branch = { value: 2 };
	const target = {
		get self() {
			return first;
		},
		peer: second,
		later: {} as { back?: object },
	};
	const source: Record<string, unknown> = {};
	Object.assign(source, {
		self: source,
		peer: source,
		later: { back: source },
		value: 9,
	});

	defaultsDeep(target, source);

	expect(target.self).toBe(first);
	expect(first.self).toBe(first);
	expect(first.value).toBe(1);
	expect(target.peer).toBe(second);
	expect(second.self).toBe(second);
	expect(second.value).toBe(2);
	expect(target.later.back).toBe(target);
});
