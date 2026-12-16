import { expect, expectTypeOf, it, vi } from "vitest";
import {
	type FlattenOptions,
	flattenObject,
	get,
	has,
	invert,
	mapKeys,
	mapValues,
	omit,
	omitBy,
	type Path,
	type Paths,
	type PickedBy,
	pick,
	pickBy,
	type PlainKey,
	set,
	unset,
} from "../src/object/index.ts";
import { sparse } from "./sparse.ts";

it("get reads inherited values, has requires own paths", () => {
	const path: Path = ["items", 0, "name"];
	const key = Symbol("key");
	const accessor = Object.defineProperty({}, "constructor", { get: () => 1 });
	for (const [source, route, value, present] of [
		[{ a: [{ b: 1 }] }, "a[0].b", 1, true],
		[{ "a.b": 1 }, "['a.b']", 1, true],
		[{ "a.b": 1 }, ["a.b"], 1, true],
		[{ a: [{ 'q"x': 2 }] }, 'a[0]["q\\"x"]', 2, true],
		[{ "q'x": 3 }, "['q\\'x']", 3, true],
		[{ items: [{ name: "Ada" }] }, path, "Ada", true],
		[{ [key]: 4 }, [key], 4, true],
		[{ "": 5 }, "", 5, true],
		[{ undefined: 1 }, [], undefined, false],
		[{ a: { b: undefined } }, "a.b", undefined, true],
		[{ a: [1] }, ["a", 0], 1, true],
		[sparse(2, { 1: 1 }), "[0]", undefined, false],
		["abc", "length", 3, true],
		[new Map([[1, 2]]), "size", 1, false],
		[Object.create({ a: 1 }), "a", 1, false],
		[Object.create({ a: { b: 1 } }), "a.b", 1, false],
		[null, "x", undefined, false],
		[{}, "__proto__", undefined, false],
		[{}, "constructor.prototype", undefined, false],
		[accessor, "constructor", undefined, false],
		[class {}, "prototype", undefined, false],
		[{ ["__proto__"]: { x: 1 } }, "__proto__.x", 1, true],
		[{ constructor: { prototype: 2 } }, "constructor.prototype", 2, true],
	] as const) {
		expect(get(source, route)).toBe(value);
		expect(has(source, route)).toBe(present);
	}
});

it("get defaults only missing and undefined values", () => {
	expect(get({}, "a.b", "none")).toBe("none");
	expect(get({ a: undefined }, "a", "none")).toBe("none");
	expect(get({ a: null }, "a", "none")).toBeNull();
	expect(get({ a: 0 }, "a", "none")).toBe(0);
	expect(get({}, [], "none")).toBe("none");
});

it("has does not read the terminal property", () => {
	let read = false;
	const obj = {
		get x() {
			read = true;
			return 1;
		},
	};
	expect(has({ obj }, "obj.x")).toBe(true);
	expect(read).toBe(false);
});

it("rejects malformed paths and holes in path lists", () => {
	const invalid = ["a[b]", "a[0]b", "a]", "a['x]", "a['x'b", "a[01]", "a["];
	for (const path of invalid) expect(() => get({}, path)).toThrow(TypeError);
	expect(() => get({}, [true] as never)).toThrow(TypeError);
	expect(() => get({}, 5 as never)).toThrow(TypeError);
	const holes = sparse(2, { 1: "a" }) as never;
	expect(() => get({}, holes)).toThrow(TypeError);
	expect(() => pick({}, holes)).toThrow(TypeError);
	expect(() => omit({}, holes)).toThrow(TypeError);
	expect(() => get({}, sparse(2 ** 28, { 1: "a" }) as never)).toThrow(
		RangeError,
	);
});

it("path lists snapshot before receiver getters mutate them", () => {
	const path = ["a", "b"];
	const source = {};
	Object.defineProperty(source, "a", {
		get() {
			path.splice(0, path.length, "a", "c");
			return { b: 1, c: 2 };
		},
	});
	expect(get(source, path)).toBe(1);
	expect(path).toStrictEqual(["a", "c"]);
});

