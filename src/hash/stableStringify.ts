import { unbox } from "../internal/intrinsics.ts";
import { untaggedObjectTag } from "../internal/kind.ts";
import { assertNotHugeSparse } from "../internal/sparse.ts";
import { Ancestors, guardDepth } from "../internal/walk.ts";

const isRawJSON = "isRawJSON" in JSON ? JSON.isRawJSON : undefined;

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
	// Untagged Number, String and Boolean wrappers report their own tag, so records skip the slot
	// probes, each of which throws for a non-wrapper. As in 2.0, an untagged BigInt wrapper with a
	// replaced prototype reads as a record.
	if (untaggedObjectTag(value) === "[object Object]") return value;
	const primitive = unbox(value, "json");
	// JSON coerces number and string wrappers, but reads boolean and bigint slots directly.
	if (typeof primitive === "number") return +(value as Number);
	if (typeof primitive === "string") return String(value);
	return primitive;
}

function writeIfSerializable(
	value: unknown,
	path: Ancestors,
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
	if (path.has(value))
		throw new TypeError("stableStringify cannot serialize a cyclic structure");
	path.enter(value);
	try {
		if (Array.isArray(value)) {
			assertNotHugeSparse(value);
			const length = value.length;
			out.push("[");
			for (let i = 0; i < length; i++) {
				if (i > 0) out.push(",");
				const item = jsonValue(
					value as unknown as Record<PropertyKey, unknown>,
					String(i),
				);
				if (!writeIfSerializable(item, path, out)) out.push("null");
			}
			out.push("]");
			return true;
		}
		const record = value as Record<PropertyKey, unknown>;
		out.push("{");
		let first = true;
		for (const key of Object.keys(record).sort()) {
			const mark = out.length;
			out.push(first ? "" : ",", JSON.stringify(key), ":");
			if (writeIfSerializable(jsonValue(record, key), path, out)) first = false;
			else out.length = mark;
		}
		out.push("}");
		return true;
	} finally {
		path.leave(value);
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
	const wrote = guardDepth(() =>
		writeIfSerializable(jsonValue({ "": value }, ""), new Ancestors(), out),
	);
	return wrote ? out.join("") : undefined;
}
