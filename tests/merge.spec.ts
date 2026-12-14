import { runInNewContext } from "node:vm";
import { describe, expect, it, test, vi } from "vitest";
import {
	defaults,
	defaultsDeep,
	isPlainObject,
	merge,
} from "../src/object/index.ts";
import { sparse } from "./sparse.ts";

describe.each([
	{ name: "merge", combine: merge },
	{ name: "defaults", combine: defaults },
	{ name: "defaultsDeep", combine: defaultsDeep },
])("$name source key snapshot", ({ name, combine }) => {
	it("filters each own key once before reading live values in string then symbol order", () => {
		const firstSymbol = Symbol("first");
		const lastSymbol = Symbol("last");
		const added = Symbol("added");
		const events: string[] = [];
		const source = {
			get first() {
				Reflect.deleteProperty(source, "deleted");
				Object.assign(source, { added: 5, [added]: 6, [lastSymbol]: 7 });
				return 1;
			},
			deleted: 2,
			blocked: 3,
			[firstSymbol]: 4,
			[lastSymbol]: 5,
		};
		Object.setPrototypeOf(source, { deleted: 8 });
		Object.defineProperty(source, "hidden", { value: 9 });
		const order = [
			firstSymbol,
			"first",
			"deleted",
			lastSymbol,
			"hidden",
			"blocked",
		];
		const proxy = new Proxy(source, {
			ownKeys() {
				events.push("ownKeys");
				return order;
			},
			getOwnPropertyDescriptor(target, key) {
				events.push(`descriptor ${String(key)}`);
				return Reflect.getOwnPropertyDescriptor(target, key);
			},
			get(target, key, receiver) {
				events.push(`get ${String(key)}`);
				return Reflect.get(target, key, receiver);
			},
		});
		const result = combine({ blocked: 0 }, proxy);
		expect(events).toEqual([
			"ownKeys",
			...order.map((key) => `descriptor ${String(key)}`),
			"get first",
			"get deleted",
			...(name === "merge" ? ["get blocked"] : []),
			"get Symbol(first)",
			"get Symbol(last)",
		]);
		expect(result).toEqual({
			first: 1,
			deleted: 8,
			blocked: name === "merge" ? 3 : 0,
			[firstSymbol]: 4,
			[lastSymbol]: 7,
		});
	});
});

it("merge links a source root back to the existing target", () => {
	const source: { self?: object } = {};
	source.self = source;
	const out = merge<{ self?: object }>({ self: {} }, source);
	expect(out.self).toBe(out);
});

describe.each([
	{ name: "merge", combine: merge },
	{ name: "defaultsDeep", combine: defaultsDeep },
])("$name source topology", ({ name, combine }) => {
	it("fills a cyclic child without replacing a read-only property", () => {
		const source: { self?: object; x: number } = { x: 1 };
		source.self = source;
		const child: { x?: number } = {};
		const target = Object.defineProperty({}, "self", { value: child });
		expect(combine(target, source)).toBe(target);
		expect(Object.getOwnPropertyDescriptor(target, "self")?.value).toBe(child);
		expect(child.x).toBe(1);
	});

	it("resolves nested cycles and keeps sibling copies separate", () => {
		const source: { self?: object } = {};
		source.self = source;
		const child: { self?: object } = {};
		const branch = { self: child };
		const out = combine<{ a: typeof branch; b?: typeof branch }>(
			{ a: branch },
			{ a: source, b: source },
		);
		expect(out.a).toBe(branch);
		expect(out.a.self).toBe(name === "merge" ? branch : child);
		expect(out.b).not.toBe(branch);
		expect(out.b?.self).toBe(out.b);
	});

	it("keeps the prototype of a copied array subtree", () => {
		class Rows extends Array<number> {}
		const rows = new Rows(1, 2);
		Object.defineProperty(Rows.prototype, "0", {
			get() {
				throw new Error("read inherited index");
			},
		});
		const out = combine<{ rows?: Rows }>({}, { rows });
		expect(out.rows).toBeInstanceOf(Rows);
		expect(out.rows).not.toBe(rows);
		expect([...(out.rows ?? [])]).toEqual([1, 2]);
	});

	it("respects a proxy that rejects array length assignment", () => {
		const array: unknown[] = [];
		const set = vi.fn(
			(
				target: unknown[],
				key: PropertyKey,
				value: unknown,
				receiver: unknown,
			) => key !== "length" && Reflect.set(target, key, value, receiver),
		);
		const target = new Proxy(array, { set });
		expect(() => combine(target, new Array(1024))).toThrow(TypeError);
		expect(set).toHaveBeenCalledExactlyOnceWith(array, "length", 1024, target);
		expect(array.length).toBe(0);
		expect(Reflect.ownKeys(array)).toEqual(["length"]);
	});
});

test.for([
	{ name: "defaults", fill: defaults },
	{ name: "defaultsDeep", fill: defaultsDeep },
])("$name skips an own __proto__ before reading it", ({ fill }) => {
	const target = { ["__proto__"]: {} };
	fill(target, { ["__proto__"]: { x: 1 } });
	expect(target.__proto__).toEqual({});
	const accessor = Object.defineProperty({}, "__proto__", {
		get() {
			throw new Error("read skipped key");
		},
	});
	expect(fill(accessor, { ["__proto__"]: { x: 1 } })).toBe(accessor);
});

