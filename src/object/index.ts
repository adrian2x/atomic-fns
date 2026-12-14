/**
 * Object utilities for paths, structure, and shape: `get`, `set`, `has`, `unset`, deep equality,
 * and helpers that copy, merge, and match objects.
 * @module object
 */
export { cloneDeep } from "./cloneDeep.ts";
export { type EqualityCustomizer, isEqual, isEqualWith } from "./isEqual.ts";
export { isMatch } from "./matches.ts";
export { defaultsDeep, merge } from "./merge.ts";
export type { Path } from "./parsePath.ts";
export { get, has, set, unset } from "./path.ts";
export { omit, pick, type Paths } from "./pick.ts";
export { type FlattenOptions, flattenObject } from "./reshape.ts";
export { isPlainObject } from "./isPlainObject.ts";
