import { runInNewContext } from "node:vm";
import { expect, expectTypeOf, it } from "vitest";
import { defaults, defaultsDeep, merge } from "../src/object/index.ts";
import { sparse } from "./sparse.ts";

type Combine = <T extends object>(target: T, ...sources: unknown[]) => T;

function cases(combine: Combine, rows: [object, unknown[], object][]) {
	for (const [target, sources, expected] of rows) {
		const result = combine(target, ...sources);
		expect(result).toBe(target);
		expect(result).toStrictEqual(expected);
	}
}

it("merge combines containers in place, last defined value wins", () => {
	expectTypeOf(merge).toEqualTypeOf<Combine>();
	cases(merge, [
		[
			{ a: [{ b: 2 }], d: 1 },
			[{ a: [{ c: 3 }] }],
			{ a: [{ b: 2, c: 3 }], d: 1 },
		],
		[{ a: {}, b: [1] }, [{ a: [2], b: { x: 3 } }], { a: [2], b: { x: 3 } }],
		[{ a: [1, 2] }, [{ a: [3, 4] }, { a: [5, undefined] }], { a: [5, 4] }],
		[{ a: 1 }, [{ a: undefined, b: undefined }], { a: 1, b: undefined }],
		[[1, 2], [{ length: 1 }], [1]],
	]);
	const inherited = { keep: 1, child: { old: 1 } };
	const target = Object.create(inherited) as object;
	merge(target, { keep: undefined, child: { added: 2 } });
	expect(Object.hasOwn(target, "keep")).toBe(false);
	expect(target).toStrictEqual({ child: { added: 2 } });
	expect(inherited.child).toEqual({ old: 1 });
});

it("defaults fills shallowly and shares source values", () => {
	expectTypeOf(defaults).toEqualTypeOf<Combine>();
	const source = { child: { b: 2 }, list: [1] };
	cases(defaults, [
		[{ a: 1 }, [{ a: 3, b: 2 }], { a: 1, b: 2 }],
		[
			{ a: undefined },
			[{ a: 1 }, { a: 2, b: undefined }],
			{ a: 1, b: undefined },
		],
		[{ child: {}, list: [] }, [source], { child: {}, list: [] }],
		[[undefined, 2], [[1, 3, 4]], [1, 2, 4]],
	]);
	const out = defaults<Partial<typeof source>>({}, source);
	expect(out.child).toBe(source.child);
	expect(out.list).toBe(source.list);
});

it("defaultsDeep fills matching containers and keeps existing values", () => {
	expectTypeOf(defaultsDeep).toEqualTypeOf<Combine>();
	const date = new Date(0);
	cases(defaultsDeep, [
		[{ a: { b: 2 } }, [{ a: { b: 1, c: 3 } }], { a: { b: 2, c: 3 } }],
		[
			{ a: undefined },
			[{ a: 1 }, { a: 2, b: undefined }],
			{ a: 1, b: undefined },
		],
		[{ a: {}, b: [1] }, [{ a: [2], b: { x: 3 } }], { a: {}, b: [1] }],
		[{ a: date }, [{ a: { x: 1 } }], { a: date }],
		[{ a: [1] }, [{ a: [9, 2] }, { a: [3, 4, 5] }], { a: [1, 2, 5] }],
	]);
});

const fills = [
	{ name: "defaults", combine: defaults },
	{ name: "defaultsDeep", combine: defaultsDeep },
];
const helpers = [{ name: "merge", combine: merge }, ...fills];

it.each(helpers)("$name skips non-objects, assigns leaves", ({ combine }) => {
	const fn = Object.assign(() => 1, { ignored: 1 });
	const skipped = [undefined, null, false, 1, "x", 1n, Symbol(), fn];
	expect(combine({}, ...skipped, { a: 1 })).toStrictEqual({ a: 1 });
	class Config {}
	const leaves = [
		null,
		false,
		NaN,
		-0,
		Infinity,
		"",
		"🌱",
		1n,
		Symbol(),
		fn,
		new Config(),
		new Date(0),
		/a/,
		new Map(),
		new Set(),
		new Uint8Array(1),
		new ArrayBuffer(1),
		[1].values(),
		Promise.resolve(1),
	];
	for (const value of leaves) {
		expect(combine<{ x?: unknown }>({}, { x: value }).x).toBe(value);
	}
});