it("defaultsDeep fills a cyclic child without replacing its getter", () => {
	const source: { self?: object; ok: number } = { ok: 1 };
	source.self = source;
	const child: { self?: object } = {};
	const target = {
		get self() {
			return child;
		},
	};
	expect(defaultsDeep(target, source)).toBe(target);
	expect(target.self).toBe(child);
	expect(child.self).toBe(child);
	expect(target).toHaveProperty("ok", 1);
});

it("defaultsDeep fills a cyclic child of a frozen target", () => {
	const source: { self?: object } = {};
	source.self = source;
	const child: { self?: object } = {};
	const target = Object.freeze({ self: child });
	expect(defaultsDeep(target, source)).toBe(target);
	expect(target.self).toBe(child);
	expect(child.self).toBe(child);
});

it("defaultsDeep restores the outer cycle destination after filling existing children", () => {
	const source: Record<string, unknown> = {};
	source.self = source;
	source.peer = source;
	source.later = { back: source };
	source.value = 9;
	const child: Record<string, unknown> = { value: 1 };
	const peer: Record<string, unknown> = { value: 2 };
	const target = { self: child, peer, later: {} as { back?: object } };

	expect(defaultsDeep(target, source)).toBe(target);
	expect(target.self).toBe(child);
	expect(target.peer).toBe(peer);
	expect(child.self).toBe(child);
	expect(peer.self).toBe(peer);
	expect(child.value).toBe(1);
	expect(peer.value).toBe(2);
	expect(target.later.back).toBe(target);
});

it("defaultsDeep fills a cyclic array returned by an accessor without calling its setter", () => {
	const source: unknown[] = [];
	source.push(source, 7);
	const child: unknown[] = [];
	const set = vi.fn();
	const target: unknown[] = [];
	Object.defineProperty(target, "0", {
		get: () => child,
		set,
	});

	defaultsDeep(target, source);
	expect(set).not.toHaveBeenCalled();
	expect(target[0]).toBe(child);
	expect(child[0]).toBe(child);
	expect(child[1]).toBe(7);
});

it("defaultsDeep visits a newly copied pair only once per source argument", () => {
	const read = vi.fn(() => undefined);
	const shared = {
		get leaf() {
			return read();
		},
	};
	const target = {
		first: undefined as object | undefined,
		get alias() {
			return this.first;
		},
	};

	defaultsDeep(target, { first: shared, alias: shared });
	expect(target.alias).toBe(target.first);
	expect(read).toHaveBeenCalledTimes(1);
});

it("merge writes special data keys without reading their getters", () => {
	class Example {}
	let reads = 0;
	const target = {
		get prototype() {
			reads++;
			return Example.prototype;
		},
	};
	merge(target, { prototype: { added: 1 } });
	expect(reads).toBe(0);
	expect(Object.getOwnPropertyDescriptor(target, "prototype")?.value).toEqual({
		added: 1,
	});
	expect(new Example()).not.toHaveProperty("added");
});

it("defaultsDeep does not descend through special getters", () => {
	class Example {}
	const target = {
		get prototype() {
			return Example.prototype;
		},
	};
	expect(defaultsDeep(target, { prototype: { added: 1 } })).toBe(target);
	expect(target.prototype).toBe(Example.prototype);
	expect(new Example()).not.toHaveProperty("added");
});

it.each(["constructor", "prototype"])(
	"defaultsDeep replaces a setter-only %s with an own data property",
	(key) => {
		const target = {
			set [key](_value: number) {
				throw new Error("called setter");
			},
		};
		defaultsDeep(target, { [key]: 7 });
		expect(Object.getOwnPropertyDescriptor(target, key)).toEqual({
			value: 7,
			writable: true,
			enumerable: true,
			configurable: true,
		});
	},
);

it("defaultsDeep fills a special accessor pair that reads undefined", () => {
	const target = {
		get constructor(): object | undefined {
			return undefined;
		},
		set constructor(_value: object | undefined) {
			throw new Error("called setter");
		},
	};
	const source = { constructor: { added: 1 } };
	expect(defaultsDeep(target, source)).toBe(target);
	expect(Object.getOwnPropertyDescriptor(target, "constructor")).toEqual({
		value: { added: 1 },
		writable: true,
		enumerable: true,
		configurable: true,
	});
	expect(target.constructor).not.toBe(source.constructor);
});

it("defaultsDeep does not descend through a defined special accessor pair", () => {
	const nested = {};
	const target = {
		get prototype() {
			return nested;
		},
		set prototype(_value: object) {
			throw new Error("called setter");
		},
	};
	expect(defaultsDeep(target, { prototype: { added: 1 } })).toBe(target);
	expect(target.prototype).toBe(nested);
	expect(nested).toEqual({});
});

