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
import { entries, filter, includes, keys, map, partition, reduce, values } from "atomic-fns/collections";
import { compose, curry, flow } from "atomic-fns/function";
import { get, type Path } from "atomic-fns";
import { has, invert, mapKeys, mapValues, omit, omitBy, type Paths, type PickedBy, pick, pickBy, type PlainKey, set, unset } from "atomic-fns/object";

// @ts-expect-error fromBase64 was removed from the root.
import { fromBase64 as rootFromBase64 } from "atomic-fns";
// @ts-expect-error fromHex was removed from the root.
import { fromHex as rootFromHex } from "atomic-fns";
// @ts-expect-error isNil was removed from the root.
import { isNil as rootIsNil } from "atomic-fns";
// @ts-expect-error FromBase64Options was removed from the root.
import type { FromBase64Options as RootFromBase64Options } from "atomic-fns";
// @ts-expect-error fromBase64 was removed from the encoding entry point.
import { fromBase64 } from "atomic-fns/encoding";
// @ts-expect-error fromHex was removed from the encoding entry point.
import { fromHex } from "atomic-fns/encoding";
// @ts-expect-error FromBase64Options was removed from the encoding entry point.
import type { FromBase64Options } from "atomic-fns/encoding";
// @ts-expect-error isNil was removed from the is entry point.
import { isNil } from "atomic-fns/is";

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

type CurryEqual<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type CurryCheck<T extends true> = T;
const addTwo = (a: number, b: number) => a + b;
const implicitAdd: import("atomic-fns/function").Curried<[number, number], number> = curry(addTwo);
const implicitStage = implicitAdd(1);
const implicitGroup = implicitAdd(1, 2);
type CurryImplicitStage = CurryCheck<CurryEqual<typeof implicitStage, unknown>>;
type CurryImplicitGroup = CurryCheck<CurryEqual<typeof implicitGroup, unknown>>;
// @ts-expect-error An implicit arity requires narrowing before chaining.
curry(addTwo)(1)(2);
// @ts-expect-error Implicit arity still checks required slots.
implicitAdd(1, undefined);
const curriedAdd = curry(addTwo, 2);
const curriedStages = curry(addTwo, 2)(1)(2);
const curriedGroup = curriedAdd(1, 2);
const reusableAdd = curriedAdd(1);
const firstReuse = reusableAdd(2);
const secondReuse = reusableAdd(3);
type CurryStages = CurryCheck<CurryEqual<typeof curriedStages, number>>;
type CurryGroup = CurryCheck<CurryEqual<typeof curriedGroup, number>>;
type CurryFirstReuse = CurryCheck<CurryEqual<typeof firstReuse, number>>;
type CurrySecondReuse = CurryCheck<CurryEqual<typeof secondReuse, number>>;
// @ts-expect-error Undefined cannot occupy a required slot.
curriedAdd(undefined)(2);
// @ts-expect-error Undefined cannot occupy a required slot in a group.
curriedAdd(1, undefined);

function curryDefaults(a = 2, b: number) { return a + b; }
const inferredDefault = curry(curryDefaults);
const uncertainDefault = inferredDefault(1);
type CurryUncertainDefault = CurryCheck<CurryEqual<typeof uncertainDefault, unknown>>;
// @ts-expect-error fn.length can make the first call terminal.
inferredDefault(1)(2);
const knownDefault = curry(curryDefaults, 2);
const defaultResult = knownDefault(undefined)(3);
type CurryDefaultResult = CurryCheck<CurryEqual<typeof defaultResult, number>>;
// @ts-expect-error Explicit arity still checks required arguments.
knownDefault(undefined)(undefined);
// @ts-expect-error A number result is terminal.
knownDefault(undefined, 3)(4);

