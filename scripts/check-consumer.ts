import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderedExports, type SymbolDoc } from "./check-docs.ts";
import { pkg, root, specifier } from "./packages.ts";

const typescript = process.env.CONSUMER_TYPESCRIPT;

const projects = {
	"tsconfig.node.json": {
		module: "NodeNext",
		moduleResolution: "NodeNext",
		lib: ["ESNext"],
		types: ["node"],
		typeRoots: [join(root, "node_modules", "@types")],
	},
	"tsconfig.browser.json": {
		module: "ESNext",
		moduleResolution: "Bundler",
		lib: ["ESNext", "DOM", "DOM.Iterable"],
		types: [],
	},
};

function run(command: string, args: string[], cwd: string): string {
	return execFileSync(command, args, {
		cwd,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "inherit"],
	});
}

function writeJson(path: string, value: unknown): void {
	writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function installApp(dir: string, dependencies: Record<string, string>): void {
	mkdirSync(dir);
	writeJson(join(dir, "package.json"), {
		name: "consumer",
		private: true,
		type: "module",
		scripts: { install: "node install.js" },
		dependencies,
	});
	writeFileSync(
		join(dir, "install.js"),
		"import { writeFileSync } from 'node:fs'\nwriteFileSync('install-ran', '')\n",
	);
	run(
		"npm",
		[
			"install",
			"--no-save",
			"--no-package-lock",
			"--ignore-scripts",
			"--no-audit",
			"--no-fund",
		],
		dir,
	);
	if (existsSync(join(dir, "install-ran")))
		throw new Error("npm install ran lifecycle scripts");
}

function typeProbes(
	subpath: string,
	spec: string,
	entryIndex: number,
): string[] {
	const probes: string[] = [];

	function addProbes(symbols: SymbolDoc[], prefix = ""): void {
		// Deno renders a second name for the same symbol as a reference to one declaration.
		// Recover the entire group so a reference to a value also probes its merged type.
		const declarationsByLocation = new Map(
			symbols.flatMap(({ declarations }) =>
				declarations.map(
					({ location }) =>
						[
							`${location.filename}:${location.byteIndex}`,
							declarations,
						] as const,
				),
			),
		);
		for (let { name, declarations } of symbols) {
			const qualified = `${prefix}${name}`;
			const target = declarations.find(({ def }) => def.target)?.def.target;
			if (target) {
				const original = declarationsByLocation.get(
					`${target.filename}:${target.byteIndex}`,
				);
				if (!original)
					throw new Error(`Cannot resolve ${spec} export ${qualified}`);
				declarations = original;
			}
			const id = `Type${entryIndex}_${probes.length}`;
			const type = declarations.find(({ kind }) =>
				["typeAlias", "interface", "class", "enum"].includes(kind),
			);
			if (type) {
				const args = type.def.typeParams?.map(() => "never") ?? [];
				const generics = args.length ? `<${args.join(", ")}>` : "";
				probes.push(
					`export type ${id} = import('${spec}').${qualified}${generics}`,
				);
			} else if (!prefix) {
				probes.push(`export type { ${name} as ${id} } from '${spec}'`);
			}
			for (const { def } of declarations) {
				if (def.elements) addProbes(def.elements, `${qualified}.`);
			}
		}
	}

	addProbes(renderedExports(pkg.jsrExports[subpath]));
	return probes;
}

const removedIds = ["uniqueId", "uuid", "uuidv7"];
const removedArray = [
	"zip",
	"range",
	"dropWhile",
	"takeWhile",
	"remove",
	"difference",
	"intersection",
	"union",
	"xor",
	"uniqBy",
	"unionBy",
];
const removedCollections = [
	"keys",
	"values",
	"entries",
	"size",
	"isEmpty",
	"includes",
	"every",
	"filter",
	"find",
	"findLast",
	"flatMap",
	"forEach",
	"map",
	"reduce",
	"reduceRight",
	"some",
	"reject",
	"forEachRight",
	"groupBy",
	"partition",
	"keyBy",
	"sortBy",
	"sumBy",
	"meanBy",
	"bisect",
	"insort",
	"insortLeft",
	"CollectionReducer",
];
const removedObject = [
	"pickBy",
	"omitBy",
	"invert",
	"mapKeys",
	"mapValues",
	"defaults",
	"matches",
	"PickedBy",
	"PlainKey",
];
const removedFunction = [
	"curry",
	"compose",
	"flow",
	"once",
	"Curried",
	"LooseFunction",
];
const removedAsync = ["sleep", "timeout", "SleepOptions", "TimeoutOptions"];
const removedString = ["words", "capitalize", "truncate", "TruncateOptions"];
const removedNumber = ["clamp", "inRange", "sum", "round", "ceil", "floor"];
const removedRandom = ["random", "randomInt", "RandomNumberOptions"];
const removedSubpaths = ["./encoding", "./is"];
const removedExportProbes = [
	...[
		"fromHex",
		"fromBase64",
		"toHex",
		"toBase64",
		"FromBase64Options",
		"ToBase64Options",
		"digest",
		"DigestAlgorithm",
		"isArrayLike",
		"isError",
		"isNil",
		...removedIds,
		...removedArray,
		...removedCollections,
		...removedObject,
		...removedFunction,
		...removedAsync,
		...removedString,
		...removedNumber,
		...removedRandom,
	].map(
		(name) =>
			`export type { ${name} as Root_${name} } from '${specifier(".")}'`,
	),
	...removedObject.map(
		(name) =>
			`export type { ${name} as Object_${name} } from '${specifier("./object")}'`,
	),
	...["digest", "DigestAlgorithm"].map(
		(name) =>
			`export type { ${name} as Hash_${name} } from '${specifier("./hash")}'`,
	),
	...removedIds.map(
		(name) =>
			`export type { ${name} as Id_${name} } from '${specifier("./id")}'`,
	),
	...removedArray.map(
		(name) =>
			`export type { ${name} as Array_${name} } from '${specifier("./array")}'`,
	),
	...removedCollections.map(
		(name) =>
			`export type { ${name} as Collections_${name} } from '${specifier("./collections")}'`,
	),
	...removedFunction.map(
		(name) =>
			`export type { ${name} as Function_${name} } from '${specifier("./function")}'`,
	),
	...removedAsync.map(
		(name) =>
			`export type { ${name} as Async_${name} } from '${specifier("./async")}'`,
	),
	...removedString.map(
		(name) =>
			`export type { ${name} as String_${name} } from '${specifier("./string")}'`,
	),
	...removedNumber.map(
		(name) =>
			`export type { ${name} as Number_${name} } from '${specifier("./number")}'`,
	),
	...removedRandom.map(
		(name) =>
			`export type { ${name} as Random_${name} } from '${specifier("./random")}'`,
	),
	...removedSubpaths.map(
		(subpath) => `export type * from '${specifier(subpath)}'`,
	),
].map((probe) => `// @ts-expect-error Removed package API\n${probe}`);

const exactTypes = `
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
declare function exact<Expected>(): <Actual>(value: Actual, ...check: Equal<Actual, Expected> extends true ? [] : [never]) => void;
`;

const collectionInferenceProbes = `
import { countBy, orderBy } from '${specifier("./collections")}';
import { sample } from '${specifier(".")}';
${exactTypes}

type Pair = [string, number];
type MapValue = number | Pair;
declare const structuralMap: ReadonlyMap<string, number>;
declare const structuralSet: ReadonlySet<"ready">;

const ordered = orderBy(structuralMap, [(value, key, source) => {
	exact<MapValue>()(value);
	exact<string | number>()(key);
	exact<typeof structuralMap>()(source);
	return typeof value === "number" ? value : value[1];
}]);
exact<MapValue[]>()(ordered);
exact<MapValue | undefined>()(sample(structuralMap));

countBy(structuralSet, (value, key) => {
	exact<"ready">()(value);
	exact<"ready" | number>()(key);
	return key;
});

const nativeMap = new Map([["pending", 3]]);
exact<MapValue[]>()(orderBy(nativeMap, [(_, key) => {
	exact<string | number>()(key);
	return key;
}]));
exact<MapValue | undefined>()(sample(nativeMap));

const nativeSet = new Set(["ready"] as const);
countBy(nativeSet, (_, key) => {
	exact<"ready" | number>()(key);
	return key;
});
exact<"ready" | undefined>()(sample(nativeSet));

function checkPairs(source: Iterable<Pair>) {
	exact<MapValue | undefined>()(sample(source));
	exact<MapValue[]>()(orderBy(source, [(value, key) => {
		exact<MapValue>()(value);
		exact<string | number | Pair>()(key);
		return typeof value === "number" ? value : value[1];
	}]));
}
const pairs: Pair[] = [["pending", 3]];
checkPairs(nativeMap);
checkPairs(new Set(pairs));
checkPairs(pairs);

function checkArrayLike(source: Iterable<ArrayLike<number>>) {
	exact<ArrayLike<number> | number | undefined>()(sample(source));
}
checkArrayLike(new Map([[1, 2]]));

type Indexed = { readonly 0: string; readonly 1: number };
function checkIndexed(source: Iterable<Indexed>) {
	exact<Indexed | number | undefined>()(sample(source));
	countBy(source, (_, key) => {
		exact<string | number | Indexed>()(key);
		return 1;
	});
}
checkIndexed(nativeMap);

function checkStrings(source: Iterable<string>) {
	countBy(source, (value, key) => {
		exact<string>()(value);
		exact<string | number>()(key);
		return key;
	});
}
checkStrings(nativeSet);
checkStrings(["ready"]);

const pairSortKey = ([, value]: Pair, key: number) => value + key;
exact<Pair[]>()(orderBy(pairs, [pairSortKey]));
exact<Pair[]>()(orderBy(nativeMap.entries(), [pairSortKey]));
function* generatePairs() {
	yield* pairs;
}
exact<Pair[]>()(orderBy(generatePairs(), [pairSortKey]));
exact<number[]>()(orderBy(Uint8Array.of(1), [(value, key) => {
	exact<number>()(value);
	exact<number>()(key);
	return value;
}]));
exact<number[]>()(orderBy(Array.from(nativeMap.values()), [(value) => value]));
`;

function objectPathProbes(subpath: string): string {
	return `
import { flattenObject, get, has, omit, pick, set, unset, type FlattenOptions, type Path, type Paths } from '${specifier(subpath)}';
${exactTypes}

type ExpectedPath = PropertyKey | readonly PropertyKey[];
type ExpectedPaths = PropertyKey | readonly ExpectedPath[];
declare const publicPath: Path;
declare const publicPaths: Paths;
declare const flattenOptions: FlattenOptions;
exact<ExpectedPath>()(publicPath);
exact<ExpectedPaths>()(publicPaths);
exact<{ delimiter?: string }>()(flattenOptions);
exact<Record<string, unknown>>()(flattenObject({ vehicle: { model: "sedan" } }, { delimiter: "/" }));
// @ts-expect-error A delimiter must be a string.
flattenObject({}, { delimiter: 1 });

const key = Symbol();
const record = { 1: "one", [key]: true, list: [{ id: 7, label: "first" }] };
const nested = ["list", 0, "id"] as const;
for (const path of [1, key, nested] as const) {
	exact<unknown>()(get(record, path, "default"));
	exact<boolean>()(has(record, path));
	exact<typeof record>()(set(record, path, 8));
	exact<boolean>()(unset(record, path));
}
// @ts-expect-error A boolean is outside Path.
get(record, true);
// @ts-expect-error A path segment must be a property key.
set(record, [false], 8);
// @ts-expect-error A boxed number is outside Path.
has(record, new Number(1));
// @ts-expect-error An object is outside Path.
unset(record, { key });
// @ts-expect-error A boolean is outside Paths.
pick(record, true);
// @ts-expect-error An object is outside Paths.
omit(record, [{}]);

type SelectedKeys = Partial<Pick<typeof record, 1 | typeof key>>;
type RemainingKeys = Partial<Pick<typeof record, "list">>;
const keys = [1, key] as const;
exact<SelectedKeys>()(pick(record, keys));
exact<RemainingKeys>()(omit(record, keys));
exact<{}>()(pick(record, []));
exact<Partial<typeof record>>()(omit(record, []));
for (const paths of [1, "1", [1], ["1"], [[1]], [["1"]]] as const) {
	exact<{ 1?: string }>()(pick(record, paths));
	exact<Partial<Omit<typeof record, 1>>>()(omit(record, paths));
}
exact<{ [key]?: boolean }>()(pick(record, key));
exact<Partial<Omit<typeof record, typeof key>>>()(omit(record, [[key]]));

const digits = { "2": true, "1.5": "fraction", "01": 4, "a.b": "literal", a: { b: 3 } };
exact<{ "2"?: boolean; "1.5"?: string; "a.b"?: string }>()(pick(digits, [2, 1.5, ["a.b"]]));
exact<{ "01"?: number; a?: { b: number } }>()(omit(digits, [2, ["1.5"], ["a.b"]]));
exact<number | undefined>()(pick(digits, "a.b").a?.b);

const picked = pick(record, [nested]);
exact<typeof picked>()(pick(record, "list[0].id"));
exact<typeof picked>()(pick(record, [1, key, nested]));
exact<number | undefined>()(picked.list?.[0]?.id);
type StringSelection = { [index: number]: string | undefined; length?: number };
type NestedStringSelection = { [index: number]: string | object | undefined; length?: number };
exact<string | NestedStringSelection | undefined>()(picked.list?.[0]?.label);
// @ts-expect-error A projected element can lack label.
picked.list?.[0]?.label.toUpperCase();
const omitted = omit(record, [["list", 0, "label"]]);
exact<typeof omitted>()(omit(record, "list[0].label"));
exact<number | undefined>()(omitted.list?.[0]?.id);
exact<string | undefined>()(omitted.list?.[0]?.label);
// @ts-expect-error An omitted element field can be absent.
omitted.list?.[0]?.label.toUpperCase();
const ascii = { text: "abc" };
exact<string | NestedStringSelection | undefined>()(pick(ascii, "text[0]").text);
exact<string | undefined>()(pick(ascii, "text").text);
declare const textPath: \`text\${string}\`;
exact<string | NestedStringSelection | undefined>()(pick(ascii, textPath).text);
exact<StringSelection>()(pick("abc", 0));
exact<string | object | undefined>()(pick("abc", "0.length")[0]);
exact<object>()(pick(123, []));
exact<object>()(pick(undefined, []));

const pair = { a: 1, b: "two", 3: true };
declare const eitherKey: readonly ["a"] | readonly ["b"];
exact<{ a?: number; b?: string }>()(pick(pair, eitherKey));
exact<Partial<typeof pair>>()(omit(pair, eitherKey));
declare const alternatives: readonly ["a", 3] | readonly ["b", "3"];
exact<Partial<typeof pair>>()(pick(pair, alternatives));
exact<{ a?: number; b?: string }>()(omit(pair, alternatives));
declare const possibleKeys: readonly ["a" | "b", 3];
exact<{ a?: number; b?: string }>()(omit(pair, possibleKeys));
declare const dynamic: ("a" | "b")[];
exact<{ a?: number; b?: string }>()(pick(pair, dynamic));
exact<Partial<typeof pair>>()(omit(pair, dynamic));
declare const mutablePaths: ["a"];
exact<Partial<typeof pair>>()(omit(pair, mutablePaths));
declare const mutableSegment: ["text"];
exact<string | NestedStringSelection | undefined>()(pick(ascii, [mutableSegment]).text);

class PrototypeFields {
	inherited(): string { return "prototype"; }
}
exact<{ inherited?: () => string }>()(pick(new PrototypeFields(), "inherited"));
const hidden = Object.defineProperty({ keep: true, hidden: 1 }, "hidden", { enumerable: false });
exact<{ hidden?: number }>()(omit(hidden, "keep"));
declare const withOptional: { readonly fixed: number; optional?: string; other: boolean };
exact<{ readonly fixed?: number; optional?: string }>()(pick(withOptional, ["fixed", "optional"]));
declare const numericIndex: Record<number, string>;
declare const symbolIndex: Record<symbol, string>;
declare const dictionary: Record<string, string>;
declare const dictionaryKey: string;
exact<string | undefined>()(pick(numericIndex, [0])[0]);
exact<string | undefined>()(omit(symbolIndex, key)[key]);
exact<string | undefined>()(omit(dictionary, [])[dictionaryKey]);
declare const recordWithIndex: Record<\`id-\${number}\`, { label: string }>;
exact<string | undefined>()(omit(recordWithIndex, ["id-1"])["id-1"]?.label);
declare const nullableRecord: { nested: { n: number } } | null | undefined;
exact<number | undefined>()(omit(nullableRecord, ["nested.n"]).nested?.n);
exact<number | undefined>()(pick(nullableRecord, ["nested.n"]).nested?.n);
declare const nullableOptional: { a?: number } | undefined;
declare const unionSource: { a: number } | { b: string };
exact<{ a?: number }>()(pick(nullableOptional, "a"));
exact<{ a?: number }>()(pick(unionSource, "a"));
declare const shadows: { constructor?: number; toString?: boolean };
type ObjectConstructorFallback = typeof Object.prototype.constructor;
exact<number | ObjectConstructorFallback | undefined>()(pick(shadows, "constructor").constructor);
exact<boolean | (() => string) | undefined>()(omit(shadows, []).toString);
exact<ObjectConstructorFallback | undefined>()(omit(shadows, "constructor").constructor);

const tuple = [1, "second"] as const;
exact<{ readonly "0"?: 1 }>()(pick(tuple, [0]));
exact<{ readonly "0"?: 1 }>()(pick(tuple, [["0"]]));
declare const growing: [number, ...string[]];
exact<number | string | undefined>()(pick(growing, [0])[0]);
exact<number | string | undefined>()(pick(growing, ["1"])[1]);
exact<number | string | undefined>()(pick([...growing], [0])[0]);
const labeled = Object.assign([1], { map: () => "label" });
exact<{ map?: typeof labeled.map }>()(pick(labeled, "map"));
exact<string[]>()(omit([1], []).map(String));
exact<number | undefined>()(omit([1], [0])[0]);
const shared = { items: [1], meta: { secret: true } };
const retained = omit(shared, "meta.secret").items;
exact<string[] | undefined>()(retained?.map(String));
// @ts-expect-error Writing undefined would change the original number array.
retained?.push(undefined);
// @ts-expect-error A projected character can itself be an object.
pick("abc", "0[0]")[0]?.toUpperCase();
declare const nullableArray: number[] | undefined;
exact<number | undefined>()(omit(nullableArray, [])[0]);
// @ts-expect-error The result can be an empty plain object.
omit(nullableArray, []).map(String);
const opaque = omit({ date: new Date(), fn: (x: number) => x, nested: { n: 1 } }, "nested.n");
exact<Date | undefined>()(opaque.date);
exact<((x: number) => number) | undefined>()(opaque.fn);
`;
}

const work = mkdtempSync(join(tmpdir(), "atomic-stack-consumer-"));
try {
	const tarballs = join(work, "tarballs");
	mkdirSync(tarballs);
	const packOutput = JSON.parse(
		run(
			"npm",
			[
				"pack",
				"--ignore-scripts",
				"--json",
				"--loglevel=warn",
				"--pack-destination",
				tarballs,
			],
			root,
		),
	) as
		| { name: string; filename: string }[]
		| Record<string, { filename: string }>;
	// npm 11 prints an array of packs; npm 12 prints an object keyed by package name.
	const packed = Array.isArray(packOutput)
		? Object.fromEntries(packOutput.map((pack) => [pack.name, pack]))
		: packOutput;

	const pack = packed[pkg.name];
	if (!pack) throw new Error(`npm pack produced no tarball for ${pkg.name}`);
	const app = join(work, "app");
	installApp(app, { [pkg.name]: `file:${join(tarballs, pack.filename)}` });
	if (pkg.name === "atomic-fns") {
		const manifest = join(app, "node_modules", pkg.name, "package.json");
		const installed = JSON.parse(readFileSync(manifest, "utf8"));
		for (const subpath of removedSubpaths) {
			if (Object.hasOwn(installed.exports, subpath))
				throw new Error(`The packed package still exports ${subpath}`);
		}
	}
	const subpaths = Object.keys(pkg.exports);
	const names = subpaths.map(specifier);
	writeFileSync(
		join(app, "probe.js"),
		[
			`const names = ${JSON.stringify(names)}`,
			"const exports = {}",
			"for (const name of names) exports[name] = Object.keys(await import(name)).sort()",
			"console.log(JSON.stringify(exports))",
			"",
		].join("\n"),
	);
	const loaded = JSON.parse(run(process.execPath, ["probe.js"], app)) as Record<
		string,
		string[]
	>;
	console.log(`ok ${pkg.name} alone: ${names.length} entry points load`);

	const typesApp = join(work, "types");
	if (typescript) installApp(typesApp, { typescript });
	const bindings: string[] = [];
	const lines = subpaths.flatMap((subpath, entryIndex) => {
		const name = specifier(subpath);
		const exports = loaded[name];
		const imported = exports.map((exported) => {
			const binding = `entry${entryIndex}_${bindings.length}`;
			bindings.push(binding);
			return `${exported} as ${binding}`;
		});
		return [
			`import { ${imported.join(", ")} } from '${name}'`,
			...typeProbes(subpath, name, entryIndex),
		];
	});
	writeFileSync(
		join(app, "index.ts"),
		[
			...lines,
			...(pkg.name === "atomic-fns"
				? [...removedExportProbes, collectionInferenceProbes]
				: []),
			`export const entries = [${bindings.join(", ")}]`,
			"",
		].join("\n"),
	);
	const include = ["index.ts"];
	if (pkg.name === "atomic-fns") {
		for (const [file, subpath] of [
			["selection-root.ts", "."],
			["selection-object.ts", "./object"],
		]) {
			writeFileSync(join(app, file), objectPathProbes(subpath));
			include.push(file);
		}
	}
	for (const [file, options] of Object.entries(projects)) {
		writeJson(join(app, file), {
			compilerOptions: {
				target: "ES2022",
				strict: true,
				skipLibCheck: false,
				noEmit: true,
				...options,
			},
			include,
		});
	}

	const tsc = join(typescript ? typesApp : root, "node_modules", ".bin", "tsc");
	console.log(
		`TypeScript ${run(tsc, ["--version"], app).trim()}, ${names.length} entry points`,
	);
	for (const file of Object.keys(projects)) {
		execFileSync(tsc, ["-p", file], { cwd: app, stdio: "inherit" });
		console.log(`ok ${file}`);
	}
} finally {
	rmSync(work, { recursive: true, force: true });
}