it("set replaces missing or primitive steps in place", () => {
	for (const [root, path, value, expected] of [
		[{}, "a.b", 1, { a: { b: 1 } }],
		[{}, ["list", "0"], "x", { list: ["x"] }],
		[{ a: 5 }, ["a", 0, "id"], 7, { a: [{ id: 7 }] }],
		[{}, "a.01", 2, { a: { "01": 2 } }],
		[[1], "1", 2, [1, 2]],
		[[1, 2], "length", 1, [1]],
		[{ undefined: 1 }, [], 2, { undefined: 1 }],
		[{ "": 1 }, "", 2, { "": 2 }],
		[null, "a", 1, null],
		[5, "a", 1, 5],
	] as const) {
		expect(set(root, path, value)).toBe(root);
		expect(root).toStrictEqual(expected);
	}
	let seen = 0;
	const obj = {
		set x(value: number) {
			seen = value;
		},
	};
	set({ obj }, "obj.x", 3);
	expect(seen).toBe(3);
});

it("set rejects gaps and length growth without partial writes", () => {
	const obj = {};
	for (const [root, path, value] of [
		[obj, "a[2]", 1],
		[[], "1", 1],
		[[1], "length", 2],
		[[1], "length", { valueOf: () => 0 }],
	] as const) {
		expect(() => set(root, path, value)).toThrow(RangeError);
	}
	expect(obj).toStrictEqual({});
});

it("set writes terminal special keys as own data", () => {
	for (const key of ["constructor", "prototype"]) {
		const obj: Record<string, object> = {};
		set(obj, ["a", key], 7);
		expect(Object.getOwnPropertyDescriptor(obj.a, key)).toStrictEqual({
			value: 7,
			writable: true,
			enumerable: true,
			configurable: true,
		});
		const writable = Object.defineProperty({}, key, {
			value: 1,
			writable: true,
		});
		set(writable, key, 2);
		expect(Object.getOwnPropertyDescriptor(writable, key)).toStrictEqual({
			value: 2,
			writable: true,
			enumerable: false,
			configurable: false,
		});
		for (const desc of [{ get: () => 1 }, { value: 1 }]) {
			const locked = Object.defineProperty({}, key, {
				...desc,
				configurable: true,
			});
			expect(() => set(locked, key, 2)).toThrow(TypeError);
		}
	}
});

it("set and unset refuse inherited steps and paths to prototypes", () => {
	class Owner {
		greet() {
			return "owner";
		}
	}
	const inherited = { child: { x: 1 } };
	const root = { a: {}, cls: Owner };
	for (const [obj, path] of [
		[Object.create(inherited), "child.x"],
		[root, "a.__proto__"],
		[Object.create(inherited), "__proto__.x"],
		[new Owner(), "constructor.prototype.x"],
		[root, "prototype.x"],
		[root, "cls.prototype.x"],
		[root, "missing.constructor.x"],
	] as const) {
		expect(() => set(obj, path, { x: 7 })).toThrow(TypeError);
	}
	expect(root).toStrictEqual({ a: {}, cls: Owner });
	expect(Object.getPrototypeOf(root.a)).toBe(Object.prototype);
	expect(Object.hasOwn(Owner.prototype, "x")).toBe(false);
	for (const key of ["__proto__", "constructor", "prototype"]) {
		expect(unset(root, ["a", key])).toBe(false);
		expect(unset(root, [key, "x"])).toBe(false);
	}
	expect(unset(root, "cls.prototype.greet")).toBe(false);
	expect(new Owner().greet()).toBe("owner");
	expect(unset(Object.create(inherited), "child.x")).toBe(false);
	expect(inherited).toStrictEqual({ child: { x: 1 } });
});

it("set and unset can traverse own data with dangerous names", () => {
	const child = { prototype: 1 };
	const obj = { ["__proto__"]: { constructor: child } };
	set(obj, "__proto__.constructor.prototype", 2);
	expect(child.prototype).toBe(2);
	expect(unset(obj, "__proto__.constructor.prototype")).toBe(true);
	expect(child).toStrictEqual({});
	expect(unset(obj, "__proto__")).toBe(true);
	expect(obj).toStrictEqual({});
});