const earlyCurry = curry((a: number, b: number) => a + b, 1);
const earlyResult = earlyCurry(1);
const earlyGroup = earlyCurry(1, 2);
type CurryEarly = CurryCheck<CurryEqual<typeof earlyResult, unknown>>;
type CurryEarlyGroup = CurryCheck<CurryEqual<typeof earlyGroup, number>>;
// @ts-expect-error The arity has already been reached.
earlyCurry(1)(2);
const lateCurry = curry((a: number, b: number, extra?: string) => a + b + (extra?.length ?? 0), 3);
const lateResult = lateCurry(1, 2)("extra");
type CurryLate = CurryCheck<CurryEqual<typeof lateResult, number>>;
// @ts-expect-error The argument must fit the declared optional slot.
lateCurry(1, 2)(false);
// @ts-expect-error A greater arity does not add parameter slots.
curry(addTwo, 3)(1, 2)(3);
// @ts-expect-error Implicit arity does not accept surplus arguments.
curry(addTwo)(1, 2, 3);
const variadicResult = curry((...args: number[]) => args, 2)(1)(2);
type CurryVariadic = CurryCheck<CurryEqual<typeof variadicResult, number[]>>;
// @ts-expect-error The variadic parameter type still applies.
curry((...args: number[]) => args, 2)(1)("2");

const tupleRest = curry((...[a, b]: [number, number]) => a + b)(1);
const hiddenDefault: (a: number, b: number) => number = (a = 2, b) => a + b;
const implicitHidden = curry(hiddenDefault)(1);
type CurryTupleRest = CurryCheck<CurryEqual<typeof tupleRest, unknown>>;
type CurryHiddenDefault = CurryCheck<CurryEqual<typeof implicitHidden, unknown>>;
// @ts-expect-error The tuple can hide a runtime length of 0.
tupleRest(2);
// @ts-expect-error The required slots can hide a default.
implicitHidden(2);

declare function pair(...args: [number, number] | [string, string]): string;
const curriedPair = curry(pair, 2);
const numericPair = curriedPair(1);
const numericPairResult = numericPair(2);
const stringPairResult = curriedPair("a")("b");
type CurryNumericPair = CurryCheck<CurryEqual<typeof numericPairResult, string>>;
type CurryStringPair = CurryCheck<CurryEqual<typeof stringPairResult, string>>;
// @ts-expect-error A number selects the numeric tuple branch.
numericPair("x");

declare function readBranch(...args: [number] | [number, string]): string;
const curriedBranch = curry(readBranch, 2);
const branchResult = curriedBranch(1)("x");
type CurryBranch = CurryCheck<CurryEqual<typeof branchResult, string>>;
// @ts-expect-error The longer tuple branch requires a string.
curriedBranch(1, false);
// @ts-expect-error The short branch does not accept a surplus argument.
curriedBranch(1)(false);
declare const narrowRead: (value: number) => string;
// @ts-expect-error A narrower declaration cannot accept an extra argument.
curry(narrowRead, 2)(1, false);

declare function readReceiver(this: { text: string }, a: number, b: number): string;
const curriedReceiver = curry(readReceiver, 2);
const finishReceiver = curriedReceiver(1);
const host = { text: "x", curriedReceiver, finishReceiver };
const groupedReceiver = host.curriedReceiver(1, 2);
const stagedReceiver = host.finishReceiver(2);
type CurryGroupedReceiver = CurryCheck<CurryEqual<typeof groupedReceiver, string>>;
type CurryStagedReceiver = CurryCheck<CurryEqual<typeof stagedReceiver, string>>;
// @ts-expect-error The final group requires a receiver.
finishReceiver(2);
// @ts-expect-error A single terminal group also requires a receiver.
curriedReceiver(1, 2);
declare const maybeTerminal: [number] | [number, number];
// @ts-expect-error One length can reach the arity, so a receiver is required.
curriedReceiver(...maybeTerminal);
// @ts-expect-error An implicit stage can already be terminal.
curry(readReceiver)(1);

declare function maybeReceiver(this: { text: string } | undefined, a: number): string;
const maybeRead = curry(maybeReceiver, 1);
const noReceiver: string = maybeRead(1);
const maybeHost = { text: "x", maybeRead };
const validReceiver: string = maybeHost.maybeRead(1);
// @ts-expect-error An optional receiver still requires text when supplied.
({ maybeRead }).maybeRead(1);

