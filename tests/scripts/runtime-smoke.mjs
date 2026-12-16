import {
	cloneDeep,
	digest,
	fromBase64,
	fromHex,
	hash,
	isEqual,
	SortedMap,
	stableStringify,
	toBase64,
	toHex,
	truncate,
} from "../../dist/index.js";
import "./date-runtime.mjs";

function equal(actual, expected) {
	if (!Object.is(actual, expected))
		throw new Error(`Expected ${expected}, received ${actual}`);
}

const memory = new WebAssembly.Memory({
	initial: 1,
	maximum: 1,
	shared: true,
});
class SharedPage extends memory.buffer.constructor {}
const shared = new SharedPage(8);
Object.defineProperty(shared, Symbol.toStringTag, { value: "Storage" });
const view = new Uint8Array(shared);
view[0] = 42;
const copy = cloneDeep({ shared, view });
equal(copy.shared === shared, false);
equal(Object.getPrototypeOf(copy.shared), Object.getPrototypeOf(shared));
equal(copy.shared.byteLength, shared.byteLength);
equal(copy.view.buffer, copy.shared);
const clonedBytes = new Uint8Array(copy.shared);
equal(clonedBytes[0], 42);
copy.view[0] = 7;
equal(clonedBytes[0], 7);
equal(view[0], 42);
const bytesInMemory = new Uint8Array(memory.buffer);
bytesInMemory[0] = 9;
const bufferCopy = cloneDeep(memory.buffer);
equal(bufferCopy === memory.buffer, false);
equal(Object.getPrototypeOf(bufferCopy), Object.getPrototypeOf(memory.buffer));
equal(bufferCopy.byteLength, memory.buffer.byteLength);
equal(new Uint8Array(bufferCopy)[0], 9);

equal(toHex(fromBase64(toBase64("hi"))), "6869");
equal(toHex(fromHex("A0ff")), "a0ff");
const bytes = Uint8Array.of(0, 255);
equal(bytes.toHex(), "00ff");
equal(bytes.toBase64(), "AP8=");
equal(Uint8Array.fromHex("00ff").join(","), "0,255");
equal(Uint8Array.fromBase64("AP8=").join(","), "0,255");
const float16 = new Float16Array([1.5]);
const clonedFloat16 = cloneDeep(float16);
if (clonedFloat16 === float16)
	throw new Error("Float16Array clone aliases the input");
equal(clonedFloat16 instanceof Float16Array, true);
equal(clonedFloat16.length, 1);
equal(clonedFloat16.buffer === float16.buffer, false);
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
const keyHash = hash(key);
equal(keyHash, keyHash >>> 0);
equal(hash(key), hash(key));
equal(hash(key) === hash(Symbol()), false);
const aborted = new DOMException("Aborted", "AbortError");
const matchingAbort = new DOMException("Aborted", "AbortError");
equal(isEqual(aborted, matchingAbort), true);
equal(hash(aborted), hash(matchingAbort));
equal(isEqual(aborted, new DOMException("Cancelled", "AbortError")), false);
equal(cloneDeep(aborted), aborted);
equal(isEqual(new Error("x"), new Error("x")), true);
equal(hash(new Error("x")), hash(new Error("x")));
equal(isEqual(new Error("x"), new Error("y")), false);
equal(isEqual(new Error("x"), new TypeError("x")), false);
equal(
	stableStringify({ b: JSON.rawJSON("1e1000"), a: [new Date(0), undefined] }),
	'{"a":["1970-01-01T00:00:00.000Z",null],"b":1e1000}',
);
equal(
	await digest("SHA-256", "abc"),
	"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
);
equal(
	await digest("SHA-256", view),
	"ed049108bc18f2c64369e8d0ea42850bdd1a7d1dd340cfde716315579702a76c",
);
console.log("Runtime smoke passed");
