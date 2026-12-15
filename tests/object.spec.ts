import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { expect, expectTypeOf, it } from "vitest";
import {
	type FlattenOptions,
	flattenObject,
	get,
	has,
	omit,
	type Path,
	type Paths,
	pick,
	set,
	unset,
} from "../src/object/index.ts";
import { sparse } from "./sparse.ts";

const symbol = Symbol("title");

it("uses the same literal keys and string grammar across path operations", () => {
	const rows: { key: PropertyKey; path: Path }[] = [
		{ key: 0, path: -0 },
		{ key: "1.5", path: 1.5 },
		{ key: "NaN", path: NaN },
		{ key: "Infinity", path: Infinity },
		{ key: symbol, path: symbol },
		{ key: "first.last", path: ["first.last"] },
		{ key: "first.last", path: "['first.last']" },
		{ key: "first'last", path: "['first\\'last']" },
		{ key: "🪁", path: '["🪁"]' },
		{ key: "", path: "" },
	];
	for (const { key, path } of rows) {
		const source = { [key]: "draft", active: true };
		const paths = Array.isArray(path) ? [path] : (path as PropertyKey);
		expect(get(source, path)).toBe("draft");
		expect(has(source, path)).toBe(true);
		expect(pick(source, paths)).toStrictEqual({ [key]: "draft" });
		expect(omit(source, paths)).toStrictEqual({ active: true });
		expect(source).toStrictEqual({ [key]: "draft", active: true });
		expect(set(source, path, "ready")).toBe(source);
		expect(source).toStrictEqual({ [key]: "ready", active: true });
		expect(unset(source, path)).toBe(true);
		expect(source).toStrictEqual({ active: true });
	}
	const source = { orders: [[{ item: "tea" }]] };
	expect(get(source, "orders[0][0].item")).toBe("tea");
	expect(get(source, ["orders", 0, 0, "item"])).toBe("tea");
	expect(get(source, [])).toBeUndefined();
	expect(has(source, [])).toBe(false);
	expect(set(source, [], "coffee")).toBe(source);
	expect(unset(source, [])).toBe(true);
	expect(pick(source, [[]])).toStrictEqual({});
	expect(omit(source, [[]])).toStrictEqual(source);
	expect(source.orders[0][0].item).toBe("tea");

	expectTypeOf<Path>().toEqualTypeOf<PropertyKey | readonly PropertyKey[]>();
	expectTypeOf<Paths>().toEqualTypeOf<PropertyKey | readonly Path[]>();
});

it("reads path arrays and selection lists by index", () => {
	const source = { title: "Record", items: [{ id: 7, label: "first" }] };
	const path = Object.assign(["items", 0, "id"] as const, {
		[Symbol.iterator]: () => [].values(),
	});
	const paths = Object.assign(["title", path] as const, {
		[Symbol.iterator]: () => [].values(),
	});
	expect(get(source, path)).toBe(7);
	expect(pick(source, paths)).toStrictEqual({
		title: "Record",
		items: [{ id: 7 }],
	});
	expect(omit(source, paths)).toStrictEqual({ items: [{ label: "first" }] });
});

it("rejects malformed, sparse and oversized paths before selecting or changing values", () => {
	let reads = 0;
	const source = {
		get name() {
			reads++;
			return "Ada";
		},
	};
	for (const path of [
		"items[sku]",
		"items[01]",
		"items[0]name",
		"items]",
		"items['sku]",
	]) {
		expect(() => get(source, path)).toThrow(TypeError);
		expect(() => has(source, path)).toThrow(TypeError);
		expect(() => set(source, path, 1)).toThrow(TypeError);
		expect(() => unset(source, path)).toThrow(TypeError);
		expect(() => pick(source, ["name", path])).toThrow(TypeError);
		expect(() => omit(source, ["unused", path])).toThrow(TypeError);
	}
	const hole = new Array<string>(1);
	const huge = new Array<string>(2 ** 25);
	expect(() => get(source, hole)).toThrow(TypeError);
	expect(() => get(source, huge)).toThrow(RangeError);
	expect(() => get(source, "a".repeat(2 ** 20 + 1))).toThrow(RangeError);
	for (const select of [pick, omit]) {
		expect(() => select(source, hole)).toThrow(TypeError);
		expect(() => select(source, huge)).toThrow(RangeError);
	}
	expect(reads).toBe(0);
});

