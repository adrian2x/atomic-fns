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
export function snapshotEnumerableKeys(
	value: object,
	include?: (key: string | symbol) => boolean,
): (string | symbol)[] {
	let sawSymbol = false;
	let interleaved = false;
	const keys = Reflect.ownKeys(value).filter((key) => {
		if (include !== undefined && !include(key)) return false;
		if (!isEnumerable(value, key)) return false;
		if (typeof key === "symbol") sawSymbol = true;
		else if (sawSymbol) interleaved = true;
		return true;
	});
	if (!interleaved) return keys;
	return [
		...keys.filter((key) => typeof key === "string"),
		...keys.filter((key) => typeof key === "symbol"),
	];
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