test.for([
	{ name: "defaults", fill: defaults },
	{ name: "defaultsDeep", fill: defaultsDeep },
])("$name refuses to fill own nonwritable data", ({ fill }) => {
	for (const key of [
		"value",
		"constructor",
		"prototype",
		"__proto__",
		Symbol(),
	]) {
		for (const configurable of [true, false]) {
			const descriptor = {
				value: undefined,
				writable: false,
				enumerable: false,
				configurable,
			};
			const target = Object.defineProperty(
				Object.create(null),
				key,
				descriptor,
			);
			const defined = Object.defineProperty(Object.create(null), key, {
				...descriptor,
				value: 1,
			});
			expect(() => fill(target, { [key]: 4 })).toThrow(TypeError);
			expect(Object.getOwnPropertyDescriptor(target, key)).toEqual(descriptor);
			expect(fill(defined, { [key]: 4 })).toBe(defined);
			expect(Object.getOwnPropertyDescriptor(defined, key)).toEqual({
				...descriptor,
				value: 1,
			});
		}
	}
});

it("defaultsDeep refuses to fill a nested nonwritable slot", () => {
	const descriptor = { value: undefined, configurable: true };
	const child = Object.defineProperty({}, "prototype", descriptor);
	const target = { child };
	expect(() =>
		defaultsDeep(target, { child: { prototype: { leaf: 1 } } }),
	).toThrow(TypeError);
	expect(target.child).toBe(child);
	expect(Object.getOwnPropertyDescriptor(child, "prototype")).toEqual({
		...descriptor,
		enumerable: false,
		writable: false,
	});
	expect(() =>
		defaultsDeep(target, { child: { prototype: undefined } }),
	).toThrow(TypeError);
});

test.for([
	{ name: "defaults", fill: defaults },
	{ name: "defaultsDeep", fill: defaultsDeep },
])(
	"$name skips inherited and protected getter-only keys before either read",
	({ fill }) => {
		const error = new Error("unexpected getter");
		const key = Symbol();
		const get = vi.fn(() => {
			throw error;
		});
		const target = Object.create(
			Object.defineProperty({}, key, { get }),
		) as object;
		Object.defineProperty(target, "constructor", { get });
		const source = {
			get constructor() {
				throw error;
			},
			get [key]() {
				throw error;
			},
		};

		expect(fill(target, source)).toBe(target);
		expect(get).not.toHaveBeenCalled();
		expect(Object.hasOwn(target, key)).toBe(false);
		expect(Object.getOwnPropertyDescriptor(target, "constructor")?.get).toBe(
			get,
		);
	},
);

it("defaults skips an own getter-only key before reading the source", () => {
	const read = vi.fn(() => {
		throw new Error("unexpected getter");
	});
	const target = Object.defineProperty({}, "branch", { get: read });
	const source = Object.defineProperty({}, "branch", {
		get: read,
		enumerable: true,
	});

	expect(defaults(target, source)).toBe(target);
	expect(read).not.toHaveBeenCalled();
});

it("defaultsDeep skips accessors with neither a getter nor a setter", () => {
	for (const key of ["x", Symbol()]) {
		const target = Object.defineProperty({}, key, {
			get: undefined,
			set: undefined,
		});
		const source = {
			get [key]() {
				throw new Error("source read");
			},
		};
		expect(defaultsDeep(target, source)).toBe(target);
	}
});

it("defaultsDeep checks the source before reading an own getter-only child", () => {
	const order: string[] = [];
	const key = Symbol();
	const child = [1];
	const target = {
		get [key]() {
			order.push("target child");
			return child;
		},
	};

	defaultsDeep(target, {
		get [key]() {
			order.push("scalar source");
			return 2;
		},
	});
	defaultsDeep(target, {
		get [key]() {
			order.push("array source");
			return [9, 2];
		},
	});

	expect(order).toEqual(["scalar source", "array source", "target child"]);
	expect(child).toEqual([1, 2]);
	expect(Object.getOwnPropertyDescriptor(target, key)?.get).toBeTypeOf(
		"function",
	);
});

it("defaultsDeep only considers own enumerable source getters for traversal", () => {
	const read = vi.fn(() => {
		throw new Error("unexpected getter");
	});
	const key = Symbol();
	const prototype = Object.defineProperty({}, "hidden", {
		get: read,
		enumerable: true,
	});
	const source = Object.create(prototype) as object;
	Object.defineProperty(source, key, { get: read });
	const target = Object.defineProperties(
		{},
		{
			hidden: { get: read },
			[key]: { get: read },
		},
	);

	expect(defaultsDeep(target, source)).toBe(target);
	expect(read).not.toHaveBeenCalled();
});

it("defaultsDeep propagates the first required getter error", () => {
	const sourceError = new Error("source getter");
	const targetError = new Error("target getter");
	const get = vi.fn(() => {
		throw targetError;
	});
	const child = Object.defineProperty({}, "branch", { get });
	const target = { child };
	const brokenSource = {
		get branch() {
			throw sourceError;
		},
	};

	expect(defaultsDeep(target, { child: { branch: 1 } })).toBe(target);
	expect(() => defaultsDeep(target, { child: brokenSource })).toThrow(
		sourceError,
	);
	expect(get).not.toHaveBeenCalled();
	expect(() => defaultsDeep(target, { child: { branch: {} } })).toThrow(
		targetError,
	);
	expect(get).toHaveBeenCalledTimes(1);
});

it("defaultsDeep fills a writable slot installed during the source read", () => {
	const read = vi.fn(() => ({}));
	const target = Object.defineProperty({}, "branch", {
		get: read,
		configurable: true,
	});
	const value = { leaf: 1 };
	const source = vi.fn(() => {
		Object.defineProperty(target, "branch", {
			writable: true,
			value: undefined,
		});
		return value;
	});
	defaultsDeep(target, {
		get branch() {
			return source();
		},
	});
	expect(source).toHaveBeenCalledTimes(1);
	expect(read).not.toHaveBeenCalled();
	const filled: unknown = Object.getOwnPropertyDescriptor(
		target,
		"branch",
	)?.value;
	expect(filled).toEqual(value);
	expect(filled).not.toBe(value);
});

