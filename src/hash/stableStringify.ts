import { unbox } from "../internal/intrinsics.ts";
import { assertNotHugeSparse } from "../internal/sparse.ts";
import {
	enterDepth,
	exitDepth,
	guardDepth,
	revisitCost,
} from "../internal/walk.ts";

const isRawJSON = "isRawJSON" in JSON ? JSON.isRawJSON : undefined;
const IndexMap = WeakMap;
const pushFrame: (frames: Frame[], frame: Frame) => void =
	Function.prototype.call.bind(Array.prototype.push);
const popFrame: (frames: Frame[]) => void = Function.prototype.call.bind(
	Array.prototype.pop,
);
const getLastIndex: (
	indices: WeakMap<object, number>,
	value: object,
) => number | undefined = Function.prototype.call.bind(WeakMap.prototype.get);
const setLastIndex: (
	indices: WeakMap<object, number>,
	value: object,
	index: number,
) => void = Function.prototype.call.bind(WeakMap.prototype.set);
const { floor, min } = Math;

interface Frame {
	readonly holder: Record<string, unknown>;
	keys: string[] | undefined;
	length: number;
	next: number;
	first: boolean;
}

interface Walk {
	readonly frames: Frame[];
	readonly lastIndex: WeakMap<object, number>;
	remaining: number;
}

/**
 * The value JSON writes for `holder[key]`, after `toJSON` and unboxing. JSON unboxes numbers,
 * strings, booleans and bigints, but writes a boxed symbol as an object.
 */
function jsonValue(holder: Record<PropertyKey, unknown>, key: string): unknown {
	let value = holder[key];
	if (
		(typeof value === "object" && value !== null) ||
		typeof value === "function" ||
		typeof value === "bigint"
	) {
		const toJSON = (value as { toJSON?: unknown }).toJSON;
		if (typeof toJSON === "function")
			value = Reflect.apply(toJSON, value, [key]);
	}
	if (typeof value !== "object" || value === null || Array.isArray(value))
		return value;
	const primitive = unbox(value, "json");
	// JSON coerces number and string wrappers, but reads boolean and bigint slots directly.
	if (typeof primitive === "number") return +(value as Number);
	if (typeof primitive === "string") return String(value);
	return primitive;
}

function writeIfSerializable(
	value: unknown,
	walk: Walk,
	out: string[],
): boolean {
	switch (typeof value) {
		case "string":
			out.push(JSON.stringify(value));
			return true;
		case "number":
			out.push(Number.isFinite(value) ? String(value) : "null");
			return true;
		case "boolean":
			out.push(value ? "true" : "false");
			return true;
		case "bigint":
			throw new TypeError("stableStringify cannot serialize a bigint");
		case "object":
			if (value === null) {
				out.push("null");
				return true;
			}
			break;
		default:
			return false;
	}
	if (typeof isRawJSON === "function" && isRawJSON(value)) {
		out.push(JSON.stringify(value));
		return true;
	}
	const { frames, lastIndex } = walk;
	const index = frames.length;
	// A saved index counts as active only while this object still occupies that frame.
	const last = getLastIndex(lastIndex, value);
	if (last !== undefined && last < index && frames[last].holder === value)
		throw new TypeError("stableStringify cannot serialize a cyclic structure");
	enterDepth();
	if (last !== index) setLastIndex(lastIndex, value, index);
	const frame: Frame = {
		holder: value as Record<string, unknown>,
		keys: undefined,
		length: 0,
		next: 0,
		first: true,
	};
	pushFrame(frames, frame);
	if (Array.isArray(value)) {
		const length = +value.length;
		frame.length = length > 0 ? min(floor(length), Number.MAX_SAFE_INTEGER) : 0;
		assertNotHugeSparse(value, frame.length);
		out.push("[");
	} else {
		out.push("{");
		frame.keys = Object.keys(value).sort();
		frame.length = frame.keys.length;
	}
	if (last !== undefined) {
		walk.remaining -= revisitCost(frame.length);
		if (walk.remaining < 0)
			throw new RangeError("stableStringify shared expansion budget exceeded");
	}
	return true;
}

function write(value: unknown, out: string[]): boolean {
	const frames: Frame[] = [];
	const walk: Walk = { frames, lastIndex: new IndexMap(), remaining: 250_000 };
	if (!writeIfSerializable(jsonValue({ "": value }, ""), walk, out))
		return false;
	while (frames.length > 0) {
		const frame = frames[frames.length - 1];
		const { holder, keys } = frame;
		if (frame.next < frame.length) {
			const index = frame.next++;
			if (keys === undefined) {
				if (index > 0) out.push(",");
				const item = jsonValue(holder, String(index));
				if (!writeIfSerializable(item, walk, out)) out.push("null");
			} else {
				const key = keys[index];
				const mark = out.length;
				out.push(`${frame.first ? "" : ","}${JSON.stringify(key)}:`);
				if (writeIfSerializable(jsonValue(holder, key), walk, out))
					frame.first = false;
				else out.length = mark;
			}
		} else {
			out.push(keys === undefined ? "]" : "}");
			popFrame(frames);
			exitDepth();
		}
	}
	return true;
}

/**
 * `JSON.stringify` with every object's keys sorted, so equal data always produces the same text
 * (for cache keys, signatures and snapshots). Otherwise, it follows `JSON.stringify`. A value's own
 * or inherited `toJSON` is called with its key, following JSON's contract, so Dates serialize to
 * their ISO string and types such as `Decimal` produce their JSON form. Raw JSON is included
 * verbatim. Number, string, boolean and bigint wrappers serialize as primitive values.
 * `undefined`, functions and symbols are dropped from objects and become `null` in arrays;
 * and non-finite numbers become `null`. Cycles and bigints throw `TypeError`; nesting past 1000
 * levels and huge sparse arrays throw `RangeError`. As in JSON, a `Map`, a `Set` or a class
 * instance without `toJSON` writes only its own enumerable keys (often `'{}'`), so equal text does
 * not imply equal data for those kinds.
 * Array proxies have their length read once per visit and coerced using JSON's length rules.
 * Each call allows 250,000 units of repeated expansion of the containers left after `toJSON` and
 * unboxing. The first expansion of a container is free. Each repeat costs one unit per started
 * group of 16 own enumerable string keys or array slots (including holes), with a minimum of one.
 * Exceeding the budget throws `RangeError` before reading the repeated container's children.
 * @param value Any value.
 * @returns The JSON text, or `undefined` for a value JSON cannot serialize (`undefined`, a function
 * or a symbol).
 * @example
 * ```ts
 * stableStringify({ b: 1, a: [true, { d: 2, c: 3 }] }); // '{"a":[true,{"c":3,"d":2}],"b":1}'
 * ```
 */
export function stableStringify(value: unknown): string | undefined {
	const out: string[] = [];
	const wrote = guardDepth(() => write(value, out));
	return wrote ? out.join("") : undefined;
}
