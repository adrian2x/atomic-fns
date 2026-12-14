import { isPlainObject } from "./isPlainObject.ts";
import { isCanonicalArrayIndex } from "../internal/sparse.ts";
import { truncateForError } from "../internal/truncate.ts";
import { Ancestors, guardDepth, RevisitBudget } from "../internal/walk.ts";
import { assertPathLength, writeKey } from "./parsePath.ts";
import { reachesPrototype } from "./path.ts";

const FLATTEN_BUDGET = 250_000;
const MAX_KEY_CHARS = 2 ** 27;

/**
 * Options for {@link flattenObject}.
 * @example
 * ```ts
 * const options: FlattenOptions = { delimiter: "/" };
 * ```
 */
export interface FlattenOptions {
	/**
	 * Delimiter used to join nested object keys (defaults to `'.'`). Array indices are written as
	 * `[0]`.
	 */
	delimiter?: string;
}

interface Frame {
	readonly obj: object;
	readonly prefix: string;
	readonly keys: string[];
	index: number;
}

/**
 * Flattens `obj` into a single-level object whose keys are paths to its leaves. Nested plain-object
 * keys are joined with `delimiter` and array elements are written as `[index]`, so with the default
 * delimiter every key is a path {@link get} can read. Non-index own keys on an array (such as the
 * `index` of a RegExp match) are joined with `delimiter` like object keys. A leaf is any value that
 * is not a plain object or array (including `null`, a `Date`, and class instances); empty
 * containers produce no keys.
 * @param obj A plain object or array.
 * @param options Options; `delimiter` defaults to `'.'`.
 * @returns A new plain object.
 * @throws {TypeError} when `delimiter` is not a non-empty string or `obj` is not a plain object or
 * array; on a cycle; when a key is empty or contains the delimiter, `[`, or `]` (since its path
 * would read as another); when a default-delimited segment is inaccessible to {@link get};
 * or when two paths flatten to the same key (a multi-character delimiter
 * can join different keys identically), which is the same unrepresentable-key case.
 * @throws {RangeError} when nesting exceeds 1000 levels, when repeated shared objects exceed 250000
 * units of work, when a default-delimited path exceeds 2^20 characters, or when total output key
 * length exceeds 2^27 characters.
 * @example
 * ```ts
 * flattenObject({ a: { b: 1, c: [2, { d: 3 }] } }); // { "a.b": 1, "a.c[0]": 2, "a.c[1].d": 3 }
 * flattenObject({ a: { b: 1 } }, { delimiter: "/" }); // { "a/b": 1 }
 * ```
 */
export function flattenObject(
	obj: object,
	options: FlattenOptions = {},
): Record<string, unknown> {
	const delimiter = options.delimiter ?? ".";
	if (typeof delimiter !== "string" || delimiter === "") {
		throw new TypeError("delimiter must be a non-empty string");
	}
	if (!Array.isArray(obj) && !isPlainObject(obj)) {
		throw new TypeError("flattenObject takes a plain object or array");
	}
	return guardDepth(() => {
		const out: Record<string, unknown> = {};
		const ancestors = new Ancestors();
		const budget = new RevisitBudget(
			FLATTEN_BUDGET,
			`input repeats shared objects beyond ${String(FLATTEN_BUDGET)} containers`,
		);
		const stack: Frame[] = [];
		let chars = 0;
		const emit = (key: string, value: unknown): void => {
			if (delimiter === ".") assertPathLength(key);
			chars += key.length;
			if (chars > MAX_KEY_CHARS)
				throw new RangeError(
					`output keys exceed ${String(MAX_KEY_CHARS)} characters`,
				);
			if (Object.hasOwn(out, key))
				throw new TypeError(`two paths flatten to ${truncateForError(key)}`);
			writeKey(out, key, value);
		};
		const open = (container: object, prefix: string): void => {
			if (ancestors.has(container))
				throw new TypeError(`cycle at ${truncateForError(prefix)}`);
			const keys = Object.keys(container);
			budget.note(container, keys.length);
			ancestors.enter(container);
			stack.push({ obj: container, prefix, keys, index: 0 });
		};
		try {
			open(obj, "");
			while (stack.length > 0) {
				const frame = stack[stack.length - 1];
				if (frame.index >= frame.keys.length) {
					stack.pop();
					ancestors.leave(frame.obj);
					continue;
				}
				const key = frame.keys[frame.index++];
				const isIndex = Array.isArray(frame.obj) && isCanonicalArrayIndex(key);
				if (
					!isIndex &&
					(key === "" ||
						key.includes(delimiter) ||
						key.includes("[") ||
						key.includes("]") ||
						(delimiter === "." && reachesPrototype(frame.obj, key)))
				) {
					throw new TypeError(
						`flattenObject cannot represent the key ${truncateForError(key)}`,
					);
				}
				let path: string;
				if (isIndex) path = `${frame.prefix}[${key}]`;
				else if (frame.prefix) path = frame.prefix + delimiter + key;
				else path = key;
				const child = (frame.obj as Record<string, unknown>)[key];
				if (Array.isArray(child) || isPlainObject(child)) open(child, path);
				else emit(path, child);
			}
			return out;
		} finally {
			// A throw leaves frames open; preserve them so a walk enclosing this one keeps its depth count.
			for (let i = stack.length - 1; i >= 0; i--) ancestors.leave(stack[i].obj);
		}
	});
}