it.each(helpers)("$name writes enumerable own keys", ({ combine }) => {
	const key = Symbol("existing");
	const added = Symbol("added");
	const hidden = Symbol("hidden");
	const source = Object.assign(Object.create({ inherited: 1 }) as object, {
		x: 1,
		[key]: 2,
		[added]: 3,
	});
	Object.defineProperty(source, "hidden", { value: 4 });
	Object.defineProperty(source, hidden, { value: 5 });
	let written: number | undefined;
	const target = {
		set x(value: number) {
			written = value;
		},
	};
	for (const prop of [key, "prototype"]) {
		Object.defineProperty(target, prop, { writable: true });
	}
	combine(target, source, { prototype: 2 });
	expect(written).toBe(1);
	expect(Reflect.ownKeys(target)).toEqual(["x", "prototype", key, added]);
	expect(Object.getOwnPropertyDescriptor(target, added)?.value).toBe(3);
	for (const prop of [key, "prototype"]) {
		expect(Object.getOwnPropertyDescriptor(target, prop)).toStrictEqual({
			value: 2,
			writable: true,
			enumerable: false,
			configurable: false,
		});
	}
});

it.each(helpers)("$name checks targets and array bounds", ({ combine }) => {
	for (const target of [null, undefined, 1, "x", () => 1]) {
		expect(() => combine(target as never, {})).toThrow(TypeError);
	}
	expect(() => combine([], { 2: 1 })).toThrow(RangeError);
	expect(combine([], { 0: 1 })).toStrictEqual([1]);
});

it("merge refuses read-only replacements and array length growth", () => {
	const target = Object.defineProperty({}, "prototype", {
		value: 1,
		configurable: true,
	});
	const getter = {
		get a() {
			return 1;
		},
	};
	expect(() => merge(target, { prototype: 2 })).toThrow(TypeError);
	expect(() => merge(Object.freeze({ a: 1 }), { a: 2 })).toThrow(TypeError);
	expect(() => merge(getter, { a: 2 })).toThrow(TypeError);
	expect(() => merge([], { length: 2 })).toThrow(RangeError);
});

it("merge fills a frozen target's object child", () => {
	const frozen = Object.freeze({
		db: { host: "a" } as Record<string, unknown>,
	});
	expect(merge(frozen, { db: { port: 1 } }).db).toEqual({
		host: "a",
		port: 1,
	});
});

const specialKeys = ["__proto__", "constructor", "prototype"];

function data(value: unknown) {
	return { value, writable: true, enumerable: true, configurable: true };
}

it("merge writes special keys as data and protects constructors", () => {
	class Config {}
	const target = {
		constructor: Config,
		get prototype() {
			return Config.prototype;
		},
	};
	const payload = { prototype: { added: 1 } };
	merge(target, { constructor: payload, prototype: { added: 1 } });
	expect(target.constructor).toBe(Config);
	expect(Object.getOwnPropertyDescriptor(target, "prototype")).toStrictEqual(
		data({ added: 1 }),
	);
	expect(new Config()).not.toHaveProperty("added");
	for (const key of specialKeys) {
		for (const value of [undefined, payload]) {
			const nested = {};
			merge({ nested }, { nested: { [key]: value } });
			expect(Object.getPrototypeOf(nested)).toBe(Object.prototype);
			expect(Object.getOwnPropertyDescriptor(nested, key)).toStrictEqual(
				data(value),
			);
		}
	}
});

it.each(fills)("$name distinguishes inherited defaults", ({ combine }) => {
	class Config {
		get id(): undefined {
			return undefined;
		}
	}
	const child = { old: 1 };
	Object.assign(Config.prototype, {
		child,
		toString: Object.prototype.toString,
	});
	const target = new Config();
	combine(target, { id: 1, child: { x: 1 }, toString: 2 });
	expect(Reflect.ownKeys(target)).toEqual([]);
	expect(child).toStrictEqual({ old: 1 });
	const source = { toString: 1, constructor: 2 };
	for (const input of [{}, runInNewContext("({})") as object]) {
		combine(input, source);
		expect(Object.entries(input)).toEqual(Object.entries(source));
	}
});

