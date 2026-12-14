/**
 * Array building block `chunk` and set operations (`uniqWith`, `differenceBy`, `differenceWith`,
 * `intersectionBy`, `xorBy`). The set operations preserve the order of first appearance and
 * compare with SameValueZero keys unless an equality function is given.
 * @module array
 */
export { chunk } from "./list.ts";
export {
	differenceBy,
	differenceWith,
	intersectionBy,
	uniqWith,
	xorBy,
} from "./sets.ts";
