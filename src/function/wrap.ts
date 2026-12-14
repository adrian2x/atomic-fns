import { assertFunction } from "./shared.ts";

/**
 * The store a memoized function reads from and writes to: a `Map` or anything with its interface.
 * @example
 * ```ts
 * const cache: MemoizeCache<string, number> = new Map();
 * cache.set("invoice", 1042);
 * cache.get("invoice"); // 1042
 * ```
 */
export interface MemoizeCache<K, V> {
	/** Returns the stored value for `key`. */
	get(key: K): V | undefined;
	/** Stores `value` under `key`. */
	set(key: K, value: V): unknown;
	/** Whether `key` is stored. */
	has(key: K): boolean;
	/** Removes `key`. */
	delete(key: K): boolean;
	/** Removes every key. */
	clear(): void;
	/** How many keys are stored. */
	readonly size: number;
}

/**
 * A memoized function and its replaceable `cache`.
 * @example
 * ```ts
 * const square: Memoized<(n: number) => number> = memoize((n: number) => n * n);
 * square(4); // 16
 * square.cache.clear();
 * ```
 */
export type Memoized<F extends (...args: never[]) => unknown> = ((
	// A union of callbacks needs a receiver that works with every member.
	this: [F] extends [(this: infer R, ...args: never[]) => unknown] ? R : never,
	...args: Parameters<F>
) => ReturnType<F>) & {
	/** The store that lookups read; assign another `Map`-like store to replace it. */
	cache: MemoizeCache<unknown, ReturnType<F>>;
};

/**
 * Creates a function that caches the result of `fn` per key. The key is the first argument, or the
 * value `resolver` returns for the arguments. Both `fn` and `resolver` run with the caller's
 * `this`. Lookups use `has`, so `undefined` results are cached too. The cache never evicts entries:
 * clear it with `memoized.cache.clear()` or assign a bounded store to `memoized.cache`.
 * @param fn The function to memoize.
 * @param resolver Computes the cache key from the arguments.
 * @returns The memoized function.
 * @example
 * ```ts
 * const square = memoize((n: number) => n * n);
 * square(4); // 16, computed
 * square(4); // 16, from square.cache
 * ```
 */
export function memoize<F extends (...args: never[]) => unknown>(
	fn: F,
	resolver?: (
		this: ThisParameterType<Memoized<F>>,
		...args: Parameters<F>
	) => unknown,
): Memoized<F> {
	assertFunction(fn, "fn");
	if (resolver != null) assertFunction(resolver, "resolver");
	const cache: MemoizeCache<unknown, ReturnType<F>> = new Map();
	const memoized: Memoized<F> = Object.assign(
		function (
			this: ThisParameterType<Memoized<F>>,
			...args: Parameters<F>
		): ReturnType<F> {
			const key = resolver ? Reflect.apply(resolver, this, args) : args[0];
			const store = memoized.cache;
			// `has` confirmed the key is stored, so `get` returns a stored `ReturnType<F>`.
			if (store.has(key)) return store.get(key) as ReturnType<F>;
			const value: ReturnType<F> = Reflect.apply(fn, this, args);
			store.set(key, value);
			return value;
		},
		{ cache },
	);
	return memoized;
}