it("unset deletes in place and reports failed deletion", () => {
	for (const [obj, path, result, expected] of [
		[{ a: { b: 1, c: 2 } }, "a.b", true, { a: { c: 2 } }],
		[[1, 2], "[0]", true, sparse(2, { 1: 2 })],
		[{ undefined: 1 }, [], true, { undefined: 1 }],
		[{ "": 1 }, "", true, {}],
		[{}, "x.y", true, {}],
		[null, "x", true, null],
		[{ a: 1 }, "a.b.c", true, { a: 1 }],
		[Object.freeze({ a: 1 }), "a", false, { a: 1 }],
	] as const) {
		expect(unset(obj, path)).toBe(result);
		expect(obj).toStrictEqual(expected);
	}
});

it("unset cannot delete a string index or length", () => {
	const obj = { text: "abc" };
	for (const [source, path, result] of [
		["abc", "0", false],
		["abc", "constructor", false],
		["abc", "toString.name", false],
		["abc", "missing.deep", true],
		["abc", ["length"], false],
		[obj, ["text", 1], false],
		[obj, "text.length", false],
		[obj, "text[0].length", false],
		[obj, "text[3]", true],
		[obj, "text.01", true],
		["", "length", false],
		["", [0], true],
	] as const) {
		expect(unset(source, path)).toBe(result);
	}
	expect(obj.text).toBe("abc");
});

it("pick and omit infer exact and partial selections", () => {
	const sym = Symbol("key");
	const row: {
		readonly id: number;
		name?: string;
		7: boolean;
		[sym]: number;
	} = { id: 1, 7: true, [sym]: 2 };
	const keys = ["id", "name", sym] as const;
	expectTypeOf(pick(row, keys)).toEqualTypeOf<
		Pick<typeof row, "id" | "name" | typeof sym>
	>();
	expectTypeOf(omit(row, keys)).toEqualTypeOf<{ 7: boolean }>();
	expectTypeOf(pick(row, [])).toEqualTypeOf<Pick<typeof row, never>>();
	expectTypeOf(omit(row, [])).toEqualTypeOf<typeof row>();

	const obj = { id: 1, name: "Ada", "a.b": 2, "x[y": 3, "z]": 4 };
	expectTypeOf<PlainKey<typeof obj>>().toEqualTypeOf<"id" | "name">();
	const key: PlainKey<{ id: number; "item.name": string }> = "id";
	const list: ("id" | "name")[] = [key];
	expectTypeOf(pick(obj, list)).toEqualTypeOf<
		Partial<Pick<typeof obj, "id" | "name">>
	>();
	expectTypeOf(omit(obj, list)).toEqualTypeOf<
		Partial<Omit<typeof obj, "id" | "name">>
	>();
	for (const item of list) {
		expectTypeOf(pick(obj, [item])).toEqualTypeOf<Partial<typeof obj>>();
		expectTypeOf(omit(obj, [item])).toEqualTypeOf<Partial<typeof obj>>();
	}
	expectTypeOf(pick(obj, ["a.b"])).toEqualTypeOf<Partial<typeof obj>>();
	expectTypeOf(omit(obj, ["a.b"])).toEqualTypeOf<Partial<typeof obj>>();
	const nullable = obj as typeof obj | null | undefined;
	expectTypeOf(pick(nullable, ["id"])).toEqualTypeOf<
		Partial<typeof nullable>
	>();
	expectTypeOf(omit(nullable, ["id"])).toEqualTypeOf<Partial<typeof obj>>();
	const array = [1, 2] as const;
	expectTypeOf(pick(array, ["0"])).toEqualTypeOf<Partial<typeof array>>();
	expectTypeOf(omit(array, [])).toEqualTypeOf<Partial<typeof array>>();
	const record: Record<string, number> = {};
	expectTypeOf(pick(record, ["id"])).toEqualTypeOf<Partial<typeof record>>();
	expectTypeOf(omit(record, [])).toEqualTypeOf<Partial<typeof record>>();
	const numberRecord: Record<number, string> = {};
	expectTypeOf(pick(numberRecord, [0])).toEqualTypeOf<
		Partial<typeof numberRecord>
	>();
	const symbolRecord: Record<symbol, string> = {};
	expectTypeOf(omit(symbolRecord, [Symbol()])).toEqualTypeOf<
		Partial<typeof symbolRecord>
	>();
	expectTypeOf<PlainKey<Record<number, string>>>().toBeNever();
	expectTypeOf<PlainKey<Record<symbol, string>>>().toBeNever();
});

