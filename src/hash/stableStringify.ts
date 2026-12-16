import { unbox } from "../internal/intrinsics.ts";
import { assertNotHugeSparse } from "../internal/sparse.ts";
import { Ancestors, guardDepth } from "../internal/walk.ts";

const isRawJSON = (JSON as JSON & { isRawJSON(value: unknown): boolean })
	.isRawJSON;

/**
 * The value JSON writes after `toJSON` and unboxing. JSON unboxes numbers,
 * strings, booleans and bigints, but writes a boxed symbol as an object.
 */
function jsonValue(input: unknown, key: string | number): unknown {
	let value = input;
	if (
		(typeof value === "object" && value !== null) ||
		typeof value === "function" ||
		typeof value === "bigint"
	) {
		const toJSON = (value as { toJSON?: unknown }).toJSON;
		if (typeof toJSON === "function") {
			const name = typeof key === "string" ? key : String(key);
			value = Reflect.apply(toJSON, value, [name]);
		}
	}
	if (typeof value !== "object" || value === null || Array.isArray(value))
		return value;
	const primitive = unbox(value, "json");
	// JSON coerces number and string wrappers, but reads boolean and bigint slots directly.
	if (typeof primitive === "number") return +(value as Number);
	if (typeof primitive === "string") return String(value);
	return primitive;
}

function stringify(
	input: unknown,
	key: string | number,
	path: Ancestors,
): string | undefined {
	const value = jsonValue(input, key);
	switch (typeof value) {
		case "string":
			return JSON.stringify(value);
		case "number":
			return Number.isFinite(value) ? String(value) : "null";
		case "boolean":
			return value ? "true" : "false";
		case "bigint":
			throw new TypeError("stableStringify cannot serialize a bigint");
		case "object":
			if (value === null) return "null";
			break;
		default:
			return undefined;
	}
	if (isRawJSON(value)) return JSON.stringify(value);
	// Siblings may share objects.
	if (path.has(value))
		throw new TypeError("stableStringify cannot serialize a cyclic structure");
	path.enter(value);
	try {
		if (Array.isArray(value)) {
			assertNotHugeSparse(value);
			const length = value.length;
			let text = "[";
			for (let i = 0; i < length; i++) {
				if (i > 0) text += ",";
				text += stringify(value[i], i, path) ?? "null";
			}
			return `${text}]`;
		}
		const record = value as Record<string, unknown>;
		let text = "{";
		for (const name of Object.keys(record).sort()) {
			const quoted = JSON.stringify(name);
			const item = stringify(record[name], name, path);
			if (item === undefined) continue;
			if (text.length > 1) text += ",";
			text += `${quoted}:${item}`;
		}
		return `${text}}`;
	} finally {
		path.leave(value);
	}
}

/**
 * `JSON.stringify` with every object's keys sorted, so equal data always produces the same text
 * (for cache keys, signatures and snapshots). Otherwise, it follows `JSON.stringify`. A value's own
 * or inherited `toJSON` is called with its key, following JSON's contract, so Dates serialize to
 * their ISO string and types such as `Decimal` produce their JSON form. Raw JSON is included
 * verbatim. `stableStringify` unboxes number, string and boolean wrappers. It throws `TypeError`
 * for primitive or boxed bigints unless a `toJSON` hook converts them. Object properties with
 * `undefined`, function or symbol values are omitted. In arrays these values become `null`.
 * Nonfinite numbers become `null`. Cycles throw `TypeError`. Nesting past 1000 levels and huge
 * sparse arrays throw `RangeError`. As in JSON, a `Map`, a `Set` or a class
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
	return guardDepth(() => stringify(value, "", new Ancestors()));
}
