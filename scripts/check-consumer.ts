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

const collectionInferenceProbes = `
import { countBy, orderBy } from '${specifier("./collections")}';
import { sample } from '${specifier(".")}';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
declare function exact<Expected>(): <Actual>(value: Actual, ...check: Equal<Actual, Expected> extends true ? [] : [never]) => void;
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

const objectPathProbes = `
import * as rootPaths from '${specifier(".")}';
import * as objectPaths from '${specifier("./object")}';

type ExpectedPath = PropertyKey | readonly PropertyKey[];
type ExpectedPaths = PropertyKey | readonly ExpectedPath[];
declare const rootPath: rootPaths.Path;
declare const objectPath: objectPaths.Path;
declare const rootPathList: rootPaths.Paths;
declare const objectPathList: objectPaths.Paths;
exact<ExpectedPath>()(rootPath);
exact<ExpectedPath>()(objectPath);
exact<ExpectedPaths>()(rootPathList);
exact<ExpectedPaths>()(objectPathList);

const key = Symbol();
const record = { 1: "one", [key]: true, list: [{ id: 7 }] };
const nested = ["list", 0, "id"] as const;
const keys = [1, key] as const;
for (const api of [rootPaths, objectPaths]) {
	for (const path of [1, key, nested] as const) {
		api.get(record, path);
		api.set(record, path, 8);
		api.has(record, path);
		api.unset(record, path);
	}
	for (const paths of [1, key, [1, key, nested]] as const) {
		exact<Partial<typeof record>>()(api.pick(record, paths));
		exact<Partial<typeof record>>()(api.omit(record, paths));
	}
	exact<Pick<typeof record, 1 | typeof key>>()(api.pick(record, keys));
	exact<Omit<typeof record, 1 | typeof key>>()(api.omit(record, keys));
}
`;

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
				? [...removedExportProbes, collectionInferenceProbes, objectPathProbes]
				: []),
			`export const entries = [${bindings.join(", ")}]`,
			"",
		].join("\n"),
	);
	const include = ["index.ts"];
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