it.each(fills)("$name preserves writable symbol descriptors", ({ combine }) => {
	for (const enumerable of [false, true]) {
		const key = Symbol("default");
		const target = Object.defineProperty({}, key, {
			value: undefined,
			writable: true,
			enumerable,
		});
		expect(combine(target, { [key]: 7 })).toBe(target);
		expect(Object.getOwnPropertyDescriptor(target, key)).toStrictEqual({
			value: 7,
			writable: true,
			enumerable,
			configurable: false,
		});
	}
});

it.each(fills)("$name keeps values and getter symbols", ({ combine }) => {
	const key = Symbol("readonly");
	const kept = Symbol("kept");
	const target = {
		a: null,
		b: false,
		[kept]: 1,
		get [key]() {
			return undefined;
		},
	};
	combine(target, { a: 1, b: 2, [kept]: 3, [key]: 4 });
	expect(target).toStrictEqual({
		a: null,
		b: false,
		[kept]: 1,
		[key]: undefined,
	});
});

it.each(fills)("$name skips inherited or own __proto__", ({ combine }) => {
	const source = { ["__proto__"]: { added: 1 } };
	const target = { ["__proto__"]: {} };
	combine(target, source);
	expect(
		Object.getOwnPropertyDescriptor(target, "__proto__")?.value,
	).toStrictEqual({});
	const ordinary = combine({}, source);
	expect(Object.hasOwn(ordinary, "__proto__")).toBe(false);
	expect(Object.getPrototypeOf(ordinary)).toBe(Object.prototype);
	expect(ordinary).not.toHaveProperty("added");
	const bare = combine(Object.create(null) as object, source);
	expect(Object.getPrototypeOf(bare)).toBeNull();
	expect(Object.getOwnPropertyDescriptor(bare, "__proto__")).toStrictEqual(
		data({ added: 1 }),
	);
});

it.each(fills)("$name defines special data safely", ({ combine }) => {
	for (const key of specialKeys) {
		const target = Object.create(null) as object;
		Object.defineProperty(target, key, data(undefined));
		combine(target, { [key]: 1 });
		expect(Object.getOwnPropertyDescriptor(target, key)).toStrictEqual(data(1));
	}
	const child = {};
	const getter = {
		get prototype() {
			return child;
		},
	};
	const target = {
		get prototype() {
			return child;
		},
		set prototype(_value: object) {
			throw new Error("called setter");
		},
		set constructor(_value: object) {
			throw new Error("called setter");
		},
	};
	const source = { constructor: { prototype: { x: 1 } }, prototype: { x: 1 } };
	combine(getter, { prototype: source.prototype });
	expect(getter.prototype).toBe(child);
	combine(target, source);
	expect(target.prototype).toBe(child);
	expect(child).toStrictEqual({});
	expect(Object.getOwnPropertyDescriptor(target, "constructor")).toStrictEqual(
		data(source.constructor),
	);
	if (combine === defaultsDeep) {
		expect(target.constructor).not.toBe(source.constructor);
	}
});

it("defaultsDeep respects the prototype of a copied array", () => {
	for (const proto of [null, {}]) {
		const rows = Object.setPrototypeOf([], proto) as unknown[];
		Object.defineProperty(rows, "__proto__", data(1));
		const { list } = defaultsDeep<{ list?: unknown[] }>({}, { list: rows });
		expect(Object.getPrototypeOf(list)).toBe(proto);
		expect(Object.getOwnPropertyDescriptor(list, "__proto__")).toStrictEqual(
			proto === null ? data(1) : undefined,
		);
	}
});

const deep = [
	{ name: "merge", combine: merge },
	{ name: "defaultsDeep", combine: defaultsDeep },
];