it("pick combines own paths and skips inaccessible steps", () => {
	const sym = Symbol("key");
	const paths: Paths = ["id", ["items", 0]];
	const row = { a: { b: 1, c: 2, d: 3 } };
	for (const [source, selection, expected] of [
		[{ a: 1, b: 2, c: 3 }, ["a", "c"], { a: 1, c: 3 }],
		[{ a: { b: 1, c: 2 } }, "a.b", { a: { b: 1 } }],
		[{ list: [{ id: 1, x: 2 }] }, ["list[0].id"], { list: [{ id: 1 }] }],
		[{ id: 1, items: [2, 3] }, paths, { id: 1, items: [2] }],
		[row, ["a.b", "a.c", "a.b", "a.x"], { a: { b: 1, c: 2 } }],
		[{ a: { 0: 1 } }, "a.0", { a: { 0: 1 } }],
		[{ a: undefined }, ["a.x", "a"], { a: undefined }],
		[{ a: undefined }, ["a.x", "b.c", []], {}],
		[{ [sym]: 1, "x.y": 2 }, [sym, ["x.y"]], { [sym]: 1, "x.y": 2 }],
		["abc", ["length"], { length: 3 }],
		[Object.create({ a: 1 }), ["a", "__proto__", "constructor"], {}],
		[{ cls: class {} }, "cls.prototype", {}],
	] as const) {
		expect(pick(source, selection)).toStrictEqual(expected);
	}
	for (const selection of [
		["a", "a.b"],
		["a.b", "a"],
	]) {
		expect(pick(row, selection).a).toBe(row.a);
	}
	expect(row.a).toStrictEqual({ b: 1, c: 2, d: 3 });
});

it("pick preserves array length and holes with selected indices", () => {
	const xs = Object.assign(sparse(3, { 1: "x", 2: "y" }), { extra: 2 });
	const selected = Object.assign(sparse(3, { 1: "x" }), { extra: 2 });
	for (const paths of [
		["xs.extra", "xs.length", "xs[1]"],
		["xs[1]", "xs.length", "xs.extra"],
	]) {
		expect(pick({ xs }, paths)).toStrictEqual({ xs: selected });
	}
	expect(pick({ xs }, ["xs.extra", "xs[0]"])).toStrictEqual({
		xs: { extra: 2 },
	});
});

it("omit copies traversed containers and leaves array holes", () => {
	const user = { name: "a", password: "p" };
	const kept = new Date(0);
	for (const [source, paths, expected] of [
		[{ a: 1, b: 2, c: 3 }, ["a", "c"], { b: 2 }],
		[{ user }, "user.password", { user: { name: "a" } }],
		[{ a: 1 }, "a.b", { a: 1 }],
		[{ toJSON: "x", secret: 1 }, ["secret"], { toJSON: "x" }],
		[null, ["a"], {}],
		[[1, 2], [1], sparse(2, { 0: 1 })],
		[{ a: [1, 2] }, ["a[0]"], { a: sparse(2, { 1: 2 }) }],
		[[{ x: 1, y: 2 }], "[0].x", [{ y: 2 }]],
	] as const) {
		expect(omit(source, paths)).toStrictEqual(expected);
	}
	expect(user).toStrictEqual({ name: "a", password: "p" });
	expect(omit({ kept, x: 1 }, ["x"]).kept).toBe(kept);
});

