import "../runtime-smoke.mjs";
import { cloneDeep } from "../../../dist/index.js";

const source = new SharedArrayBuffer(1);
const sourceBytes = new Uint8Array(source);
sourceBytes[0] = 42;

const copy = cloneDeep(source);
if (
	!(copy instanceof SharedArrayBuffer) ||
	copy.byteLength !== source.byteLength
)
	throw new Error("SharedArrayBuffer clone has the wrong kind or size");
const copyBytes = new Uint8Array(copy);
if (copyBytes[0] !== 42)
	throw new Error("SharedArrayBuffer clone has the wrong contents");
copyBytes[0] = 1;
if (sourceBytes[0] !== 42)
	throw new Error("SharedArrayBuffer clone aliases the input storage");
