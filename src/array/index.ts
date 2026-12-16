/**
 * Array building blocks (`chunk`, `zip`, `range`, `remove`, `dropWhile`, `takeWhile`) and set
 * operations (`uniqBy`, `uniqWith` and the `difference`, `intersection`, `union` and `xor`
 * families). The set operations preserve the order of first appearance and compare with
 * SameValueZero unless a key or equality function is given.
 * @module array
 */
export { iteratorChunks } from "./iterator-chunks.ts";
export { iteratorZip } from "./iterator-zip.ts";
export { chunk, dropWhile, range, remove, takeWhile, zip } from "./list.ts";
export {
	difference,
	differenceBy,
	differenceWith,
	intersection,
	intersectionBy,
	union,
	unionBy,
	uniqBy,
	uniqWith,
	xor,
	xorBy,
} from "./sets.ts";