it("defaultsDeep never follows a getter inherited during the source read", () => {
	const child = {};
	const target = Object.create({
		get branch() {
			return child;
		},
	}) as object;
	const own = vi.fn(() => ({}));
	Object.defineProperty(target, "branch", { get: own, configurable: true });
	defaultsDeep(target, {
		get branch() {
			Reflect.deleteProperty(target, "branch");
			return { added: 1 };
		},
	});
	expect(own).not.toHaveBeenCalled();
	expect(Object.hasOwn(target, "branch")).toBe(false);
	expect(child).toEqual({});
});

test.for([
	{ name: "merge", combine: merge },
	{ name: "defaults", combine: defaults },
	{ name: "defaultsDeep", combine: defaultsDeep },
])(
	"$name assigns own symbols and defines missing symbols",
	({ combine, name }) => {
		const own = Symbol("own");
		const inherited = Symbol("inherited");
		const value = { leaf: 1 };
		const order: string[] = [];
		const set = vi.fn(function (this: object, _value: object) {
			order.push("own setter");
		});
		const inheritedSet = vi.fn();
		const target = Object.create({
			set [inherited](value: object) {
				inheritedSet(value);
			},
		}) as object;
		Object.defineProperty(target, own, {
			get() {
				order.push("target getter");
				return undefined;
			},
			set,
		});
		const ownDescriptor = Object.getOwnPropertyDescriptor(target, own);

		expect(
			combine(target, {
				get [own]() {
					order.push("source getter");
					return value;
				},
				[inherited]: 3,
			}),
		).toBe(target);

		expect(order).toEqual(
			name === "merge"
				? ["source getter", "target getter", "own setter"]
				: ["target getter", "source getter", "own setter"],
		);
		expect(set).toHaveBeenCalledExactlyOnceWith({ leaf: 1 });
		expect(set.mock.contexts[0]).toBe(target);
		if (name !== "defaults") expect(set.mock.calls[0][0]).not.toBe(value);
		expect(Object.getOwnPropertyDescriptor(target, own)).toEqual(ownDescriptor);
		expect(inheritedSet).not.toHaveBeenCalled();
		expect(Object.getOwnPropertyDescriptor(target, inherited)).toEqual({
			value: 3,
			writable: true,
			enumerable: true,
			configurable: true,
		});
	},
);

it("merge refuses a required write to an own getter-only symbol", () => {
	const key = Symbol();
	const target = {
		get [key]() {
			return 1;
		},
	};
	const source = { [key]: 2 };

	expect(() => merge(target, source)).toThrow(TypeError);
	expect(Object.getOwnPropertyDescriptor(target, key)?.get).toBeTypeOf(
		"function",
	);
	expect(target[key]).toBe(1);
});

it("merge refuses a configurable nonwritable own symbol", () => {
	const key = Symbol();
	const target = Object.defineProperty({}, key, {
		value: 1,
		configurable: true,
	});
	expect(() => merge(target, { [key]: 2 })).toThrow(TypeError);
	expect(Object.getOwnPropertyDescriptor(target, key)?.value).toBe(1);
});

it("merge refuses configurable read-only special properties", () => {
	const target = Object.defineProperty({}, "prototype", {
		value: 1,
		configurable: true,
	});
	expect(() => merge(target, { prototype: 2 })).toThrow(TypeError);
	expect(Object.getOwnPropertyDescriptor(target, "prototype")?.value).toBe(1);
});

test.for([
	{ name: "defaults", fill: defaults },
	{ name: "defaultsDeep", fill: defaultsDeep },
])("$name fills keys inherited from a foreign Object.prototype", ({ fill }) => {
	const target = runInNewContext("({})") as object;
	fill(target, { constructor: 23, toString: 42 });
	expect(Object.keys(target)).toEqual(["constructor", "toString"]);
	expect(target).toMatchObject({ constructor: 23, toString: 42 });
});

test.for([
	{ name: "defaults", fill: defaults },
	{ name: "defaultsDeep", fill: defaultsDeep },
])("$name keeps inherited keys on a custom prototype", ({ fill }) => {
	const proto = Object.assign(Object.create(null) as object, {
		constructor: Object,
		x: 1,
	});
	const target = Object.create(proto) as { x: number };
	fill(target, { x: 2 });
	expect(target.x).toBe(1);
	expect(Object.hasOwn(target, "x")).toBe(false);
	expect(isPlainObject(target)).toBe(false);
});

it("defaultsDeep preserves own keys on copied null-prototype arrays", () => {
	const source = Object.assign(Object.setPrototypeOf([], null) as unknown[], {
		["__proto__"]: { x: 1 },
		constructor: 3,
		slice: 4,
	});
	const { list } = defaultsDeep<{ list?: unknown[] }>({}, { list: source });
	expect(Object.getPrototypeOf(list)).toBeNull();
	expect(Object.keys(list ?? {})).toEqual([
		"__proto__",
		"constructor",
		"slice",
	]);
	expect(Object.getOwnPropertyDescriptor(list, "__proto__")?.value).toEqual({
		x: 1,
	});
	expect(Object.getOwnPropertyDescriptor(list, "constructor")?.value).toBe(3);
	expect(Object.getOwnPropertyDescriptor(list, "slice")?.value).toBe(4);
});

