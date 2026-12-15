/**
 * Key lists shared by the deep walks.
 */

/** Whether `key` is an own enumerable property of `value`. */
export function isEnumerable(value: object, key: PropertyKey): boolean {
	return Object.prototype.propertyIsEnumerable.call(value, key);
}

/**
 * The own enumerable keys of `value`: its string keys as `Object.keys` lists them, followed by its
 * symbol keys.
 */
export function enumerableKeys(value: object): (string | symbol)[] {
	const symbols = Object.getOwnPropertySymbols(value);
	if (symbols.length === 0) return Object.keys(value);
	return [
		...Object.keys(value),
		...symbols.filter((key) => isEnumerable(value, key)),
	];
}

/** Captures own enumerable keys before value reads, with strings before symbols. */
export function snapshotEnumerableKeys(value: object): (string | symbol)[] {
	const keys = Reflect.ownKeys(value);
	const result: (string | symbol)[] = [];
	for (const key of keys) {
		if (typeof key === "string" && isEnumerable(value, key)) result.push(key);
	}
	for (const key of keys) {
		if (typeof key === "symbol" && isEnumerable(value, key)) result.push(key);
	}
	return result;
}

/**
 * Location keys that JavaScriptCore adds to every error as own enumerable properties, like `stack`,
 * so `isEqual` and `hash` exclude them from an error's content.
 */
export const ERROR_LOCATION_KEYS: ReadonlySet<PropertyKey> = new Set([
	"stack",
	"line",
	"column",
	"sourceURL",
]);
