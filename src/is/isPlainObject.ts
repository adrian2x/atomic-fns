import { isObjectPrototype } from "../internal/objectPrototype.ts";

/**
 * True when `value` is a plain object: an object literal, `Object.create(null)`, or either from
 * another realm (an iframe or `vm`). Class instances, arrays, `Math`, `JSON`, `arguments`
 * and objects with an own or inherited `Symbol.toStringTag` are not plain.
 * @param value Any value.
 * @returns Whether `value` is a plain object.
 * @example
 * ```ts
 * isPlainObject({ a: 1 }); // true
 * isPlainObject(Object.create(null)); // true
 * isPlainObject(new Date()); // false
 * isPlainObject(new (class Point {})()); // false
 * ```
 */
export function isPlainObject(
	value: unknown,
): value is Record<PropertyKey, unknown> {
	if (value === null || typeof value !== "object") return false;
	if (Symbol.toStringTag in value) return false;
	if (Object.prototype.toString.call(value) !== "[object Object]") return false;
	const proto = Object.getPrototypeOf(value) as object | null;
	return proto === null || isObjectPrototype(proto);
}
