/** Orders numbers ascending, with `undefined` after every number. */
export function undefinedLast(
	a: number | undefined,
	b: number | undefined,
): number {
	if (a === undefined && b === undefined) return 0;
	if (a === undefined) return 1;
	if (b === undefined) return -1;
	return a - b;
}