const optionalAdd = curry((a: number, b: number, c?: number, d?: number) =>
	a + b + (c ?? 0) + (d ?? 0), 4);
// @ts-expect-error The longer prefix leaves only two declared slots.
optionalAdd(...maybeTerminal)(3, 4, 5);

declare function suffix(...args: [...number[], string]): string;
const curriedSuffix = curry(suffix, 2);
const suffixResult = curriedSuffix(1)("x");
type CurrySuffix = CurryCheck<CurryEqual<typeof suffixResult, string>>;
// @ts-expect-error The second group still checks the rest element and suffix types.
curriedSuffix(1)(true);

declare const requiredSuffix: [...number[], number, number];
declare const spreadValues: number[];
const collect = curry((...args: number[]) => args, 2);
const guaranteedSpread = collect(...requiredSuffix);
const uncertainSpread = collect(...spreadValues);
type CurryGuaranteedSpread = CurryCheck<CurryEqual<typeof guaranteedSpread, number[]>>;
type CurryUncertainSpread = CurryCheck<CurryEqual<typeof uncertainSpread, unknown>>;

const chunk = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] as const;
const prefix = [...chunk, ...chunk, ...chunk] as const;
declare function wide(...args: [...typeof prefix, number]): number;
const wideResult = curry(wide, 32)(...prefix);
type CurryWide = CurryCheck<CurryEqual<typeof wideResult, unknown>>;

declare const runtimeArity: number;
declare const maybeArity: 1 | undefined;
declare const eitherArity: 1 | 2;
const runtimeCurry = curry(curryDefaults, runtimeArity)(1);
const maybeCurry = curry(curryDefaults, maybeArity)(1);
const eitherCurry = curry(curryDefaults, eitherArity)(1);
const hugeCurry = curry(curryDefaults, 9007199254740991)(1);
type CurryRuntime = CurryCheck<CurryEqual<typeof runtimeCurry, unknown>>;
type CurryMaybe = CurryCheck<CurryEqual<typeof maybeCurry, unknown>>;
type CurryEither = CurryCheck<CurryEqual<typeof eitherCurry, unknown>>;
type CurryHuge = CurryCheck<CurryEqual<typeof hugeCurry, unknown>>;
// @ts-expect-error The first call may have finished the runtime arity.
curry(curryDefaults, runtimeArity)(1)(2);
declare const looseCurry: import("atomic-fns/function").LooseFunction;
const looseResult = looseCurry(1);
type CurryLoose = CurryCheck<CurryEqual<typeof looseResult, unknown>>;
// @ts-expect-error A loose result must be narrowed before calling it.
looseCurry(1)(2);

const pickSource: Parameters<typeof pickBy>[0] = { x: 1 };
const omitSource: Parameters<typeof omitBy>[0] = [1];
const pickPredicate: Parameters<typeof pickBy>[1] = (_value: never, _key: never, obj: object) => obj;
const omitPredicate: Parameters<typeof omitBy>[1] = pickPredicate;
pickBy(pickSource, pickPredicate);
omitBy(omitSource, omitPredicate);
const onlyName = (_value: string | number, key: "name" | "age") => key === "name";
pickBy({ name: "Ada", age: 30 }, onlyName);
omitBy({ name: "Ada", age: 30 }, onlyName);

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
declare function exact<Expected>(): <Actual>(value: Actual, ...check: Equal<Actual, Expected> extends true ? [] : [never]) => void;

const numeric = { 0: 1 };
const numericKey = (_value: number, key: "0") => key;
exact<"0" | undefined>()(mapValues(numeric, (_value, key) => key)[0]);
exact<number | undefined>()(mapKeys(numeric, numericKey)["0"]);
pickBy(numeric, numericKey);
omitBy(numeric, numericKey);
// @ts-expect-error Callback keys are strings.
mapKeys(numeric, (_value, key: 0) => key);