it("gets inherited and own values, using a fallback only for undefined or missing values", () => {
	class Label {
		get text() {
			return "sample";
		}
	}
	const cases = [
		[new Label(), "text", "sample"],
		[Object.assign(Object.create(null), { value: false }), "value", false],
		[{ value: null }, "value", null],
		[{ value: undefined }, "value", "missing"],
		[{ value: null }, "value.name", "missing"],
		[undefined, "name", "missing"],
		[null, "name", "missing"],
		["🪁", "length", 2],
		[new Map([["color", "blue"]]), "size", 1],
		[new Set(["blue"]), "size", 1],
		[Uint8Array.of(9), 0, 9],
		[sparse(2, { 1: "blue" }), 0, "missing"],
	] as const;
	for (const [source, path, expected] of cases)
		expect(get(source, path, "missing")).toBe(expected);
	expectTypeOf(get({}, "x", "missing")).toBeUnknown();
});

it("checks presence at each own step without reading the terminal value", () => {
	let reads = 0;
	const source = {
		get item() {
			return {
				get label() {
					reads++;
					return undefined;
				},
			};
		},
	};
	const cases = [
		[source, "item.label", true],
		[{ item: Object.create({ label: "inherited" }) }, "item.label", false],
		[["draft"], 0, true],
		[sparse(2, { 1: undefined }), 1, true],
		[sparse(2, { 1: undefined }), 0, false],
		["", "length", true],
		[null, "item", false],
	] as const;
	for (const [value, path, expected] of cases)
		expect(has(value, path)).toBe(expected);
	expect(reads).toBe(0);
});

it("allows own data keys while guarding prototype-reaching paths", () => {
	class Shape {
		draw() {
			return "circle";
		}
	}
	const source = { shape: Shape, item: {} };
	for (const path of [
		"item.__proto__",
		"item.constructor",
		"shape.prototype",
	]) {
		expect(get(source, path, "missing")).toBe("missing");
		expect(has(source, path)).toBe(false);
		expect(pick(source, path)).toStrictEqual({});
		expect(unset(source, path)).toBe(false);
	}
	const data = {
		["__proto__"]: { label: "draft" },
		constructor: "Shape",
		prototype: "circle",
	};
	for (const path of ["__proto__", "constructor", "prototype"]) {
		expect(get(data, path)).toBe(Reflect.get(data, path));
		expect(has(data, path)).toBe(true);
		const copy = pick(data, path);
		expect(copy).toStrictEqual({ [path]: Reflect.get(data, path) });
		expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
	}
	set(data, "__proto__.label", "ready");
	expect(data.__proto__.label).toBe("ready");
	expect(unset(data, "__proto__.label")).toBe(true);
	expect(data.__proto__).toStrictEqual({});
	let reads = 0;
	const fields = {
		get constructor() {
			reads++;
			return "Shape";
		},
	};
	expect(get(fields, "constructor")).toBeUndefined();
	expect(has(fields, "constructor")).toBe(false);
	expect(pick(fields, "constructor")).toStrictEqual({});
	expect(unset(fields, "constructor")).toBe(false);
	expect(reads).toBe(0);
	const copy = omit(data, "constructor");
	expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
	expect(Object.hasOwn(copy, "__proto__")).toBe(true);
});

it("sets in place, builds missing containers and uses ordinary setters", () => {
	const source = { stock: 5 };
	expect(set(source, "stock[0].name", "tea")).toBe(source);
	expect(source).toStrictEqual({ stock: [{ name: "tea" }] });
	expect(set({}, "shop.address.city", "León")).toStrictEqual({
		shop: { address: { city: "León" } },
	});
	let stored = "";
	const settings = {
		set locale(value: string) {
			stored = value;
		},
	};
	expect(set(settings, "locale", "es")).toBe(settings);
	expect(stored).toBe("es");
	for (const primitive of [null, undefined, true, Infinity, 4n, symbol, "text"])
		expect(set(primitive, "name", 1)).toBe(primitive);
	expectTypeOf(set(settings, "locale", "es")).toEqualTypeOf<typeof settings>();
});

