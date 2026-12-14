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

const defineProperty = Object.defineProperty;

/** Captures own enumerable keys before value reads, with strings before symbols. */
export function snapshotEnumerableKeys(
	value: object,
	include?: (key: string | symbol) => boolean,
): (string | symbol)[] {
	let sawSymbol = false;
	let interleaved = false;
	const keys = Reflect.ownKeys(value);
	let kept = 0;
	for (let i = 0; i < keys.length; i++) {
		const key = keys[i];
		if (include !== undefined && !include(key)) continue;
		if (!isEnumerable(value, key)) continue;
		if (typeof key === "symbol") sawSymbol = true;
		else if (sawSymbol) interleaved = true;
		keys[kept++] = key;
	}
	if (kept !== keys.length) keys.length = kept;
	if (interleaved) {
		const symbols: symbol[] = [];
		let offset = 0;
		for (let i = 0; i < keys.length; i++) {
			const key = keys[i];
			if (typeof key === "string") keys[offset++] = key;
			else defineProperty(symbols, symbols.length, { value: key });
		}
		for (let i = 0; i < symbols.length; i++) keys[offset++] = symbols[i];
	}
	return keys;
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