const mixed = { 2: 3, a: 4, [Symbol("ignored")]: false };
exact<"2" | "a" | undefined>()(mapValues(mixed, (_value, key) => key)[2]);
exact<number | undefined>()(mapKeys(mixed, (_value, key) => key)["2"]);
pickBy(mixed, (value, key, source) => {
	exact<"2" | "a">()(key);
	exact<number>()(value);
	exact<typeof mixed>()(source);
	return key === "2";
});
omitBy(mixed, (_value: number, key: "2" | "a") => key === "a");
const namedOnly = (_value: number, key: "a") => key;
// @ts-expect-error The callback also receives "2".
mapKeys(mixed, namedOnly);
// @ts-expect-error The callback also receives "2".
mapValues(mixed, namedOnly);
// @ts-expect-error The callback also receives "2".
pickBy(mixed, namedOnly);
// @ts-expect-error The callback also receives "2".
omitBy(mixed, namedOnly);

const array = [1, 2] as const;
const explicitArray = (value: 1 | 2, key: string, obj: typeof array) =>
	key === "0" && value === obj[0];
const picked = pickBy(array, explicitArray);
const omitted = omitBy(array, explicitArray);
exact<1 | undefined>()(picked[0]);
exact<2 | undefined>()(omitted[1]);
pickBy<typeof array>(array, explicitArray);
omitBy<typeof array>(array, explicitArray);
// @ts-expect-error A plain result has no array methods.
picked.map;
declare const noEntries: PickedBy<number[]>;
exact<number | undefined>()(noEntries[0]);
// @ts-expect-error An arbitrary array index is optional.
const requiredIndex: number = noEntries[1000];

