import * as encoding from "../../dist/encoding/index.js";
import * as root from "../../dist/index.js";
import * as predicates from "../../dist/is/index.js";

const {
	cloneDeep,
	digest,
	hash,
	isError,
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
for (const shape of [
	{ wrap: (value) => [value], open: "[", close: "]" },
	{ wrap: (value) => ({ a: value }), open: '{"a":', close: "}" },
]) {
	let value = 0;
	for (let i = 0; i < 800; i++) value = shape.wrap(value);
	equal(
		stableStringify(value),
		`${shape.open.repeat(800)}0${shape.close.repeat(800)}`,
	);
	for (let i = 800; i < 1001; i++) value = shape.wrap(value);
	let failure;
	try {
		stableStringify(value);
	} catch (error) {
		failure = error;
	}
	equal(failure instanceof RangeError, true);
	equal(failure.message, "nesting deeper than 1000 levels");
	equal(failure.cause, undefined);
}
console.log("Runtime smoke passed");
