import * as arrayExports from "../../dist/array/index.js";
import * as asyncExports from "../../dist/async/index.js";
import * as collectionsExports from "../../dist/collections/index.js";
import * as functionExports from "../../dist/function/index.js";
import * as hashExports from "../../dist/hash/index.js";
import * as idExports from "../../dist/id/index.js";
import * as numberExports from "../../dist/number/index.js";
import * as objectExports from "../../dist/object/index.js";
import * as randomExports from "../../dist/random/index.js";
import * as root from "../../dist/index.js";
import * as stringExports from "../../dist/string/index.js";
import { isPlainObject } from "../../dist/object/index.js";

const { cloneDeep, hash, isEqual, SortedMap, stableStringify } = root;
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
];
const removedObject = [
	"pickBy",
	"omitBy",
	"invert",
	"mapKeys",
	"mapValues",
	"defaults",
	"matches",
];
const removedFunction = ["curry", "compose", "flow", "once"];
const removedAsync = ["sleep", "timeout"];
const removedString = ["words", "capitalize", "truncate"];
const removedNumber = ["clamp", "inRange", "sum", "round", "ceil", "floor"];
const removedRandom = ["random", "randomInt"];

function equal(actual, expected) {
	if (!Object.is(actual, expected))
		throw new Error(`Expected ${expected}, received ${actual}`);
}

function thrownBy(run) {
	try {
		run();
	} catch (error) {
		return error;
	}
	throw new Error("Expected the walk to throw");
}

for (const [entry, exports, removed] of [
	[
		"atomic-fns",
		root,
		[
			"fromBase64",
			"fromHex",
			"toBase64",
			"toHex",
			"digest",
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
		],
	],
	["atomic-fns/array", arrayExports, removedArray],
	["atomic-fns/async", asyncExports, removedAsync],
	["atomic-fns/collections", collectionsExports, removedCollections],
	["atomic-fns/function", functionExports, removedFunction],
	["atomic-fns/object", objectExports, removedObject],
	["atomic-fns/random", randomExports, removedRandom],
	["atomic-fns/string", stringExports, removedString],
	["atomic-fns/number", numberExports, removedNumber],
	["atomic-fns/hash", hashExports, ["digest"]],
	["atomic-fns/id", idExports, removedIds],
]) {
	for (const name of removed) {
		if (Object.hasOwn(exports, name))
			throw new Error(`${entry} still exports ${name}`);
	}
}

const float16 = new Float16Array([1.5]);
const clonedFloat16 = cloneDeep(float16);
if (clonedFloat16 === float16)
	throw new Error("Float16Array clone aliases the input");
equal(clonedFloat16[0], 1.5);
equal(
	new SortedMap([[1, 2]])
		.values()
		.map((n) => n + 1)
		.toArray()[0],
	3,
);
equal(root.kebabCase, stringExports.kebabCase);
equal(stringExports.kebabCase("a\u0301HTTPServer"), "a\u0301-http-server");
const key = Symbol();
equal(hash(key), hash(key));
equal(hash(key) === hash(Symbol()), false);
equal(root.nanoid, idExports.nanoid);
equal(/^[A-Za-z0-9_-]{21}$/.test(idExports.nanoid()), true);
equal(root.mean, numberExports.mean);
equal(numberExports.mean([2, 4]), 3);
for (const name of ["sample", "sampleSize", "shuffle"]) {
	equal(typeof randomExports[name], "function");
	equal(root[name], randomExports[name]);
}
equal(root.isPlainObject, isPlainObject);
equal(isPlainObject(Object.create(null)), true);
equal(isPlainObject([]), false);

for (const array of [false, true]) {
	const key = array ? 0 : "a";
	const wrap = (value) => (array ? [value] : { a: value });
	const empty = () => (array ? [] : {});
	function nest(value, depth) {
		for (let i = 0; i < depth; i++) value = wrap(value);
		return value;
	}
	function descend(value, depth) {
		for (let i = 0; i < depth; i++) value = value[key];
		return value;
	}
	const hashTail = Object.defineProperty(wrap(0), key, {
		get() {
			throw new Error("hash read beyond eight levels");
		},
	});
	const boundedHash = hash(nest(hashTail, 8));
	for (const depth of [1000, 1001]) {
		const value = nest(1, depth);
		const same = nest(1, depth);
		const different = nest(2, depth);
		const compare = (run) =>
			run(value, same) === true && run(value, different) === false;
		const cloneLeaf = () => {
			const copy = cloneDeep(value);
			equal(copy === value, false);
			return descend(copy, depth);
		};
		const path = array ? "[0]".repeat(depth) : Array(depth).fill(key).join(".");
		const json = array
			? `${"[".repeat(depth)}1${"]".repeat(depth)}`
			: `${'{"a":'.repeat(depth)}1${"}".repeat(depth)}`;
		equal(hash(value), boundedHash);
		for (const [run, expected] of [
			[cloneLeaf, 1],
			[() => compare(isEqual), true],
			[() => compare((a, b) => root.isEqualWith(a, b, () => undefined)), true],
			[() => compare(root.isMatch), true],
			[() => descend(root.merge(empty(), value), depth), 1],
			[() => descend(root.defaultsDeep(empty(), value), depth), 1],
			[() => root.flattenObject(value)[path], 1],
			[() => stableStringify(value), json],
			[
				() => {
					const source = nest(array ? [1, 2] : { a: 1, keep: 2 }, depth - 1);
					const result = root.omit(source, [Array(depth).fill(key)]);
					const tail = descend(result, depth - 1);
					return !Object.hasOwn(tail, key) && tail[array ? 1 : "keep"] === 2;
				},
				true,
			],
		]) {
			if (depth === 1000) equal(run(), expected);
			else {
				const error = thrownBy(run);
				equal(error instanceof RangeError, true);
				equal(error.message, "nesting deeper than 1000 levels");
				equal("cause" in error, false);
			}
		}
	}
}

const callerError = new RangeError("Maximum call stack size exceeded");
const invalid = {
	toJSON() {
		throw callerError;
	},
};
equal(
	thrownBy(() => stableStringify([invalid])),
	callerError,
);

console.log("Runtime smoke passed");