it.each(deep)("$name copies sparse arrays and symbols", ({ combine }) => {
	class Rows extends Array<number> {}
	const key = Symbol("nested");
	const bare = Object.assign(Object.create(null) as object, { x: 1 });
	const rows = Object.assign(new Rows(1, 2), { [key]: bare });
	const source = {
		rows,
		list: sparse(4, { 0: 1, 2: 3 }),
		tail: [1, undefined],
	};
	const out = combine<Partial<typeof source>>({}, source);
	expect(out.rows).toBeInstanceOf(Rows);
	expect(out.rows).not.toBe(rows);
	expect([...(out.rows ?? [])]).toEqual([1, 2]);
	expect(out.rows?.[key]).not.toBe(bare);
	expect(Object.getPrototypeOf(out.rows?.[key])).toBeNull();
	expect(out.rows?.[key]).toEqual({ x: 1 });
	expect(out.list).toStrictEqual(sparse(4, { 0: 1, 2: 3 }));
	expect(out.tail).toHaveLength(2);
	if (combine === merge) expect(out.tail).toStrictEqual([1, undefined]);
	const child = {};
	const existing = Object.assign([], { [key]: child });
	expect(combine(existing, rows)[key]).toBe(child);
	expect(child).toEqual({ x: 1 });
});

it.each(deep)("$name preserves sparse array sizes and holes", ({ combine }) => {
	for (const length of [1, 3, 16, 128]) {
		const source = sparse(length, { 0: 1, [length - 1]: 2 });
		const out = combine<{ list?: unknown[] }>({}, { list: source });
		expect(out.list).toHaveLength(length);
		expect(out.list).toStrictEqual(source);
	}
});

it("defaultsDeep keeps holes when filling an existing sparse array", () => {
	expect(
		defaultsDeep({ list: [1] }, { list: sparse(3, { 0: 9, 2: 3 }) }),
	).toStrictEqual({ list: sparse(3, { 0: 1, 2: 3 }) });
});

it.each(deep)(
	"$name copies foreign and local arrays with the same keys",
	({ combine }) => {
		const source =
			"Object.assign([1], { constructor: 3, toString: 6, slice: undefined })";
		const local = Object.assign([1], {
			constructor: 3,
			toString: 6,
			slice: undefined,
		});
		const copiedKeys = (list: unknown) =>
			Object.keys((combine({}, { list }) as { list: object }).list);
		expect(copiedKeys(runInNewContext(source))).toEqual(copiedKeys(local));
	},
);

it.each(deep)(
	"$name keeps constructor.prototype payloads off Object.prototype",
	({ combine }) => {
		try {
			const out = combine(
				{},
				JSON.parse('{"constructor":{"prototype":{"polluted":1}}}'),
			);
			expect(({} as Record<string, unknown>).polluted).toBeUndefined();
			expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
		} finally {
			Reflect.deleteProperty(Object.prototype, "polluted");
		}
	},
);

it("defaultsDeep replaces a setter-only prototype with own data", () => {
	const target = {
		set prototype(_value: number) {
			throw new Error("called setter");
		},
	};
	defaultsDeep(target, { prototype: 7 });
	expect(Object.getOwnPropertyDescriptor(target, "prototype")).toStrictEqual(
		data(7),
	);
});

it.each([1, null, new Date(0)])(
	"defaultsDeep keeps an existing value of %s",
	(value) => {
		expect(defaultsDeep({ a: value }, { a: { b: 2 } })).toStrictEqual({
			a: value,
		});
	},
);

it("defaultsDeep fills nested symbols in an existing or copied container", () => {
	for (const make of [() => ({}), () => []]) {
		const key = Symbol("nested");
		const value = Symbol("value");
		const source = Object.assign(make(), { [key]: { [value]: 3 } });
		const target = Object.assign(make(), { [key]: {} });
		const out = defaultsDeep(
			{ existing: target },
			{ existing: source, copied: source },
		);
		expect(out).toStrictEqual({
			existing: Object.assign(make(), { [key]: { [value]: 3 } }),
			copied: Object.assign(make(), { [key]: { [value]: 3 } }),
		});
		expect(target[key]).not.toBe(source[key]);
	}
});

it.each(fills)(
	"$name rejects nonwritable special data descriptors",
	({ combine }) => {
		for (const key of specialKeys) {
			const target = Object.create(null) as object;
			const descriptor = {
				value: undefined,
				writable: false,
				enumerable: true,
				configurable: true,
			};
			Object.defineProperty(target, key, descriptor);
			expect(() => combine(target, { [key]: 1 })).toThrow(TypeError);
			expect(Object.getOwnPropertyDescriptor(target, key)).toStrictEqual(
				descriptor,
			);
		}
	},
);