it("defaultsDeep preserves own keys on copied arrays with a custom prototype", () => {
	const proto = {};
	const source = Object.setPrototypeOf(Object.assign([], { slice: 4 }), proto);
	Object.defineProperty(source, "__proto__", {
		value: { x: 1 },
		enumerable: true,
	});
	const { list } = defaultsDeep<{ list?: unknown[] }>({}, { list: source });
	expect(Object.getPrototypeOf(list)).toBe(proto);
	expect(Object.getOwnPropertyDescriptor(list, "slice")?.value).toBe(4);
	expect(Object.hasOwn(list ?? {}, "__proto__")).toBe(false);
});

test.for([
	{ name: "merge", combine: merge },
	{ name: "defaultsDeep", combine: defaultsDeep },
])(
	"$name refuses a huge sparse source with an object target",
	({ combine }) => {
		expect(() => combine({}, sparse(2 ** 32 - 1, { 0: 1 }))).toThrow(
			new RangeError("sparse array too large"),
		);
	},
);

it("merge creates own special keys for undefined sources", () => {
	const source = {
		constructor: undefined,
		["__proto__"]: undefined,
		prototype: undefined,
	};
	const out = merge({}, source);
	expect(Object.keys(out)).toEqual(Object.keys(source));
	expect(out).toStrictEqual(source);
});

it("merge updates writable special and symbol data without changing descriptors", () => {
	const key = Symbol("key");
	const target = {};
	for (const prop of ["prototype", key]) {
		Object.defineProperty(target, prop, { value: 1, writable: true });
	}
	merge(target, { prototype: 2, [key]: 3 });
	for (const [prop, value] of [
		["prototype", 2],
		[key, 3],
	] as const) {
		expect(Object.getOwnPropertyDescriptor(target, prop)).toEqual({
			value,
			writable: true,
			enumerable: false,
			configurable: false,
		});
	}
});

it("defaults keeps inherited class keys even when they equal Object.prototype values", () => {
	class Config {}
	Object.defineProperty(Config.prototype, "toString", {
		value: Object.prototype.toString,
		writable: true,
	});
	expect(
		Object.hasOwn(defaults(new Config(), { toString: "text" }), "toString"),
	).toBe(false);
});

/** A source `levels` levels deep, where each object holds the one below it under two keys. */
function sharedDag(levels: number): object {
	let dag: object = { leaf: 1 };
	for (let i = 0; i < levels; i++) dag = { a: dag, b: dag };
	return dag;
}

describe.each([
	{ name: "merge", combine: merge },
	{ name: "defaultsDeep", combine: defaultsDeep },
])("$name shared containers", ({ combine }) => {
	it.each([
		{ kind: "object", empty: {} },
		{ kind: "array", empty: [] },
	])(
		"stops expanding a DAG with empty $kind leaves past its budget",
		({ empty }) => {
			let dag: object = empty;
			for (let i = 0; i < 5; i++) dag = Array<object>(16).fill(dag);

			expect(() => combine([], dag)).toThrow(
				new RangeError(
					"input repeats shared objects past 500000 units of work",
				),
			);
		},
	);

	it("copies arrays from this realm and another realm with the same keys", () => {
		const source =
			"Object.assign([1], { constructor: 3, toString: 6, slice: undefined })";
		const copiedKeys = (list: unknown) =>
			Object.keys((combine({}, { list }) as { list: object }).list);
		expect(copiedKeys(runInNewContext(source))).toEqual(
			copiedKeys(new Function(`return ${source}`)()),
		);
	});

	it("fills a target with a cycle without replacing it", () => {
		const t: Record<string, unknown> = {};
		t.self = t;
		const s: Record<string, unknown> = { x: 1 };
		s.self = s;
		expect(combine(t, s)).toBe(t);
		expect(t.x).toBe(1);
		expect(t.self).toBe(t);
	});

	it("fills a shared target without replacing it", () => {
		const source = { leaf: 1 };
		const node = {};

		const out = combine({ a: node, b: node }, { a: source, b: source });

		expect(out.a).toBe(node);
		expect(out.b).toBe(node);
		expect(node).toEqual({ leaf: 1 });
	});

	it("bounds shared work, depth and sparse sources", () => {
		expect(() => combine({}, { dag: sharedDag(24) })).toThrow(
			new RangeError("input repeats shared objects past 500000 units of work"),
		);
		let deep: object = {};
		for (let i = 0; i < 1500; i++) deep = { a: deep };
		expect(() => combine({}, deep)).toThrow(RangeError);
		expect(() => combine({}, { a: sparse(2 ** 32 - 1, { 0: 1 }) })).toThrow(
			new RangeError("sparse array too large"),
		);
	});

	it("copies shared empty containers in an ordinary configuration", () => {
		const options = {};
		const tags: string[] = [];
		const config = { retries: 3, enabled: true };
		const source = Array.from({ length: 1000 }, (_, id) => ({
			id,
			options,
			tags,
			config,
		}));

		const out = combine([] as typeof source, source);

		expect(out).toHaveLength(1000);
		expect(out[0]).toEqual({
			id: 0,
			options: {},
			tags: [],
			config: { retries: 3, enabled: true },
		});
		expect(out[999].id).toBe(999);
		expect(out[0].options).not.toBe(options);
		expect(out[0].options).not.toBe(out[1].options);
		expect(out[0].tags).not.toBe(tags);
		expect(out[0].tags).not.toBe(out[1].tags);
		expect(out[0].config).not.toBe(config);
		expect(out[0].config).not.toBe(out[1].config);
	});
});

