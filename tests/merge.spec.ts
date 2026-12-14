import { runInNewContext } from "node:vm";
import { describe, expect, it, test, vi } from "vitest";
import { defaultsDeep, isPlainObject, merge } from "../src/object/index.ts";
import { sparse } from "./sparse.ts";

describe.each([
	{ name: "merge", combine: merge },
	{ name: "defaultsDeep", combine: defaultsDeep },
])("$name source topology", ({ name, combine }) => {
	it.each(["target", "source"])(
		"fills the current own container when the %s getter replaces it",
		(side) => {
			const stale = {};
			const current = {};
			let reads = 0;
			const value = { y: 1 };
			const target = { x: stale };
			const source = { x: value };
			Object.defineProperty(side === "target" ? target : source, "x", {
				get() {
					reads++;
					Object.defineProperty(target, "x", {
						value: current,
						writable: true,
					});
					return side === "target" ? stale : value;
				},
			});

			combine(target, source);

			expect(target.x).toBe(current);
			expect(current).toEqual({ y: 1 });
			expect(stale).toEqual({});
			expect(reads).toBe(1);
		},
	);

	it("resolves nested cycles and keeps sibling copies separate", () => {
		const source: { self?: object } = {};
		source.self = source;
		const child: { self?: object } = {};
		const branch = { self: child };
		const out = combine<{ a: typeof branch; b?: { self?: object } }>(
			{ a: branch },
			{ a: source, b: source },
		);
		expect(out.a).toBe(branch);
		expect(out.a.self).toBe(name === "merge" ? branch : child);
		if (name === "defaultsDeep") expect(child.self).toBe(child);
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

it("defaultsDeep skips an own __proto__ before reading it", () => {
	const target = { ["__proto__"]: {} };
	defaultsDeep(target, { ["__proto__"]: { x: 1 } });
	expect(target.__proto__).toEqual({});
	const accessor = Object.defineProperty({}, "__proto__", {
		get() {
			throw new Error("read skipped key");
		},
	});
	expect(defaultsDeep(accessor, { ["__proto__"]: { x: 1 } })).toBe(accessor);
});

it("merge fills a cyclic child without replacing a read-only property", () => {
	const source: { self?: object; x: number } = { x: 1 };
	source.self = source;
	const child: { x?: number } = {};
	const target = Object.defineProperty({}, "self", { value: child });
	expect(merge(target, source)).toBe(target);
	expect(Object.getOwnPropertyDescriptor(target, "self")?.value).toBe(child);
	expect(child.x).toBe(1);
});

it.each(["writable", "read-only", "getter-only"])(
	"defaultsDeep fills an existing %s cyclic child and restores outer links",
	(access) => {
		const source: Record<string, unknown> = {};
		source.self = source;
		source.peer = source;
		source.later = { back: source };
		source.value = 9;
		const child: { self?: object; value: number } = { value: 1 };
		const peer: { self?: object; value: number } = { value: 2 };
		const target = { self: child, peer, later: {} as { back?: object } };
		Object.defineProperty(
			target,
			"self",
			access === "getter-only"
				? { get: () => child }
				: { writable: access === "writable" },
		);

		expect(defaultsDeep(target, source)).toBe(target);
		expect(target.self).toBe(child);
		expect(child.self).toBe(child);
		expect(target.peer).toBe(peer);
		expect(peer.self).toBe(peer);
		expect(child.value).toBe(1);
		expect(peer.value).toBe(2);
		expect(target.later.back).toBe(target);
	},
);

it("defaultsDeep fills the cyclic array returned by a getter in place", () => {
	const source: unknown[] = [];
	source.push(source, 7);
	const child: unknown[] = [];
	const set = vi.fn();
	const target: unknown[] = [];
	Object.defineProperty(target, "0", { get: () => child, set });

	defaultsDeep(target, source);

	expect(set).not.toHaveBeenCalled();
	expect(target[0]).toBe(child);
	expect(child[0]).toBe(child);
	expect(child[1]).toBe(7);
});

it("defaultsDeep fills the same copied pair once per source argument", () => {
	let reads = 0;
	let readsBeforeSecond = 0;
	const shared = {
		get leaf() {
			return ++reads === 1 ? undefined : 7;
		},
	};
	const target = {
		first: undefined as { leaf?: number } | undefined,
		get alias() {
			return this.first;
		},
	};

	defaultsDeep(
		target,
		{ first: shared, alias: shared },
		{
			get first() {
				readsBeforeSecond = reads;
				return shared;
			},
		},
	);

	expect(readsBeforeSecond).toBe(1);
	expect(reads).toBe(2);
	expect(target.alias).toBe(target.first);
	expect(target.first).toStrictEqual({ leaf: 7 });
});

it("merge links a cyclic root back to the target", () => {
	const source: { self?: object } = {};
	source.self = source;
	const target = { self: {} };
	expect(merge(target, source).self).toBe(target);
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

it.each([
	{ kind: "protected", key: "prototype", inherited: false, hasGetter: true },
	{ kind: "inherited", key: Symbol(), inherited: true, hasGetter: true },
	{ kind: "unreadable", key: "value", inherited: false, hasGetter: false },
])(
	"defaultsDeep skips $kind getter-only slots before reading either side",
	({ key, inherited, hasGetter }) => {
		const events: string[] = [];
		const holder = Object.defineProperty({}, key, {
			get: hasGetter
				? () => {
						events.push("target");
						return {};
					}
				: undefined,
		});
		const target = inherited ? (Object.create(holder) as object) : holder;
		const source = {
			get [key]() {
				events.push("source");
				return { added: 1 };
			},
		};

		expect(defaultsDeep(target, source)).toBe(target);
		expect(events).toEqual([]);
	},
);

it.each([
	{ slot: "a missing property", inherited: false },
	{ slot: "an inherited getter-only property", inherited: true },
])("defaultsDeep handles $slot exposed by a source getter", ({ inherited }) => {
	const reads: string[] = [];
	const prototype = {
		get child() {
			reads.push("inherited");
			return undefined;
		},
	};
	const target = Object.defineProperty(
		Object.create(inherited ? prototype : {}),
		"child",
		{
			configurable: true,
			get() {
				reads.push("target");
				return {};
			},
		},
	) as { child?: object };
	const value = { added: 1 };

	defaultsDeep(target, {
		get child() {
			reads.push("source");
			delete target.child;
			return value;
		},
	});

	expect(reads).toEqual(["source"]);
	expect(Object.hasOwn(target, "child")).toBe(!inherited);
	if (!inherited) {
		expect(target.child).toEqual(value);
		expect(target.child).not.toBe(value);
	}
});

it.each([
	{ name: "merge", combine: merge, deletes: "target", writesOwn: true },
	{
		name: "defaultsDeep",
		combine: defaultsDeep,
		deletes: "target",
		writesOwn: false,
	},
	{
		name: "defaultsDeep",
		combine: defaultsDeep,
		deletes: "source",
		writesOwn: false,
	},
])(
	"$name preserves the inherited container when the $deletes getter removes the own property",
	({ combine, deletes, writesOwn }) => {
		const reads: string[] = [];
		const inherited = { child: {} };
		const target = Object.defineProperty(Object.create(inherited), "child", {
			configurable: true,
			get() {
				reads.push("target");
				if (deletes === "target") delete target.child;
				return inherited.child;
			},
			set: deletes === "source" ? vi.fn() : undefined,
		}) as { child?: object };
		const value = { added: 1 };

		combine(target, {
			get child() {
				reads.push("source");
				if (deletes === "source") delete target.child;
				return value;
			},
		});

		expect(reads).toEqual(
			deletes === "source" ? ["target", "source"] : ["source", "target"],
		);
		expect(inherited.child).toEqual({});
		expect(Object.hasOwn(target, "child")).toBe(writesOwn);
		if (writesOwn) {
			expect(target.child).toEqual(value);
			expect(target.child).not.toBe(value);
		} else {
			expect(target.child).toBe(inherited.child);
		}
	},
);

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

it.each(["value", "constructor", "prototype", "__proto__", Symbol("value")])(
	"defaultsDeep refuses to fill a configurable read-only %s",
	(key) => {
		const descriptor = {
			value: undefined,
			configurable: true,
			enumerable: false,
			writable: false,
		};
		const child = Object.defineProperty(Object.create(null), key, descriptor);
		for (const value of [undefined, 4, { leaf: 1 }]) {
			expect(() =>
				defaultsDeep({ child }, { child: { [key]: value } }),
			).toThrow(TypeError);
			expect(Object.getOwnPropertyDescriptor(child, key)).toEqual(descriptor);
		}
	},
);

it.each([
	{ name: "merge", combine: merge },
	{ name: "defaultsDeep", combine: defaultsDeep },
])("$name assigns own symbols and defines missing symbols", ({ combine }) => {
	const own = Symbol("own");
	const inherited = Symbol("inherited");
	const set = vi.fn();
	const inheritedSet = vi.fn();
	const target = Object.create({
		set [inherited](value: number) {
			inheritedSet(value);
		},
	}) as object;
	Object.defineProperty(target, own, { set, configurable: true });
	const descriptor = Object.getOwnPropertyDescriptor(target, own);
	const value = { leaf: 1 };

	expect(combine(target, { [own]: value, [inherited]: 3 })).toBe(target);

	expect(set).toHaveBeenCalledExactlyOnceWith({ leaf: 1 });
	expect(set.mock.calls[0][0]).not.toBe(value);
	expect(set.mock.contexts[0]).toBe(target);
	expect(Object.getOwnPropertyDescriptor(target, own)).toEqual(descriptor);
	expect(inheritedSet).not.toHaveBeenCalled();
	expect(Object.getOwnPropertyDescriptor(target, inherited)).toStrictEqual({
		value: 3,
		writable: true,
		enumerable: true,
		configurable: true,
	});
});

it.each([
	{ kind: "getter-only", descriptor: { get: () => 1 } },
	{ kind: "nonwritable", descriptor: { value: 1 } },
])("merge refuses to overwrite a $kind own symbol", ({ descriptor }) => {
	const key = Symbol();
	const target = Object.defineProperty({}, key, {
		...descriptor,
		configurable: true,
	});
	const original = Object.getOwnPropertyDescriptor(target, key);

	expect(() => merge(target, { [key]: 2 })).toThrow(TypeError);
	expect(Object.getOwnPropertyDescriptor(target, key)).toEqual(original);
});

it("merge refuses configurable read-only special properties", () => {
	const target = Object.defineProperty({}, "prototype", {
		value: 1,
		configurable: true,
	});
	expect(() => merge(target, { prototype: 2 })).toThrow(TypeError);
	expect(Object.getOwnPropertyDescriptor(target, "prototype")?.value).toBe(1);
});

it("defaultsDeep fills keys inherited from a foreign Object.prototype", () => {
	const target = runInNewContext("({})") as object;
	defaultsDeep(target, { constructor: 23, toString: 42 });
	expect(Object.keys(target)).toEqual(["constructor", "toString"]);
	expect(target).toMatchObject({ constructor: 23, toString: 42 });
});

it("defaultsDeep keeps inherited keys on a custom prototype", () => {
	const proto = Object.assign(Object.create(null) as object, {
		constructor: Object,
		x: 1,
	});
	const target = Object.create(proto) as { x: number };
	defaultsDeep(target, { x: 2 });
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

describe("defaultsDeep symbol keys", () => {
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

		const out = defaultsDeep(target, source);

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

			expect(defaultsDeep(target, { [key]: 7 })).toBe(target);

			expect(Object.getOwnPropertyDescriptor(target, key)).toStrictEqual({
				value: 7,
				writable: true,
				enumerable,
				configurable: false,
			});
		},
	);

	it("reads the source before a getter-only child and skips it for scalars", () => {
		const key = Symbol("readonly");
		const events: string[] = [];
		const child = [1];
		const target = {
			get [key]() {
				events.push("target");
				return child;
			},
		};

		defaultsDeep(
			target,
			{
				get [key]() {
					events.push("scalar");
					return 2;
				},
			},
			{
				get [key]() {
					events.push("array");
					return [9, 2];
				},
			},
		);

		expect(events).toEqual(["scalar", "array", "target"]);
		expect(child).toEqual([1, 2]);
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

	it("writes explicit undefined defaults without filling holes or overriding defined values", () => {
		const key = Symbol();
		const target = { defined: 4, list: [1] };
		const source = {
			defined: undefined,
			missing: undefined,
			later: undefined,
			nested: { [key]: undefined },
			list: sparse(4, { 0: undefined, 1: undefined, 3: 7 }),
		};

		expect(defaultsDeep(target, source, { later: 2 })).toStrictEqual({
			defined: 4,
			missing: undefined,
			later: 2,
			nested: { [key]: undefined },
			list: sparse(4, { 0: 1, 1: undefined, 3: 7 }),
		});
	});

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
