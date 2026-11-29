/** Number of UTF-16 units of bad input repeated in an error message. */
const MAX_ECHO = 40;

/** `value`, quoted and truncated to {@link MAX_ECHO} units. */
export function quoteForError(value: string): string {
	return `${JSON.stringify(value.slice(0, MAX_ECHO))}${value.length > MAX_ECHO ? "..." : ""}`;
}
