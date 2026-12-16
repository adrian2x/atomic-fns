import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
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

// Exercise inference and extracted signatures against the declarations in the tarball.
const compatibilityCalls = `
import { iteratorZip as rootIteratorZip } from "atomic-fns";
import { iteratorChunks, iteratorZip } from "atomic-fns/array";
import { iteratorIncludes } from "atomic-fns/collections";
import { compose, flow } from "atomic-fns/function";
import { mapKeys, mapValues, omitBy, pickBy } from "atomic-fns/object";

type Stage = (value: unknown) => unknown;
type Stages = (Stage | readonly Stage[])[];
const flowArgs: Parameters<typeof flow> = [];
const composeArgs: Parameters<typeof compose> = [(value) => value, [(value) => value]];
const stages: Stages = [...flowArgs, ...composeArgs];
flow(...stages)(1);
compose(...stages)(1);
const add = (value: number) => value + 1;
const homogeneous = [add, add] as const;
const oldFlow: number = flow<number>(homogeneous, add)(1);
const oldCompose: number = compose(homogeneous, add)(1);
const constantFlow: number = flow([() => 1])(2);
const constantCompose: number = compose([() => 1])(2);
const contextualFlow: number = flow([add, (value) => value * 2])(1);
const contextualCompose: number = compose([(value) => value * 2, add])(1);
const toText = (value: number, suffix: string) => value + suffix;
const length = (value: string) => value.length;
// Explicit instantiation must still expose the legacy positional tuples.
const specializeFlow1: Parameters<typeof flow<[number, string], string>> = [toText];
const specializeFlow2: Parameters<typeof flow<[number, string], string, number>> = [toText, length];
const specializeFlow3: Parameters<typeof flow<[number, string], string, number, number>> = [toText, length, add];
const specializeFlow4: Parameters<typeof flow<[number, string], string, number, number, number>> = [...specializeFlow3, add];
const specializeFlow5: Parameters<typeof flow<[number, string], string, number, number, number, number>> = [...specializeFlow4, add];
const specializeFlow6: Parameters<typeof flow<[number, string], string, number, number, number, number, number>> = [...specializeFlow5, add];
const specializeCompose1: Parameters<typeof compose<[number, string], string>> = [toText];
const specializeCompose2: Parameters<typeof compose<[number, string], string, number>> = [length, toText];
const specializeCompose3: Parameters<typeof compose<[number, string], string, number, number>> = [add, ...specializeCompose2];
const specializeCompose4: Parameters<typeof compose<[number, string], string, number, number, number>> = [add, ...specializeCompose3];
const specializeCompose5: Parameters<typeof compose<[number, string], string, number, number, number, number>> = [add, ...specializeCompose4];
const specializeCompose6: Parameters<typeof compose<[number, string], string, number, number, number, number, number>> = [add, ...specializeCompose5];

const forward: (value: number, suffix: string) => boolean =
	flow([toText, length, (value) => value > 2]);
const backward: (value: number, suffix: string) => boolean =
	compose([(value) => value > 2, length, toText]);

const pickSource: Parameters<typeof pickBy>[0] = { x: 1 };
const omitSource: Parameters<typeof omitBy>[0] = [1];
const pickPredicate: Parameters<typeof pickBy>[1] = (_value: never, _key: never, obj: object) => obj;
const omitPredicate: Parameters<typeof omitBy>[1] = pickPredicate;
pickBy(pickSource, pickPredicate);
omitBy(omitSource, omitPredicate);
const onlyName = (_value: string | number, key: "name" | "age") => key === "name";
pickBy({ name: "Ada", age: 30 }, onlyName);
omitBy({ name: "Ada", age: 30 }, onlyName);
const numericKey = (_value: number, key: never) => key;
const numericValue: number = mapValues({ 0: 1 }, (_value, key) => key)[0];
mapKeys({ 0: 1 }, numericKey);
pickBy({ 0: 1 }, numericKey);
omitBy({ 0: 1 }, numericKey);
const array = [1, 2] as const;
const explicitArray = (value: 1 | 2, key: string, obj: typeof array) =>
	key === "0" && value === obj[0];
const picked: Record<string, 1 | 2> = pickBy(array, explicitArray);
const omitted: Record<string, 1 | 2> = omitBy(array, explicitArray);
pickBy<typeof array>(array, explicitArray);
omitBy<typeof array>(array, explicitArray);
const mutableArray = [1];
pickBy(mutableArray, (_value, key) => {
	const legacyKey: keyof number[] & string = key;
	return legacyKey === "length";
});
omitBy(mutableArray, (_value, key) => {
	const legacyKey: keyof number[] & string = key;
	return legacyKey === "length";
});
const labeled = Object.assign([1], { label: "x" });
const onlyNumber = (value: number) => value.toFixed();
// @ts-expect-error The predicate also receives the string label.
pickBy(labeled, onlyNumber);
// @ts-expect-error The predicate also receives the string label.
omitBy(labeled, onlyNumber);
// @ts-expect-error An explicit array type also retains the label.
pickBy<typeof labeled>(labeled, onlyNumber);
// @ts-expect-error An explicit array type also retains the label.
omitBy<typeof labeled>(labeled, onlyNumber);
const ranked = Object.assign([1], { rank: 2 });
pickBy(ranked, onlyNumber);
omitBy(ranked, onlyNumber);

type Same<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const found: Same<ReturnType<typeof iteratorIncludes>, boolean> = true;
iteratorIncludes([1, NaN].values(), NaN, 1);
// @ts-expect-error Arrays are iterables, not iterators.
iteratorIncludes([1], 1);
const batches = iteratorChunks([1, 2, 3].values(), 2);
const batched: Same<typeof batches, IteratorObject<number[], undefined, unknown>> = true;
// @ts-expect-error The width is a number.
iteratorChunks([1].values(), "2");
const mixed = iteratorZip([[1], new Set(["a"]), [true].values()]);
const mixedRows: Same<
	ReturnType<typeof mixed.toArray>,
	[number, string, boolean][]
> = true;
const rootMixed: Same<
	typeof rootIteratorZip,
	typeof iteratorZip
> = true;
const strict = iteratorZip([[1], ["a"]], { mode: "strict" });
const strictRows: Same<ReturnType<typeof strict.toArray>, [number, string][]> = true;
const longest = iteratorZip([[1], ["a"]], { mode: "longest", padding: [null, false] });
const longestRows: Same<
	ReturnType<typeof longest.toArray>,
	[number | null | undefined, string | false | undefined][]
> = true;
const anyMode: { mode?: "shortest" | "longest" | "strict" } = { mode: "longest" };
const anyModeZip = iteratorZip([[1], ["a"]], anyMode);
const anyModeRows: Same<
	ReturnType<typeof anyModeZip.toArray>,
	[number | undefined, string | undefined][]
> = true;
const columns: number[][] = [[1], [2]];
const unknownWidth = iteratorZip(columns, { mode: "shortest" });
const unknownWidthRows: Same<ReturnType<typeof unknownWidth.toArray>, number[][]> = true;
const fromSet = iteratorZip(new Set([[1]]));
const fromSetRows: Same<ReturnType<typeof fromSet.toArray>, number[][]> = true;
const plain = iteratorZip([{ next: () => ({ done: false, value: 1 }) }]);
const plainRows: Same<ReturnType<typeof plain.toArray>, [number][]> = true;
// @ts-expect-error Misspelled mode.
iteratorZip([[1]], { mode: "long" });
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
		[...lines, `export const entries = [${bindings.join(", ")}]`, ""].join(
			"\n",
		),
	);
	const include = ["index.ts"];
	if (pkg.name === "atomic-fns") {
		writeFileSync(join(app, "compatibility.ts"), compatibilityCalls);
		include.push("compatibility.ts");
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
