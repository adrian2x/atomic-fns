import { splitIdentifierWords } from "./words.ts";

function toParts(s: unknown): string[] {
	return splitIdentifierWords(s).map((w) => w.replace(/['\u2019]/g, ""));
}

function joinLower(s: unknown, separator: string): string {
	return toParts(s)
		.map((w) => w.toLowerCase())
		.join(separator);
}

/** Uppercases the part's first code point and lowercases the rest, so `ǆ` and `İ` stay one letter. */
function upperFirstLowerRest(part: string): string {
	const [first = ""] = part;
	return (
		first.toUpperCase() + part.toLowerCase().slice(first.toLowerCase().length)
	);
}

/**
 * Converts a string to camel case by splitting on separators, shifts in case and letter-digit
 * changes, keeping whole ordinals (`11th`) and plural acronyms (`IDs`) and dropping apostrophes.
 * The first word is lowercased and each subsequent word has its first code point uppercased.
 * @param s The string to convert.
 * @returns The camel-cased string.
 * @example
 * ```ts
 * camelCase("Foo Bar"); // "fooBar"
 * camelCase("--foo-bar--"); // "fooBar"
 * ```
 */
export function camelCase(s: unknown): string {
	return toParts(s)
		.map((w, i) => (i === 0 ? w.toLowerCase() : upperFirstLowerRest(w)))
		.join("");
}

/**
 * Converts a string to Pascal case: like {@link camelCase}, but with the first word capitalized
 * too. Each word's first code point is uppercased rather than titlecased, as lodash's `upperFirst`
 * does: `ǆemal` becomes `Ǆemal`.
 * @param s The string to convert.
 * @returns The Pascal-cased string.
 * @example
 * ```ts
 * pascalCase("foo bar"); // "FooBar"
 * ```
 */
export function pascalCase(s: unknown): string {
	return toParts(s).map(upperFirstLowerRest).join("");
}

/**
 * Converts a string to snake case: the lowercased words joined with `_`.
 * @param s The string to convert.
 * @returns The snake-cased string.
 * @example
 * ```ts
 * snakeCase("fooBar"); // "foo_bar"
 * ```
 */
export function snakeCase(s: unknown): string {
	return joinLower(s, "_");
}

/**
 * Converts a string to kebab case: the lowercased words joined with `-`.
 * @param s The string to convert.
 * @returns The kebab-cased string.
 * @example
 * ```ts
 * kebabCase("fooBar"); // "foo-bar"
 * ```
 */
export function kebabCase(s: unknown): string {
	return joinLower(s, "-");
}

/**
 * Converts a string to start case by joining the words with spaces, uppercasing each word's first
 * code point and keeping the rest unchanged, as lodash does. The first code point is uppercased
 * rather than titlecased: `ǆemal` becomes `Ǆemal`.
 * @param s The string to convert.
 * @returns The start-cased string.
 * @example
 * ```ts
 * startCase("--foo-bar--"); // "Foo Bar"
 * startCase("fooBar"); // "Foo Bar"
 * startCase("__FOO_BAR__"); // "FOO BAR"
 * ```
 */
export function startCase(s: unknown): string {
	return toParts(s)
		.map((part) => {
			const [first = ""] = part;
			return first.toUpperCase() + part.slice(first.length);
		})
		.join(" ");
}