it("omit copies wide and long sparse arrays without the omitted indices", () => {
	const wide = Array.from({ length: 128 }, (_, i) =>
		i === 7 ? { x: i, y: 0 } : i,
	);
	const wideOut = omit(wide, ["1", "127", "[7].y", "500", "length", "x"]);
	const expected: unknown[] = wide.slice();
	delete expected[1];
	delete expected[127];
	expected[7] = { x: 7 };
	expect(wideOut).toStrictEqual(expected);
	expect(wideOut).not.toBe(wide);
	expect(wide[7]).toStrictEqual({ x: 7, y: 0 });
	expect(omit(sparse(3, { 0: 1, 2: 3 }), ["1.a", "[2].b"])).toStrictEqual(
		sparse(3, { 0: 1, 2: 3 }),
	);
	expect(() => omit([1, new Date(0)], ["[1].a"])).toThrow(TypeError);
	const long: unknown[] = [];
	long[3] = "a";
	long[70_000] = { keep: 1, drop: 2 };
	const longOut = omit(long, ["3", "[70000].drop"]) as unknown[];
	expect(longOut.length).toBe(70_001);
	expect(Object.keys(longOut)).toStrictEqual(["70000"]);
	expect(longOut[70_000]).toStrictEqual({ keep: 1 });
	const dense = Array.from({ length: 2000 }, (_, i) => i);
	const trimmed = omit(dense, ["1999"]) as unknown[];
	expect(trimmed.length).toBe(2000);
	expect(Object.hasOwn(trimmed, 1999)).toBe(false);
	expect(trimmed[1998]).toBe(1998);
	expect(dense[1999]).toBe(1999);
});

it("omit ignores an own slice property and leaves the source array intact", () => {
	const source = sparse(3, { 0: 1, 2: 3 }) as unknown[];
	Object.defineProperty(source, "slice", {
		value(this: unknown) {
			return this;
		},
		enumerable: true,
	});
	const out = omit(source, ["0"]) as unknown[];
	expect(out).not.toBe(source);
	expect(Object.keys(out)).toStrictEqual(["2"]);
	expect(out.length).toBe(3);
	expect(Object.keys(source)).toStrictEqual(["0", "2", "slice"]);
	expect(source[0]).toBe(1);
});

it("omit never copies an array through its species constructor", () => {
	const target = [1, 2, 3];
	const species = {
		[Symbol.species]: new Proxy(class {}, { construct: () => target }),
	};
	const proxy = new Proxy(target, {
		get: (array, key, receiver) =>
			key === "constructor" ? species : Reflect.get(array, key, receiver),
	});
	const out = omit(proxy, ["0"]) as unknown[];
	expect(out).not.toBe(target);
	expect(out).toStrictEqual(sparse(3, { 1: 2, 2: 3 }));
	expect(target).toStrictEqual([1, 2, 3]);
});

it("omit skips non-enumerable elements and never reads omitted getters", () => {
	const read = vi.fn(() => "secret");
	const source = Object.defineProperties([0, 1, 2], {
		1: { get: read, enumerable: true },
		2: { value: "hidden", enumerable: false },
	});
	const out = omit(source, ["1"]) as unknown[];
	expect(read).not.toHaveBeenCalled();
	expect(out).toStrictEqual(sparse(3, { 0: 0 }));
});

it("omit keeps cycles off the path and limits path depth", () => {
	const cyclic: Record<string, unknown> = { a: 1 };
	cyclic.self = cyclic;
	expect(omit(cyclic, ["a"]).self).toBe(cyclic);
	const nest = (depth: number): object => {
		let node: object = { x: 1, y: 2 };
		for (let i = 0; i < depth; i++) node = { a: node };
		return node;
	};
	const path = (depth: number) => [[...Array(depth).fill("a"), "x"]];
	expect(JSON.stringify(omit(nest(999), path(999)))).not.toContain("x");
	expect(() => omit(nest(1000), path(1000))).toThrow(RangeError);
});

