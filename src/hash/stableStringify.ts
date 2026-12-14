import { unbox } from "../internal/intrinsics.ts";
import { assertNotHugeSparse } from "../internal/sparse.ts";
import { Ancestors, guardDepth, RevisitBudget } from "../internal/walk.ts";

const isRawJSON = "isRawJSON" in JSON ? JSON.isRawJSON : undefined;
const pushFrame = Array.prototype.push;
const { floor, min } = Math;

interface Frame {
	readonly holder: Record<string, unknown>;
	keys: string[] | undefined;
	length: number;
	next: number;
	first: boolean;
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
	path: Ancestors,
	revisits: RevisitBudget,
	out: string[],
	frames: Frame[],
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
	if (path.has(value))
		throw new TypeError("stableStringify cannot serialize a cyclic structure");
	const frame: Frame = {
		holder: value as Record<string, unknown>,
		keys: undefined,
		length: 0,
		next: 0,
		first: true,
	};
	path.enter(value);
	pushFrame.call(frames, frame);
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
	revisits.note(value, frame.length);
	return true;
}

function write(value: unknown, out: string[]): boolean {
	const path = new Ancestors();
	const revisits = new RevisitBudget(
		250_000,
		"stableStringify shared expansion budget exceeded",
	);
	const frames: Frame[] = [];
	try {
		if (
			!writeIfSerializable(
				jsonValue({ "": value }, ""),
				path,
				revisits,
				out,
				frames,
			)
		)
			return false;
		while (frames.length > 0) {
			const frame = frames[frames.length - 1];
			const { holder, keys } = frame;
			if (frame.next < frame.length) {
				const index = frame.next++;
				if (keys === undefined) {
					if (index > 0) out.push(",");
					const item = jsonValue(holder, String(index));
					if (!writeIfSerializable(item, path, revisits, out, frames))
						out.push("null");
				} else {
					const key = keys[index];
					const mark = out.length;
					out.push(`${frame.first ? "" : ","}${JSON.stringify(key)}:`);
					if (
						writeIfSerializable(
							jsonValue(holder, key),
							path,
							revisits,
							out,
							frames,
						)
					)
						frame.first = false;
					else out.length = mark;
				}
			} else {
				out.push(keys === undefined ? "]" : "}");
				frames.length--;
				path.leave(holder);
			}
		}
		return true;
	} finally {
		for (let i = frames.length - 1; i >= 0; i--) {
			path.leave(frames[i].holder);
		}
	}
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