type NumericName = \`\${number}\` | "NaN" | "Infinity" | "-Infinity";
const mutableArray = [1];
pickBy(mutableArray, (_value, key) => {
	exact<NumericName>()(key);
	return key === "0";
});
const labeled = Object.assign([1], { label: "x" });
const onlyNumber = (value: number) => value.toFixed();
// @ts-expect-error The predicate also receives the string label.
pickBy(labeled, onlyNumber);
// @ts-expect-error The predicate also receives the string label.
omitBy(labeled, onlyNumber);
// @ts-expect-error The callback also receives the string label.
mapKeys(labeled, onlyNumber);
// @ts-expect-error The callback also receives the string label.
mapValues(labeled, onlyNumber);
const ranked = Object.assign([1], { rank: 2 });
pickBy(ranked, onlyNumber);
omitBy(ranked, onlyNumber);
exact<string | undefined>()(omitBy(labeled, () => false).label);
exact<number | undefined>()(pickBy(labeled, () => true)[0]);
const labeledMapped = mapValues(labeled, (value, key, obj) => {
	exact<NumericName | "label">()(key);
	exact<number | string>()(value);
	exact<typeof labeled>()(obj);
	return String(value);
});
exact<string | undefined>()(labeledMapped.label);
// @ts-expect-error The result only has array positions and the label.
labeledMapped.length;

const growing: [number, string] = [1, "first"];
growing.push("next");
growing[Infinity] = 2;
const visitedKeys = mapValues(growing, (value, key) => {
	exact<number | string>()(value);
	exact<NumericName>()(key);
	return key;
});
exact<NumericName | undefined>()(visitedKeys[2]);
exact<NumericName | undefined>()(visitedKeys.Infinity);
const growingPicked = pickBy(growing, () => true);
exact<number | string | undefined>()(growingPicked[0]);
exact<number | string | undefined>()(growingPicked[1]);
exact<number | string | undefined>()(growingPicked[2]);
// @ts-expect-error Undeclared named array properties are outside the result type.
growingPicked.extra;
// @ts-expect-error Numeric keys also include nonfinite names.
mapValues(mutableArray, (_value, key: \`\${number}\`) => key);

const shadowed = Object.assign([1], { map: () => "label" });
const shadowKey = (value: number | typeof shadowed.map, key: NumericName | "map") => key;
mapKeys(shadowed, shadowKey);
mapValues(shadowed, (value, key) => {
	exact<number | typeof shadowed.map>()(value);
	exact<NumericName | "map">()(key);
	return key;
});
exact<typeof shadowed.map | undefined>()(pickBy(shadowed, shadowKey).map);
exact<typeof shadowed.map | undefined>()(omitBy(shadowed, shadowKey).map);
exact<typeof shadowed.map | undefined>()(pick(shadowed, ["map"]).map);
// @ts-expect-error The callback also receives the own map property.
mapValues(shadowed, onlyNumber);

const negative = Object.assign([1], { [-1]: "label" });
// @ts-expect-error The callback also receives the negative-index label.
mapValues(negative, onlyNumber);
growing.shift();
// @ts-expect-error A mutable tuple can move a string into the first position.
pick(growing, [0])[0]?.toFixed();
// @ts-expect-error Projecting a string index creates an object.
pick({ s: "abc" }, "s[0]").s?.toUpperCase();

class PrototypeFields {
	inherited(): string { return "prototype"; }
}
const inherited = pick(new PrototypeFields(), ["inherited"]);
exact<(() => string) | undefined>()(inherited.inherited);
// @ts-expect-error Inherited properties are missing from the pick result.
inherited.inherited();
const hidden = Object.defineProperty({ keep: true, hidden: 1 }, "hidden", { enumerable: false });
exact<number | undefined>()(omit(hidden, ["keep"]).hidden);
exact<string | undefined>()(mapValues(hidden, () => "mapped").hidden);
// @ts-expect-error The hidden property is missing from the map result.
const requiredHidden: string = mapValues(hidden, () => "mapped").hidden;
// @ts-expect-error Only the observed inverse keys exist.
const requiredInverse: string = invert(null).missing;
declare const inverseKey: symbol;
exact<string | undefined>()(invert(hidden)[inverseKey]);

declare const indexed: Record<number, string>;
const remapped = mapValues(indexed, (value, key) => {
	exact<NumericName>()(key);
	return value.length;
});
declare const index: number;
exact<number | undefined>()(remapped[index]);
exact<string | undefined>()(pickBy(indexed, () => true)[index]);
declare const dictionary: Record<string, boolean> | undefined;
exact<boolean | undefined>()(mapKeys(dictionary, (_value, key) => key).missing);
exact<number | undefined>()(mapValues(dictionary, () => 1).missing);
exact<boolean | undefined>()(omitBy(dictionary, () => false).missing);

declare const variant: { kind: "left"; a: number } | { kind: "right"; b: string };
const selected = pickBy(variant, (value, key) => {
	exact<"kind" | "a" | "b">()(key);
	exact<string | number>()(value);
	return true;
});
if (selected.kind === "right") exact<string | undefined>()(selected.b);
const pickedVariant = pick(variant, ["kind", "a", "b"]);
if (pickedVariant.kind === "left") exact<number | undefined>()(pickedVariant.a);

const symbolKey = Symbol("key");
const fraction = 1.5 as const;
const pathSource = { [symbolKey]: "value", [fraction]: true, keep: 3 } as const;
const numberPath: Path = fraction;
const symbolPath: Path = symbolKey;
const numberPaths: Paths = fraction;
const symbolPaths: Paths = symbolKey;
get(pathSource, numberPath);
get(pathSource, symbolPath);
has(pathSource, fraction);
has(pathSource, symbolKey);
set({}, fraction, true);
set({}, symbolKey, "value");
unset(pathSource, fraction);
unset(pathSource, symbolKey);
pick(pathSource, numberPaths);
pick(pathSource, symbolPaths);
omit(pathSource, numberPaths);
omit(pathSource, symbolPaths);
const mixedPaths = [fraction, [symbolKey]] as const satisfies Paths;
pick(pathSource, mixedPaths);
omit(pathSource, mixedPaths);
const pickedPaths = pick(pathSource, [fraction, symbolKey] as const);
exact<true | undefined>()(pickedPaths[fraction]);
exact<"value" | undefined>()(pickedPaths[symbolKey]);
// @ts-expect-error A literal tuple keeps only its selected keys.
pickedPaths.keep;
const omittedPaths = omit(pathSource, [fraction, symbolKey] as const);
exact<3 | undefined>()(omittedPaths.keep);
// @ts-expect-error A literal tuple removes its selected symbol key.
omittedPaths[symbolKey];
// @ts-expect-error A literal tuple removes its selected numeric key.
omittedPaths[fraction];
const plain: PlainKey<typeof pathSource> = fraction;
const paths: 1[] = [];
const digits = { 1: "keep", "2": true, other: 3 };
exact<string | undefined>()(omit(digits, paths)[1]);
exact<string | undefined>()(pick(digits, ["1"])[1]);
exact<boolean | undefined>()(pick(digits, [2])["2"]);
// @ts-expect-error The number and its canonical string spelling identify the same key.
omit(digits, ["1"])[1];
// @ts-expect-error A numeric path also removes the equivalent string property.
omit(digits, [2])["2"];
declare const possible: ["other", 1] | ["other", "2"];
const leftovers = omit(digits, possible);
exact<string | undefined>()(leftovers[1]);
exact<boolean | undefined>()(leftovers["2"]);
// @ts-expect-error Every possible tuple removes this key.
leftovers.other;

declare const nullableArray: number[] | undefined;
exact<number | undefined>()(omit(nullableArray, [])[0]);
// @ts-expect-error The result can be an empty plain object.
omit(nullableArray, []).map(String);
const deepSource = { a: { b: 1, c: 2 }, list: [{ id: 1, extra: true }] };
const deepPick = pick(deepSource, "a.b");
const deepOmit = omit(deepSource, "a.b");
// @ts-expect-error A selected nested object can lack c.
deepPick.a?.c.toFixed();
// @ts-expect-error A copied nested object can lack b.
deepOmit.a?.b.toFixed();
const pickedList = pick(deepSource, "list[0].id");
const omittedList = omit(deepSource, "list[0].id");
exact<number | undefined>()(pickedList.list?.[0]?.id);
exact<number | undefined>()(omittedList.list?.[0]?.id);
// @ts-expect-error The array element can lack extra after pick.
pickedList.list?.[0]?.extra.valueOf();
// @ts-expect-error The array element can lack id after omit.
omittedList.list?.[0]?.id.toFixed();
// @ts-expect-error A boolean is not a path.
get(pathSource, true);
// @ts-expect-error A boxed number is not a literal key.
pick(pathSource, Object(1) as Number);
// @ts-expect-error A null path entry is invalid.
omit(pathSource, [null]);

const nativeMap = new Map([["pending", 3]]);
declare const structuralMap: ReadonlyMap<string, number>;
declare const structuralSet: ReadonlySet<"ready">;
type MapValue = number | [string, number];
exact<MapValue[]>()(values(nativeMap));
exact<[string | number, MapValue][]>()(entries(structuralMap));
exact<("ready" | number)[]>()(keys(structuralSet));
exact<"ready"[]>()(values(structuralSet));
includes(structuralMap, ["pending", 3]);
exact<number[]>()(filter(structuralMap, (value) => typeof value === "number"));
exact<[number[], [string, number][]]>()(partition(nativeMap, (value) => typeof value === "number"));
exact<MapValue>()(reduce(nativeMap, (acc, value) => typeof value === "number" ? value : acc));

declare const collection: typeof nativeMap | typeof structuralMap | typeof structuralSet | Iterable<boolean>;
map(collection, (value, key, source) => {
	exact<MapValue | "ready" | boolean>()(value);
	exact<string | number>()(key);
	exact<typeof collection>()(source);
});
exact<[number, boolean][]>()(entries(new Set([true]).values()));
exact<[number, number][]>()(entries([1, 2]));
exact<[number, string][]>()(entries("ab"));
exact<[string, number | boolean][]>()(entries({ pending: 3, open: true }));

// @ts-expect-error Map values can be entry tuples.
const mapNumbers: number[] = values(nativeMap);
// @ts-expect-error A Map callback must also accept entry tuples.
map(structuralMap, onlyNumber);
// @ts-expect-error Set keys can be iterator positions.
const setMembers: string[] = keys(structuralSet);
exact<number[]>()(map(Array.from(structuralMap.values()), (value) => value * 2));
exact<[number, [string, number]][]>()(entries(nativeMap.entries()));
exact<[number, "ready"][]>()(entries(structuralSet.values()));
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
				noUncheckedIndexedAccess: false,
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