describe("merge", () => {
	it("merges plain objects and arrays deeply and returns the target", () => {
		const target = { a: [{ b: 2 }, { d: 4 }], keep: 1 };
		expect(merge(target, { a: [{ c: 3 }, { e: 5 }] })).toBe(target);
		expect(target).toEqual({
			a: [
				{ b: 2, c: 3 },
				{ d: 4, e: 5 },
			],
			keep: 1,
		});
	});

	it("replaces other values and containers of the other kind", () => {
		const date = new Date(0);
		expect(merge({ a: { x: 1 } }, { a: date }).a).toBe(date);
		expect(merge({ a: { x: 1 } }, { a: [1] })).toEqual({ a: [1] });
		expect(merge({ a: [1] }, { a: { x: 1 } })).toEqual({ a: { x: 1 } });
		const map = new Map([[1, 2]]);
		expect((merge({}, { map }) as { map: object }).map).toBe(map);
	});

	it("keeps the null prototype of a copied source container", () => {
		const routes = (
			merge({}, { routes: Object.create(null) as object }) as { routes: object }
		).routes;
		expect(Object.getPrototypeOf(routes)).toBeNull();
	});

	it("skips an undefined source value only where the target has the key", () => {
		expect(merge({ a: 1 }, { a: undefined })).toEqual({ a: 1 });
		expect(Object.keys(merge({}, { a: undefined }))).toEqual(["a"]);
		expect(merge({ a: [1, 2] }, { a: [undefined, 3] })).toEqual({ a: [1, 3] });
	});

	it("skips nullish and primitive sources and refuses a non-object target", () => {
		expect(merge({ a: 1 }, null, undefined, 5, "x", { b: 2 })).toEqual({
			a: 1,
			b: 2,
		});
		expect(() => merge(null as never, {})).toThrow(
			new TypeError("merge target must be an object"),
		);
		expect(() => merge((() => 1) as never, { a: 1 })).toThrow(TypeError);
	});

	it("copies symbol keys and runs target setters", () => {
		const sym = Symbol("s");
		expect(merge({}, { [sym]: 1 })[sym as never]).toBe(1);
		const seen: number[] = [];
		merge(
			{
				set x(v: number) {
					seen.push(v);
				},
			},
			{ x: 2 },
		);
		expect(seen).toEqual([2]);
	});

	it("leaves a read-only key alone when it merges into the object there", () => {
		const frozen = Object.freeze({
			db: { host: "a" } as Record<string, unknown>,
		});
		expect(merge(frozen, { db: { port: 1 } }).db).toEqual({
			host: "a",
			port: 1,
		});
		expect(() => merge(frozen, { db: 1 })).toThrow(TypeError);
	});

	test.for(["__proto__", "constructor", "prototype"])(
		"copies %s as own data",
		(key) => {
			const target = { nested: {} };
			const value = { x: 1 };

			merge(target, { [key]: value, nested: { [key]: value } });

			for (const obj of [target, target.nested]) {
				expect(Object.getPrototypeOf(obj)).toBe(Object.prototype);
				expect(Object.getOwnPropertyDescriptor(obj, key)).toStrictEqual({
					value: { x: 1 },
					writable: true,
					enumerable: true,
					configurable: true,
				});
			}
		},
	);

	it("keeps prototype-named keys from changing inherited data", () => {
		try {
			merge({}, JSON.parse('{"constructor": {"prototype": {"polluted": 1}}}'));
			expect(({} as Record<string, unknown>).polluted).toBeUndefined();
		} finally {
			Reflect.deleteProperty(Object.prototype, "polluted");
		}
		class Config {}
		const withCtor = { constructor: Config };
		merge(withCtor, { constructor: { evil: true } });
		expect(withCtor.constructor).toBe(Config);
	});

	it("keeps a cycle the source has and merges a shared source into a target once", () => {
		const src: { a: unknown[] } = { a: [] };
		src.a.push(src.a);
		const out = merge({}, src) as { a: unknown[] };
		expect(out.a[0]).toBe(out.a);
		let reads = 0;
		let shared: object = {
			get leaf() {
				reads++;
				return 1;
			},
		};
		for (let i = 0; i < 12; i++) shared = { a: shared, b: shared };
		const target = merge({}, { root: shared });
		reads = 0;
		merge(target, { root: shared });
		expect(reads).toBe(2 ** 12);
	});

	it("refuses writes that grow an array past its end", () => {
		expect(() => merge([], { 4294967294: 1 })).toThrow(RangeError);
		expect(() => merge([], { length: 10 })).toThrow(
			new RangeError("array length can only shrink, to a primitive number"),
		);
		expect(merge([], { 0: "a" })).toEqual(["a"]);
		const holey = sparse(3, { 0: 1, 2: 3 });
		const out = merge({}, { a: holey }) as { a: unknown[] };
		expect(out.a).toHaveLength(3);
		expect(1 in out.a).toBe(false);
	});
});