it("sets terminal constructor and prototype as own data and rejects unsafe writes", () => {
	const source = { item: {} };
	for (const key of ["constructor", "prototype"]) {
		const path = `item.${key}`;
		expect(set(source, path, "label")).toBe(source);
		expect(Object.hasOwn(source.item, key)).toBe(true);
	}
	expect(source.item).toStrictEqual({
		constructor: "label",
		prototype: "label",
	});
	const fixed = Object.defineProperty({}, "constructor", { value: "fixed" });
	const writable = Object.defineProperty({}, "constructor", {
		value: "old",
		writable: true,
	});
	set(writable, "constructor", "label");
	expect(Object.getOwnPropertyDescriptor(writable, "constructor")).toEqual({
		value: "label",
		writable: true,
		enumerable: false,
		configurable: false,
	});
	const accessor = {
		get prototype() {
			return "accessor";
		},
	};
	const inherited = { theme: { color: "red" } };
	const derived = Object.create(inherited) as typeof inherited;
	for (const [target, path] of [
		[{}, "__proto__"],
		[{}, "item.constructor.name"],
		[{}, "item.prototype.name"],
		[fixed, "constructor"],
		[accessor, "prototype"],
		[derived, "theme.color"],
	] as const) {
		expect(() => set(target, path, "blue")).toThrow(TypeError);
	}
	expect(fixed.constructor).toBe("fixed");
	expect(inherited.theme.color).toBe("red");
});

it("allows appending and shrinking arrays while refusing writes past the end", () => {
	const items = ["tea"];
	expect(set(items, 1, "coffee")).toBe(items);
	expect(items).toStrictEqual(["tea", "coffee"]);
	const source = {};
	expect(() => set(source, "items[3]", "milk")).toThrow(RangeError);
	expect(source).toStrictEqual({});
	expect(() => set(items, 3, "milk")).toThrow(RangeError);
	expect(() => set(items, "length", 3)).toThrow(RangeError);
	let coerced = false;
	expect(() =>
		set(items, "length", {
			valueOf() {
				coerced = true;
				return 1;
			},
		}),
	).toThrow(RangeError);
	expect(coerced).toBe(false);
	expect(items).toStrictEqual(["tea", "coffee"]);
	expect(set(items, "length", 1)).toStrictEqual(["tea"]);
});

it("unsets an own property without compacting arrays and reports blocked deletes", () => {
	const source = { items: ["tea", "milk"], text: "tea" };
	expect(unset(source, "items[0]")).toBe(true);
	expect(source.items).toStrictEqual(sparse(2, { 1: "milk" }));
	const inherited = { settings: { theme: "light" } };
	expect(unset(Object.create(inherited), "settings.theme")).toBe(false);
	expect(inherited.settings.theme).toBe("light");
	for (const [target, path, deleted] of [
		[source, "missing.name", true],
		[null, "name", true],
		[source, "text[0]", false],
		["tea", "length", false],
		["tea", "missing", true],
		[Object.freeze({ name: "tea" }), "name", false],
	] as const)
		expect(unset(target, path)).toBe(deleted);
	expect(source.text).toBe("tea");
});

