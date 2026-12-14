import * as encoding from "../../dist/encoding/index.js";
import * as root from "../../dist/index.js";
import * as predicates from "../../dist/is/index.js";

const {
	cloneDeep,
	defaultsDeep,
	digest,
	flattenObject,
	hash,
	isEqual,
	isEqualWith,
	isError,
	isMatch,
	matches,
	merge,
	omit,
	SortedMap,
	stableStringify,
	toBase64,
	toHex,
	truncate,
	uuidv7,
} = root;

function equal(actual, expected) {
	if (!Object.is(actual, expected))
		throw new Error(`Expected ${expected}, received ${actual}`);
}

for (const [entry, exports, removed] of [
	["atomic-fns", root, ["fromBase64", "fromHex", "isNil"]],
	["atomic-fns/encoding", encoding, ["fromBase64", "fromHex"]],
	["atomic-fns/is", predicates, ["isNil"]],
]) {
	for (const name of removed) {
		if (Object.hasOwn(exports, name)) {
			throw new Error(`${entry} still exports ${name}`);
		}
	}
}

equal(toHex(Uint8Array.fromBase64(toBase64("hi"))), "6869");
equal(toHex(Uint8Array.fromHex("A0ff")), "a0ff");
equal(toBase64("😀", { alphabet: "base64url", omitPadding: true }), "8J-YgA");
const view = new DataView(Uint8Array.of(0, 251, 255, 0).buffer, 1, 2);
equal(toHex(view), "fbff");
equal(toBase64(view), "+/8=");
const bytes = Uint8Array.of(0, 255);
equal(bytes.toHex(), "00ff");
equal(bytes.toBase64(), "AP8=");
equal(Uint8Array.fromHex("00ff").join(","), "0,255");
equal(Uint8Array.fromBase64("AP8=").join(","), "0,255");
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
equal(truncate("a\u0301bc", { length: 2, omission: "…" }), "a\u0301…");
const key = Symbol();
equal(hash(key), hash(key));
equal(hash(key) === hash(Symbol()), false);
equal(isError(new TypeError()), true);
equal(uuidv7() < uuidv7(), true);
equal(
	await digest("SHA-256", "abc"),
	"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
);

function nest(wrap, depth, value) {
	for (let i = 0; i < depth; i++) value = wrap(value);
	return value;
}

function atDepth(value, key, depth) {
	for (let i = 0; i < depth; i++) value = value[key];
	return value;
}

function exceedsDepth(run) {
	try {
		run();
	} catch (error) {
		equal(error instanceof RangeError, true);
		equal(error.message, "nesting deeper than 1000 levels");
		equal("cause" in error, false);
		return;
	}
	throw new Error("Expected depth error");
}

for (const shape of [
	{
		name: "array",
		wrap: (value) => [value],
		empty: () => [],
		key: 0,
		omitTail: [1, 2],
		keep: 1,
		path: (depth) => "[0]".repeat(depth),
		open: "[",
		close: "]",
	},
	{
		name: "object",
		wrap: (value) => ({ a: value }),
		empty: () => ({}),
		key: "a",
		omitTail: { a: 1, keep: 2 },
		keep: "keep",
		path: (depth) => Array(depth).fill("a").join("."),
		open: '{"a":',
		close: "}",
	},
]) {
	const { key, wrap } = shape;
	const hashTail = Object.defineProperty(wrap(0), key, {
		get() {
			throw new Error("hash read beyond eight levels");
		},
	});
	const boundedHash = hash(nest(wrap, 8, hashTail));
	equal(boundedHash >>> 0, boundedHash);
	for (const depth of [800, 1000, 1001]) {
		const value = nest(wrap, depth, 1);
		const same = nest(wrap, depth, 1);
		const different = nest(wrap, depth, 2);
		const leaf = (result) => atDepth(result, key, depth);
		const compare = (run) => run(value, same) && !run(value, different);
		const walks = [
			["cloneDeep", () => leaf(cloneDeep(value)), 1],
			["isEqual", () => compare(isEqual), true],
			[
				"isEqualWith",
				() => compare((a, b) => isEqualWith(a, b, () => undefined)),
				true,
			],
			["merge", () => leaf(merge(shape.empty(), value)), 1],
			["defaultsDeep", () => leaf(defaultsDeep(shape.empty(), value)), 1],
			[
				"omit",
				() => {
					const source = nest(wrap, depth - 1, shape.omitTail);
					const copy = omit(source, [Array(depth).fill(key)]);
					const tail = atDepth(copy, key, depth - 1);
					return !Object.hasOwn(tail, key) && tail[shape.keep] === 2;
				},
				true,
			],
			["isMatch", () => compare(isMatch), true],
			[
				"matches",
				() => {
					const predicate = matches(value);
					return predicate(same) && !predicate(different);
				},
				true,
			],
			["flattenObject", () => flattenObject(value)[shape.path(depth)], 1],
			[
				"stableStringify",
				() => stableStringify(value),
				`${shape.open.repeat(depth)}1${shape.close.repeat(depth)}`,
			],
		];
		for (const [name, run, expected] of walks) {
			try {
				if (depth === 1001) exceedsDepth(run);
				else equal(run(), expected);
			} catch (cause) {
				throw new Error(`${name} failed for ${shape.name} at depth ${depth}`, {
					cause,
				});
			}
		}
		equal(hash(value), boundedHash);
	}
}
console.log("Runtime smoke passed");