describe("defaults", () => {
	it("fills keys that read undefined, first source first", () => {
		expect(defaults({ a: 1 }, { a: 3, b: 2 }, { b: 4, c: 5 })).toEqual({
			a: 1,
			b: 2,
			c: 5,
		});
		expect(defaults({ a: undefined }, { a: 1 })).toEqual({ a: 1 });
		expect(defaults({ a: null }, { a: 1 })).toEqual({ a: null });
	});

	it("treats keys only Object.prototype has as missing, but not class members", () => {
		expect(defaults({}, { toString: 1 })).toEqual({ toString: 1 });
		class Config {
			get secure(): boolean {
				return true;
			}
			check(): string {
				return "ok";
			}
		}
		const cfg = defaults(new Config(), { secure: false, check: "no" });
		expect(cfg.secure).toBe(true);
		expect(cfg.check()).toBe("ok");
	});

	it("leaves a key the target has only a getter for alone", () => {
		class Entity {
			get id(): undefined {
				return undefined;
			}
		}
		const rec = defaults(new Entity(), { id: 1 });
		expect(rec.id).toBeUndefined();
		expect(Object.hasOwn(rec, "id")).toBe(false);
	});

	it("never fills __proto__ on an ordinary target", () => {
		const opts = defaults(
			{},
			JSON.parse('{"__proto__": {"isAdmin": true}}'),
		) as Record<string, unknown>;
		expect(Object.getPrototypeOf(opts)).toBe(Object.prototype);
		expect(opts.isAdmin).toBeUndefined();
		const bare = defaults(
			Object.create(null) as object,
			JSON.parse('{"__proto__": 1}'),
		);
		expect(Object.hasOwn(bare, "__proto__")).toBe(true);
	});

	it("skips nullish sources, refuses a non-object target and indices past the end", () => {
		expect(defaults({ a: 1 }, null, undefined)).toEqual({ a: 1 });
		expect(() => defaults(5 as never, {})).toThrow(TypeError);
		expect(() => defaults([], { 2: 1 })).toThrow(RangeError);
	});
});

describe.each([
	{ name: "defaults", fill: defaults },
	{ name: "defaultsDeep", fill: defaultsDeep },
])("$name symbol keys", ({ fill }) => {
	it.each([
		{ kind: "object", make: () => ({}) },
		{ kind: "array", make: () => [] },
	])("fills own enumerable symbols on an $kind", ({ make }) => {
		const added = Symbol("added");
		const kept = Symbol("kept");
		const hidden = Symbol("hidden");
		const source = Object.assign(make(), { [added]: 3, [kept]: 9 });
		Object.defineProperty(source, hidden, { value: 4 });
		const target = Object.assign(make(), { [kept]: 2 });

		const out = fill(target, source);

		expect(out).toBe(target);
		expect(out).toStrictEqual(Object.assign(make(), { [kept]: 2, [added]: 3 }));
	});

	it.each([false, true])(
		"preserves a writable symbol descriptor with enumerable=%s",
		(enumerable) => {
			const key = Symbol("default");
			const target = Object.defineProperty({}, key, {
				value: undefined,
				writable: true,
				enumerable,
			});

			expect(fill(target, { [key]: 7 })).toBe(target);

			expect(Object.getOwnPropertyDescriptor(target, key)).toStrictEqual({
				value: 7,
				writable: true,
				enumerable,
				configurable: false,
			});
		},
	);

	it("leaves a getter-only target symbol alone", () => {
		const key = Symbol("readonly");
		const target = {
			get [key]() {
				return undefined;
			},
		};

		expect(fill(target, { [key]: 1 })).toBe(target);
		expect(target[key]).toBeUndefined();
	});

	it("keeps symbol values inherited from Object.prototype", () => {
		const key = Symbol("inherited");
		Object.defineProperty(Object.prototype, key, {
			value: 2,
			configurable: true,
		});
		try {
			const target = {};

			const out = fill(target, { [key]: 3 });

			expect(Reflect.get(out, key)).toBe(2);
			expect(Object.hasOwn(out, key)).toBe(false);
		} finally {
			Reflect.deleteProperty(Object.prototype, key);
		}
	});
});