it("picks shared prefixes into new containers and keeps selected leaves by reference", () => {
	const detail = { id: 1, label: "tea" };
	const items = new Array<typeof detail>(3);
	items[1] = detail;
	const rows = Object.assign(items, { total: 1 });
	const source = { rows, detail, note: undefined };
	const expected = {
		rows: Object.assign(sparse(2, { 1: { id: 1 } }), { total: 1 }),
		note: undefined,
	};
	for (const paths of [
		["rows.total", "rows[1].id", "rows[0]", "note"],
		["note", "rows[1].id", "rows.total"],
	])
		expect(pick(source, paths)).toStrictEqual(expected);
	expect(pick(source, ["rows.total", "rows[0]"])).toStrictEqual({
		rows: { total: 1 },
	});
	for (const paths of [
		["rows[1]", "rows.length"],
		["rows.length", "rows[1]"],
	])
		expect(pick(source, paths)).toStrictEqual({
			rows: sparse(3, { 1: detail }),
		});
	for (const paths of [
		["detail", "detail.id"],
		["detail.id", "detail"],
	])
		expect(pick(source, paths).detail).toBe(detail);
	expect(pick({ record: { 0: "tea" } }, "record[0]")).toStrictEqual({
		record: { 0: "tea" },
	});
	expect(pick("tea", 0)).toStrictEqual({ 0: "t" });
	expect(pick(null, "name")).toStrictEqual({});
	expect(pick(Object.create({ id: 1 }), "id")).toStrictEqual({});
	expect(source.rows[1]).toBe(detail);
	expect(detail).toStrictEqual({ id: 1, label: "tea" });

	expectTypeOf(pick(detail, "id")).toEqualTypeOf<{ id?: number }>();
	expectTypeOf(pick(source, "rows[1].id").rows?.[1]?.id).toEqualTypeOf<
		number | undefined
	>();
});

it("omits without compacting holes or changing shared data, and copies enumerable metadata", () => {
	const tag = Symbol("tag");
	const dropped = Symbol("dropped");
	const settings = { keep: 1, secret: 2 };
	const leaf = new Date(0);
	let omittedReads = 0;
	const rows = Object.assign(sparse(5, { 1: "remove", 2: undefined }), {
		note: "keep",
		"01": settings,
		[tag]: settings,
		[dropped]: true,
	});
	Object.defineProperties(rows, {
		1: {
			get() {
				omittedReads++;
				return "remove";
			},
		},
		hidden: { value: "hidden" },
	});
	const source = { rows, leaf, note: "root" };
	const copy = omit(source, [
		"rows[1]",
		"rows.length",
		"rows.note",
		"missing.name",
		["rows", dropped],
		["rows", "01", "secret"],
		["rows", tag, "secret"],
	]);
	expect(omittedReads).toBe(0);
	expect(copy).toStrictEqual({
		rows: Object.assign(sparse(5, { 2: undefined }), {
			"01": { keep: 1 },
			[tag]: { keep: 1 },
		}),
		leaf,
		note: "root",
	});
	expect(copy.rows).not.toBe(rows);
	expect(copy.leaf).toBe(leaf);
	expect(Object.hasOwn(rows, 1)).toBe(true);
	expect(settings).toStrictEqual({ keep: 1, secret: 2 });
	const dict = Object.assign(Object.create(null) as Record<string, unknown>, {
		["__proto__"]: settings,
		drop: 1,
		[tag]: leaf,
	});
	const copiedDict = omit(dict, "drop");
	expect(Object.getPrototypeOf(copiedDict)).toBeNull();
	expect(Reflect.ownKeys(copiedDict)).toEqual(["__proto__", tag]);
	expect(Object.getOwnPropertyDescriptor(copiedDict, "__proto__")?.value).toBe(
		settings,
	);
	expect(Object.getOwnPropertyDescriptor(copiedDict, tag)?.value).toBe(leaf);
	expect(omit(null, "missing")).toStrictEqual({});
	expect(omit([], [])).toStrictEqual([]);
	const foreign = runInNewContext('({ rows: ["drop", "keep"] })') as {
		rows: string[];
	};
	expect(omit(foreign, "rows[0]")).toStrictEqual({
		rows: sparse(2, { 1: "keep" }),
	});

	expectTypeOf(omit(settings, "secret")).toEqualTypeOf<{ keep?: number }>();
	expectTypeOf(omit([1], 0)[0]).toEqualTypeOf<number | undefined>();
});