it("omit preserves null prototypes and enumerable symbols", () => {
	const key = Symbol("child");
	const keep = Symbol("keep");
	const drop = Symbol("drop");
	const child = Object.assign(sparse(2, { 0: 1 }), {
		named: 2,
		[keep]: 3,
		[drop]: 4,
	});
	Object.defineProperty(child, Symbol("hidden"), { value: 5 });
	const dict = Object.assign(Object.create(null) as object, { [key]: child });
	const out = omit(dict, [[key, drop]]);
	expect(Object.getPrototypeOf(out)).toBeNull();
	expect(out[key]).toStrictEqual(
		Object.assign(sparse(2, { 0: 1 }), { [keep]: 3 }),
	);
	expect(child[drop]).toBe(4);
});

it("omit rejects unsafe copies at the root and along a path", () => {
	class Entity {
		secret = 1;
	}
	class List extends Array<number> {}
	for (const value of [
		new Entity(),
		new Date(0),
		List.from([1]),
		Object.assign(() => 1, { secret: 1 }),
		{ toJSON: () => ({}) },
		Object.defineProperty([], "toJSON", { get: () => () => [] }),
	]) {
		expect(() => omit(value, "secret")).toThrow(TypeError);
		expect(() => omit({ value }, "value.secret")).toThrow(TypeError);
	}
});

it("pickBy and omitBy filter by value, key and source", () => {
	expect(
		pickBy({ a: 1, b: "2", c: 3 }, (value) => typeof value === "number"),
	).toStrictEqual({ a: 1, c: 3 });
	expect(
		omitBy({ a: 1, b: undefined }, (value) => value === undefined),
	).toStrictEqual({ a: 1 });

	const row = { a: 1, b: 2, fallback: 2, [Symbol("skip")]: 2 };
	const matches = (value: number, key: string, all: typeof row) =>
		key !== "fallback" && value === all.fallback;
	expect(pickBy(row, matches)).toStrictEqual({ b: 2 });
	expect(omitBy(row, matches)).toStrictEqual({ a: 1, fallback: 2 });

	const picked = pickBy([42, 0], (value) => value);
	const omitted = omitBy([42, 0], (value) => value);
	expectTypeOf(picked).toEqualTypeOf<PickedBy<number[]>>();
	expectTypeOf(omitted).toEqualTypeOf<Record<string, number>>();
	const result: PickedBy<number[]> = { "0": 42 };
	expect(picked).toStrictEqual(result);
	expect(omitted).toStrictEqual({ 1: 0 });
});

it("flattenObject emits readable paths for every leaf", () => {
	const options: FlattenOptions = { delimiter: "/" };
	const shared = { x: 1 };
	const date = new Date(0);
	const xs = Object.assign(sparse(2, { 1: 7 }), { total: 5 });
	const nested = {
		get constructor() {
			return 2;
		},
	};
	for (const [source, expected] of [
		[
			{ a: { b: 1, c: [2, { d: 3 }] } },
			{ "a.b": 1, "a.c[0]": 2, "a.c[1].d": 3 },
		],
		[[{ a: 1 }], { "[0].a": 1 }],
		[{ xs }, { "xs[1]": 7, "xs.total": 5 }],
		[
			{ a: null, b: undefined, c: {}, d: [], date },
			{ a: null, b: undefined, date },
		],
		[
			{ a: shared, b: shared },
			{ "a.x": 1, "b.x": 1 },
		],
		[{ constructor: { ["__proto__"]: 1 } }, { "constructor.__proto__": 1 }],
	] as const) {
		const flat = flattenObject(source);
		expect(flat).toStrictEqual(expected);
		for (const [path, value] of Object.entries(flat))
			expect(get(source, path)).toBe(value);
	}
	expect(flattenObject({ a: { b: 1 } }, options)).toStrictEqual({ "a/b": 1 });
	expect(flattenObject({ nested }, options)).toStrictEqual({
		"nested/constructor": 2,
	});
	expect(() => flattenObject({ nested })).toThrow(TypeError);
});

