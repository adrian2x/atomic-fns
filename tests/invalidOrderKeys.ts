/** Fresh keys the default sorted-collection comparator rejects, each with its error. */
export function invalidOrderKeys(): [
	unknown,
	typeof TypeError | typeof RangeError,
][] {
	return [
		[NaN, RangeError],
		[null, TypeError],
		[undefined, TypeError],
		[true, TypeError],
		[false, TypeError],
		[Symbol("s"), TypeError],
		[{}, TypeError],
		[[], TypeError],
		[new Date(0), TypeError],
		[/x/, TypeError],
		[new Map(), TypeError],
		[() => 1, TypeError],
	];
}