it("omits descendants in source order before reading later array elements", () => {
	const rows = new Array<{ label: string; secret?: string }>(600);
	rows[0] = {
		get label() {
			rows[1] = { label: "updated" };
			return "first";
		},
		secret: "draft",
	};
	rows[300] = {
		get label() {
			const next = rows[1].label;
			rows[301] = { label: "replacement", secret: "draft" };
			Reflect.deleteProperty(rows, 302);
			return next;
		},
		secret: "draft",
	};
	rows[301] = { label: "original", secret: "draft" };
	rows[302] = { label: "removed" };
	const out = omit(rows, ["[301].secret", "[300].secret", "[0].secret"]);
	expect(out).toStrictEqual(
		sparse(600, {
			0: { label: "first" },
			1: { label: "updated" },
			300: { label: "updated" },
			301: { label: "replacement" },
		}),
	);
	expect(rows[0].secret).toBe("draft");
	expect(rows[300].secret).toBe("draft");
	expect(rows[301]).toStrictEqual({ label: "replacement", secret: "draft" });
});

it("refuses to omit inside opaque objects or copy serialization hooks", () => {
	class Account {
		name = "Ada";
	}
	class Rows extends Array<number> {}
	for (const opaque of [
		new Account(),
		new Rows(1),
		new Date(0),
		new Map(),
		new Set(),
		Uint8Array.of(1),
		new ArrayBuffer(1),
		/tea/,
		() => "tea",
		Promise.resolve("tea"),
	]) {
		expect(() => omit(opaque, "name")).toThrow(TypeError);
		expect(() => omit({ value: opaque }, "value.name")).toThrow(TypeError);
		expect(omit({ value: opaque }, "other").value).toBe(opaque);
	}

	let reads = 0;
	const hook = {
		get toJSON() {
			reads++;
			return () => ({});
		},
		secret: "draft",
	};
	expect(() => omit({ user: hook }, "user.secret")).toThrow(TypeError);
	expect(() => omit({ toJSON: () => ({}), secret: "draft" }, "secret")).toThrow(
		TypeError,
	);
	expect(omit({ toJSON: "data", secret: "draft" }, "secret")).toStrictEqual({
		toJSON: "data",
	});
	const lateRecord = {
		get kept() {
			Object.defineProperty(this, "toJSON", {
				get() {
					reads++;
					return () => ({});
				},
			});
			return 1;
		},
		toJSON: null,
		secret: "draft",
	};
	const lateArray = [{ secret: "draft" }];
	Object.defineProperty(lateArray, 0, {
		get() {
			Object.assign(lateArray, { toJSON: () => [] });
			return { secret: "draft" };
		},
	});
	expect(() => omit(lateRecord, "secret")).toThrow(TypeError);
	expect(() => omit(lateArray, "[0].secret")).toThrow(TypeError);
	expect(reads).toBe(0);
});

it("omits through the depth limit on a small Node stack", () => {
	const entry = new URL("../src/object/index.ts", import.meta.url).href;
	const probe = `import assert from "node:assert/strict";
import { omit } from ${JSON.stringify(entry)};
for (const shape of ["record", "array", "mixed"]) {
  const arrayLeaf = shape === "array";
  const leaf = arrayLeaf ? [1, 2] : { drop: 1, keep: 2 };
  const path = [arrayLeaf ? 0 : "drop"];
  let source = leaf;
  for (let level = 1; level < 1000; level++) {
    const array = shape === "array" || (shape === "mixed" && level % 2 === 1);
    source = array ? [source] : { child: source };
    path.unshift(array ? 0 : "child");
  }
  assert.throws(() => omit({ child: source }, [["child", ...path]]), {
    name: "RangeError", message: "nesting deeper than 1000 levels",
  });
  let result = omit(source, [path]);
  for (const key of path.slice(0, -1)) result = result[key];
  assert.deepEqual(result, arrayLeaf ? [, 2] : { keep: 2 }, shape);
  assert.deepEqual(leaf, arrayLeaf ? [1, 2] : { drop: 1, keep: 2 }, shape);
}`;
	execFileSync(process.execPath, [
		"--stack-size=256",
		"--input-type=module",
		"--eval",
		probe,
	]);
});