it("flattenObject rejects cycles, bad roots and ambiguous paths", () => {
	const cycle: Record<string, unknown> = {};
	cycle.self = cycle;
	for (const [source, delimiter] of [
		[cycle, "."],
		[new Date(0), "."],
		[{ "": 1 }, "."],
		[{ "a.b": 1 }, "."],
		[{ "a[": 1 }, "."],
		[{ "a]": 1 }, "."],
		[Object.assign([], { "x/y": 1 }), "/"],
		[{ b: { ab: 1 }, ba: { b: 2 } }, "aa"],
		[{}, ""],
		[{}, 1 as never],
	] as const) {
		expect(() => flattenObject(source, { delimiter })).toThrow(TypeError);
	}
});

it("invert keeps symbols and the last key for each value", () => {
	const key = Symbol("key");
	for (const [source, expected] of [
		[
			{ a: "x", b: "y" },
			{ x: "a", y: "b" },
		],
		[
			{ a: 1, b: "1", c: key },
			{ 1: "b", [key]: "c" },
		],
		[
			[null, undefined, true, 2n],
			{ null: "0", undefined: "1", true: "2", 2: "3" },
		],
		[[-0, NaN, Infinity, ""], { 0: "0", NaN: "1", Infinity: "2", "": "3" }],
	] as const) {
		expect(invert(source)).toStrictEqual(expected);
	}
	for (const value of [{}, () => 1]) {
		expect(() => invert({ value })).toThrow(TypeError);
	}
});

it("mapKeys and mapValues pass the value, key and source", () => {
	const obj = { a: 1, b: 2 };
	expect(mapKeys(obj, (_value, key) => key.toUpperCase())).toStrictEqual({
		A: 1,
		B: 2,
	});
	expect(mapValues(obj, (value) => value * 10)).toStrictEqual({ a: 10, b: 20 });
	const key = Symbol("same");
	expect(mapKeys(obj, () => key)).toStrictEqual({ [key]: 2 });
	const array = ["x", "y"];
	const label = (value: string, index: string, all: readonly string[]) =>
		all === array ? index + value : "wrong input";
	const keys = mapKeys(array, label);
	const values = mapValues(array, label);
	expectTypeOf(keys).toEqualTypeOf<Record<string, string>>();
	expectTypeOf(values).toEqualTypeOf<Record<number, string>>();
	expect(keys).toStrictEqual({ "0x": "x", "1y": "y" });
	expect(values).toStrictEqual({ 0: "0x", 1: "1y" });
	expectTypeOf(mapValues({ a: 1, [key]: 2 }, () => true)).toEqualTypeOf<{
		a: boolean;
	}>();
	let reads = 0;
	expect(
		mapKeys(
			{
				get price() {
					return ++reads;
				},
			},
			(value) => String(value),
		),
	).toStrictEqual({ "1": 1 });
	expect(reads).toBe(1);
});

it("record operations read own enumerable string keys only", () => {
	const obj = Object.create({ inherited: 1 }) as object;
	Object.defineProperty(obj, "hidden", { value: 2 });
	Object.assign(obj, { [Symbol("skip")]: 3 });
	for (const input of [obj, null, undefined]) {
		expect(pickBy(input, () => true)).toStrictEqual({});
		expect(omitBy(input, () => false)).toStrictEqual({});
		expect(invert(input)).toStrictEqual({});
		expect(mapKeys(input, () => "k")).toStrictEqual({});
		expect(mapValues(input, () => 1)).toStrictEqual({});
	}
});

it("record operations write __proto__ as own data", () => {
	const source = { ["__proto__"]: "a" };
	for (const out of [
		pick(source, ["__proto__"]),
		omit(source, []),
		pickBy(source, () => true),
		omitBy(source, () => false),
		flattenObject(source),
		invert({ a: "__proto__" }),
		mapKeys({ k: "a" }, () => "__proto__"),
		mapValues(source, (value) => value),
	]) {
		expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
		expect(Object.getOwnPropertyDescriptor(out, "__proto__")?.value).toBe("a");
	}
});