it.each(helpers)(
	"$name runs own symbol setters and preserves accessors",
	({ combine }) => {
		const key = Symbol("own");
		let stored: unknown;
		let reads = 0;
		const calls: unknown[] = [];
		const get = () => {
			reads++;
			return stored;
		};
		const set = (value: unknown) => {
			calls.push(value);
			stored = value;
		};
		const descriptor = { get, set, enumerable: true, configurable: true };
		const target = {};
		Object.defineProperty(target, key, descriptor);
		expect(combine(target, { [key]: 5 })).toBe(target);
		expect(reads).toBe(1);
		expect(calls).toStrictEqual([5]);
		expect(Object.getOwnPropertyDescriptor(target, key)).toStrictEqual(
			descriptor,
		);
	},
);

it.each(helpers)(
	"$name ignores inherited setters for new symbols",
	({ combine }) => {
		for (const value of [7, { x: 1 }]) {
			const key = Symbol("inherited");
			const calls: unknown[] = [];
			const proto = {};
			const set = (input: unknown) => {
				calls.push(input);
			};
			Object.defineProperty(proto, key, {
				set,
				enumerable: true,
				configurable: true,
			});
			const target = Object.create(proto) as Record<symbol, unknown>;
			expect(combine(target, { [key]: value })).toBe(target);
			expect(calls).toStrictEqual([]);
			expect(Object.hasOwn(target, key)).toBe(true);
			const descriptor = Object.getOwnPropertyDescriptor(target, key);
			if (typeof value === "object" && combine !== defaults)
				expect(descriptor?.value).not.toBe(value);
			expect(descriptor).toStrictEqual(data(value));
		}
	},
);

it("defaultsDeep keeps existing children across source cycles", () => {
	const source = { child: { added: 1 } };
	const sourceChild = source.child as { added: number; parent?: object };
	sourceChild.parent = source;
	const child = { keep: 2 };
	const target = { child };
	expect(defaultsDeep(target, source)).toBe(target);
	expect(target.child).toBe(child);
	expect(child).toStrictEqual({ keep: 2, added: 1, parent: target });
	expect(sourceChild.parent).toBe(source);

	const cyclic = { added: 1 } as {
		added: number;
		self?: object;
		ref?: object;
	};
	cyclic.self = cyclic;
	cyclic.ref = cyclic;
	const inner = { keepInner: true } as {
		keepInner: boolean;
		self?: object;
		ref?: object;
		added?: number;
	};
	const outer = { keepOuter: true, self: inner } as {
		keepOuter: boolean;
		self?: object;
		ref?: object;
		added?: number;
	};
	expect(defaultsDeep({ child: outer }, { child: cyclic })).toStrictEqual({
		child: outer,
	});
	expect(outer.self).toBe(inner);
	expect(inner.self).toBe(inner);
	expect(outer.ref).toBe(outer);
	expect(inner.ref).toBe(inner);
	expect(outer).toStrictEqual({
		keepOuter: true,
		self: inner,
		added: 1,
		ref: outer,
	});
	expect(inner).toStrictEqual({
		keepInner: true,
		self: inner,
		added: 1,
		ref: inner,
	});
	expect(cyclic.self).toBe(cyclic);
	expect(cyclic.ref).toBe(cyclic);
});

it("merge keeps its writable and read-only child cycle behavior", () => {
	const source = { child: { added: 1 } } as {
		child: { added: number; self?: object };
	};
	source.child.self = source.child;
	const inner = { keepInner: true } as {
		keepInner: boolean;
		added?: number;
		self?: object;
	};
	const outer = { keepOuter: true, self: inner } as {
		keepOuter: boolean;
		self?: object;
		added?: number;
	};
	expect(merge({ child: outer }, source).child).toBe(outer);
	expect(outer.self).toBe(outer);
	expect(outer.added).toBe(1);
	expect(inner).toStrictEqual({ keepInner: true });

	const readonly: { self?: object; added?: number } = {};
	const readonlyInner = { keepInner: true } as {
		keepInner: boolean;
		added?: number;
		self?: object;
	};
	Object.defineProperty(readonly, "self", {
		value: readonlyInner,
		writable: false,
		enumerable: true,
		configurable: true,
	});
	expect(merge({ child: readonly }, source).child).toBe(readonly);
	expect(readonly.self).toBe(readonlyInner);
	expect(readonlyInner.added).toBe(1);
	expect(readonlyInner.self).toBe(readonly);
	expect(source.child.self).toBe(source.child);
});