describe("defaultsDeep", () => {
	it.each([1, null, new Date(0)])("keeps an existing value of %s", (value) => {
		expect(defaultsDeep({ a: value }, { a: { b: 2 } })).toStrictEqual({
			a: value,
		});
	});

	it.each([
		{ kind: "object", make: () => ({}) },
		{ kind: "array", make: () => [] },
	])("fills nested symbols in an existing or copied $kind", ({ make }) => {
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
	});

	it("fills missing keys inside nested plain objects and arrays", () => {
		expect(defaultsDeep({ a: { b: 2 } }, { a: { b: 1, c: 3 } })).toEqual({
			a: { b: 2, c: 3 },
		});
		expect(defaultsDeep({ list: [1] }, { list: [9, 2] })).toEqual({
			list: [1, 2],
		});
	});

	it("copies holey arrays and arrays holding undefined to their full length", () => {
		expect(defaultsDeep({}, { list: [1, undefined, 3] })).toStrictEqual({
			list: [1, undefined, 3],
		});
		const holey = defaultsDeep({}, { list: sparse(3, { 0: 1, 2: 3 }) }) as {
			list: unknown[];
		};
		expect(holey.list).toHaveLength(3);
		expect(1 in holey.list).toBe(false);
		expect(
			(defaultsDeep({}, { list: [1, undefined] }) as { list: unknown[] }).list,
		).toHaveLength(2);
		expect(
			defaultsDeep({ list: [1] }, { list: sparse(3, { 0: 9, 2: 3 }) }),
		).toEqual({
			list: [1, undefined, 3],
		});
	});

	it("writes explicit undefined defaults to missing strings, symbols and indices", () => {
		const key = Symbol();
		const target = { defined: 4, list: [1] };
		const source = {
			defined: undefined,
			missing: undefined,
			nested: { [key]: undefined },
			list: sparse(4, { 0: undefined, 1: undefined, 3: 7 }),
		};
		Object.defineProperty(source, "hidden", { value: undefined });

		expect(defaultsDeep(target, source)).toStrictEqual({
			defined: 4,
			missing: undefined,
			nested: { [key]: undefined },
			list: sparse(4, { 0: 1, 1: undefined, 3: 7 }),
		});
		expect(Object.hasOwn(target, "hidden")).toBe(false);
	});

	it("applies setter and getter-only rules to explicit undefined defaults", () => {
		const own = Symbol();
		const inherited = Symbol();
		const set = vi.fn();
		const inheritedSet = vi.fn();
		const get = vi.fn(() => undefined);
		const target = Object.create({
			set [inherited](value: unknown) {
				inheritedSet(value);
			},
			defined: 1,
		}) as object;
		Object.defineProperties(target, {
			[own]: { set },
			skipped: { get },
		});

		defaultsDeep(target, {
			[own]: undefined,
			[inherited]: undefined,
			skipped: undefined,
			defined: undefined,
		});
		expect(set).toHaveBeenCalledExactlyOnceWith(undefined);
		expect(inheritedSet).not.toHaveBeenCalled();
		expect(Object.getOwnPropertyDescriptor(target, inherited)).toStrictEqual({
			value: undefined,
			writable: true,
			enumerable: true,
			configurable: true,
		});
		expect(get).not.toHaveBeenCalled();
		expect(Object.getOwnPropertyDescriptor(target, "skipped")?.get).toBe(get);
		expect(Object.hasOwn(target, "defined")).toBe(false);
	});

	it.each([null, Object.prototype])(
		"uses the protected key rules for explicit undefined defaults with prototype %s",
		(proto: object | null) => {
			const target = Object.create(proto) as object;
			defaultsDeep(target, {
				["__proto__"]: undefined,
				constructor: undefined,
				prototype: undefined,
			});
			expect(Object.getPrototypeOf(target)).toBe(proto);
			expect(Object.keys(target)).toEqual(
				proto === null
					? ["__proto__", "constructor", "prototype"]
					: ["constructor", "prototype"],
			);
			for (const key of Object.keys(target)) {
				expect(Object.getOwnPropertyDescriptor(target, key)).toStrictEqual({
					value: undefined,
					writable: true,
					enumerable: true,
					configurable: true,
				});
			}
		},
	);

	it("keeps the null prototype of a container it fills", () => {
		const bare = defaultsDeep(
			{},
			{ routes: Object.create(null) as object },
		) as { routes: object };
		expect(Object.getPrototypeOf(bare.routes)).toBeNull();
	});

	it("keeps a cycle the source has", () => {
		const cyclic: Record<string, unknown> = { x: 1 };
		cyclic.self = cyclic;
		const out = defaultsDeep({}, cyclic) as Record<string, unknown>;
		expect(out.self).toBe(out);
	});

	it("refuses a huge sparse source array", () => {
		expect(() =>
			defaultsDeep({ a: [] }, { a: sparse(2 ** 32 - 1, { 0: 1 }) }),
		).toThrow(new RangeError("sparse array too large"));
	});

	it("skips __proto__ on an ordinary target", () => {
		try {
			defaultsDeep({}, JSON.parse('{"__proto__": {"polluted": 1}}'));
			expect(({} as Record<string, unknown>).polluted).toBeUndefined();
		} finally {
			Reflect.deleteProperty(Object.prototype, "polluted");
		}
	});

	test.for(["constructor", "prototype"])("fills %s as own data", (key) => {
		const target = { nested: {} };
		const value = { x: 1 };

		defaultsDeep(target, { [key]: value, nested: { [key]: value } });

		for (const obj of [target, target.nested]) {
			expect(Object.getPrototypeOf(obj)).toBe(Object.prototype);
			expect(Object.getOwnPropertyDescriptor(obj, key)).toStrictEqual({
				value: { x: 1 },
				writable: true,
				enumerable: true,
				configurable: true,
			});
		}
	});

	it("fills __proto__ as own data on a null-prototype target", () => {
		const target = Object.create(null) as object;

		defaultsDeep(target, JSON.parse('{"__proto__": {"x": 1}}'));

		expect(Object.getPrototypeOf(target)).toBeNull();
		expect(
			Object.getOwnPropertyDescriptor(target, "__proto__")?.value,
		).toStrictEqual({ x: 1 });
	});
});
