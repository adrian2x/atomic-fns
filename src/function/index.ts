/**
 * Function wrappers: `debounce`, `throttle` and `memoize`.
 * @module function
 */
export {
	type DebounceOptions,
	type Debounced,
	debounce,
	type ThrottleOptions,
	throttle,
} from "./debounce.ts";
export {
	type MemoizeCache,
	type Memoized,
	memoize,
} from "./wrap.ts";
