/** Longest joined locale list that `Intl` is asked to canonicalize. */
const MAX_LOCALE_LENGTH = 255;

const localeToString = Intl.Locale.prototype.toString;

function assertLocaleLength(length: number): void {
	if (length > MAX_LOCALE_LENGTH) {
		throw new RangeError("locale is longer than 255 characters");
	}
}

/**
 * Collects bounded locale tags for Intl to canonicalize, accepting Intl.Locale across realms.
 * The length bound includes the separators for sparse lists.
 */
export function boundedLocales(locales: Intl.LocalesArgument): string[] {
	if (locales === undefined) return [];
	const entries: readonly unknown[] = Array.isArray(locales)
		? locales
		: [locales];
	const count = Math.max(0, Math.trunc(+entries.length) || 0);
	let length = count - 1;
	assertLocaleLength(length);
	const tags: string[] = [];
	for (let i = 0; i < count; i++) {
		if (!(i in entries)) continue;
		const entry = entries[i];
		const tag = typeof entry === "string" ? entry : localeToString.call(entry);
		length += tag.length;
		assertLocaleLength(length);
		tags.push(tag);
	}
	return tags;
}