it("flattens records and arrays with the chosen delimiter and keeps opaque leaves", () => {
	const leaf = new Date(0);
	const shared = { note: null };
	const source = {
		items: Object.assign(sparse(3, { 1: { name: "tea" }, 2: undefined }), {
			total: 1,
		}),
		empty: [[], {}],
		leaf,
		primary: shared,
		secondary: shared,
		constructor: "invoice",
		["__proto__"]: "data",
	};
	for (const delimiter of [".", "/"]) {
		const options: FlattenOptions = delimiter === "." ? {} : { delimiter };
		const flat = flattenObject(source, options);
		expect(flat).toStrictEqual({
			[`items[1]${delimiter}name`]: "tea",
			"items[2]": undefined,
			[`items${delimiter}total`]: 1,
			leaf,
			[`primary${delimiter}note`]: null,
			[`secondary${delimiter}note`]: null,
			constructor: "invoice",
			["__proto__"]: "data",
		});
		expect(Object.getPrototypeOf(flat)).toBe(Object.prototype);
		expect(flat.leaf).toBe(leaf);
		if (delimiter === ".") {
			for (const [key, value] of Object.entries(flat))
				expect(get(source, key)).toBe(value);
		}
	}
	expect(flattenObject([{ title: "tea" }])).toStrictEqual({
		"[0].title": "tea",
	});
	expect(
		flattenObject(Object.assign(Object.create(null), { title: "tea" })),
	).toStrictEqual({ title: "tea" });
	expectTypeOf(flattenObject(source)).toEqualTypeOf<Record<string, unknown>>();
});

it("rejects unrepresentable segments with either delimiter", () => {
	let reads = 0;
	const accessor = {
		vehicle: {
			get constructor() {
				reads++;
				return "sedan";
			},
		},
	};
	for (const delimiter of [".", "/"]) {
		for (const key of ["", "item[", "item]", `first${delimiter}last`]) {
			const source = { fields: Object.assign([], { [key]: "draft" }) };
			expect(() => flattenObject(source, { delimiter })).toThrow(TypeError);
		}
		expect(() => flattenObject(accessor, { delimiter })).toThrow(TypeError);
	}
	expect(reads).toBe(0);
	expect(flattenObject({ "first/last": "Ada" })).toStrictEqual({
		"first/last": "Ada",
	});
	expect(
		flattenObject({ "first.last": "Ada" }, { delimiter: "/" }),
	).toStrictEqual({ "first.last": "Ada" });
	expect(() =>
		flattenObject({ b: { ab: 1 }, ba: { b: 2 } }, { delimiter: "aa" }),
	).toThrow(TypeError);
	for (const invalid of [new Date(0), new Map(), Uint8Array.of(1), () => "tea"])
		expect(() => flattenObject(invalid)).toThrow(TypeError);
	const cyclic: { self?: object } = {};
	cyclic.self = cyclic;
	expect(() => flattenObject(cyclic)).toThrow(TypeError);
});

it("rejects empty and non-string delimiters from JavaScript", () => {
	for (const delimiter of ["", null, 1]) {
		const options = { delimiter } as FlattenOptions;
		expect(() => flattenObject({}, options)).toThrow(TypeError);
	}
});

it("bounds flattening depth, repeated work, and output path lengths", () => {
	let chain: object = { leaf: 1 };
	for (let i = 0; i < 1000; i++) chain = { next: chain };
	expect(() => flattenObject(chain)).toThrow(RangeError);
	for (const leaf of [{}, { leaf: 1 }]) {
		let shared: object = leaf;
		for (let i = 0; i < 19; i++) shared = { left: shared, right: shared };
		expect(() => flattenObject(shared)).toThrow(RangeError);
	}
	const key = "a".repeat(2 ** 20);
	const source = { [key]: { leaf: 1 } };
	expect(() => flattenObject(source)).toThrow(RangeError);
	expect(flattenObject(source, { delimiter: "/" })[`${key}/leaf`]).toBe(1);
	let longOutput: object = { leaf: 1 };
	for (let i = 0; i < 128; i++) longOutput = { [key]: longOutput };
	expect(() => flattenObject(longOutput, { delimiter: "/" })).toThrow(
		RangeError,
	);
});