it("defaultsDeep copies explicit undefined into missing slots only", () => {
	expect(defaultsDeep({}, { missing: undefined })).toStrictEqual({
		missing: undefined,
	});
	const source = sparse(4, { 0: 9, 1: undefined, 3: 3 });
	const { list } = defaultsDeep<{ list?: unknown[] }>(
		{ list: [1] },
		{ list: source },
	);
	expect(list).toStrictEqual(sparse(4, { 0: 1, 1: undefined, 3: 3 }));
	expect(Object.hasOwn(list ?? [], 1)).toBe(true);
	expect(Object.hasOwn(list ?? [], 2)).toBe(false);
	const existing = { config: { stored: 1 } } as {
		config: { stored?: number; later?: number; explicit?: undefined };
	};
	defaultsDeep(
		existing,
		{ config: { stored: 2, later: undefined } },
		{ config: { later: 3, explicit: undefined } },
	);
	expect(existing.config).toStrictEqual({
		stored: 1,
		later: 3,
		explicit: undefined,
	});
});

it("defaultsDeep skips explicit undefined for keys already present", () => {
	const frozen = Object.freeze({ x: undefined }) as { x?: number };
	expect(defaultsDeep(frozen, { x: undefined })).toBe(frozen);
	expect(Object.getOwnPropertyDescriptor(frozen, "x")).toStrictEqual({
		value: undefined,
		writable: false,
		enumerable: true,
		configurable: false,
	});
	const calls: unknown[] = [];
	let stored: unknown;
	const target = {
		get x() {
			return stored;
		},
		set x(value: unknown) {
			calls.push(value);
			stored = value;
		},
	};
	defaultsDeep(target, { x: undefined }, { x: 5 });
	expect(calls).toStrictEqual([5]);
	expect(stored).toBe(5);
	const inherited = {};
	defaultsDeep(inherited, { toString: undefined });
	expect(
		Object.getOwnPropertyDescriptor(inherited, "toString"),
	).toBeUndefined();
	expect(inherited.toString).toBe(Object.prototype.toString);
});

it.each(deep)("$name closes cycles and separates copies", ({ combine }) => {
	const node: { self?: object; x?: number } = { x: 1 };
	node.self = node;
	const list: unknown[] = [];
	list.push(list);
	const source = { a: node, alias: node, b: node, c: node, list };
	const branch = { self: {} };
	const target = { a: branch, alias: branch };
	const out = combine<Partial<typeof source>>(target, source);
	expect(out.a).toBe(branch);
	expect(out.alias).toBe(branch);
	expect(branch).toHaveProperty("x", 1);
	if (combine === merge) {
		expect(branch.self).toBe(branch);
	} else {
		const existing = branch.self as { self?: object };
		expect(existing).not.toBe(branch);
		expect(branch.self).toBe(existing);
		expect(existing.self).toBe(existing);
		expect(existing).toHaveProperty("x", 1);
	}
	expect(out.b).not.toBe(out.c);
	for (const copy of [out.b, out.c]) {
		expect(copy).not.toBe(node);
		expect(copy?.x).toBe(1);
		expect(copy?.self).toBe(copy);
	}
	expect(out.list).not.toBe(list);
	expect(out.list).toHaveLength(1);
	expect(out.list?.[0]).toBe(out.list);
	for (const accessor of [false, true]) {
		const child: { self?: object } = {};
		const descriptor = accessor ? { get: () => child } : { value: child };
		const root = Object.defineProperty({}, "self", descriptor);
		expect(combine(root, node)).toBe(root);
		expect(Reflect.get(root, "self")).toBe(child);
		expect(child.self).toBe(combine === merge ? root : child);
		expect(child).toHaveProperty("x", 1);
	}
});
