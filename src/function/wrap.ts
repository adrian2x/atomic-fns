import { assertFunction } from "./shared.ts";

type AnyFunction = (...args: never[]) => unknown;

type CurryTypeLimit = 32;

/** @internal */
type AritySlots<
	N extends number,
	Slots extends unknown[] = [],
> = number extends N
	? unknown[]
	: [N] extends [Slots["length"]]
		? Slots
		: Slots["length"] extends N | CurryTypeLimit
			? unknown[]
			: AritySlots<N, [...Slots, unknown]>;

type CurryPrefixes<
	A extends unknown[],
	Head extends unknown[] = [],
	Prefixes extends unknown[] = never,
> = A extends unknown
	? "0" extends keyof A
		? A extends [unknown?, ...infer Rest]
			? CurryPrefixes<Rest, [...Head, A[0]], Prefixes | Head>
			: never
		: A extends [...infer Rest, unknown]
			? CurryPrefixes<Rest, Head, Prefixes | [...Head, ...A]>
			: Prefixes | [...Head, ...A]
	: never;

// A leading rest may consume First, or be empty and leave it for the suffix.
type CurryTail<A extends unknown[], First> = A extends unknown
	? "0" extends keyof A
		? A extends [unknown?, ...infer Rest]
			? [First] extends [A[0]]
				? Rest
				: never
			: never
		: A extends [...infer Rest, infer Last]
			?
					| [...CurryTail<Rest, First>, Last]
					| ([First] extends [Last] ? ([] extends Rest ? [] : never) : never)
			: [First] extends [A[number]]
				? A
				: never
	: never;

type DropCurryArgs<A extends unknown[], P extends unknown[]> = P extends [
	infer First,
	...infer More,
]
	? DropCurryArgs<CurryTail<A, First>, More>
	: A;

type ReachesCurryArity<
	P extends unknown[],
	Slots extends unknown[],
> = P extends [...Slots, ...unknown[]]
	? true
	: Slots extends [unknown, ...infer More]
		? P extends [...infer Rest, unknown]
			? ReachesCurryArity<Rest, More>
			: false
		: false;

type CurryReceiver<
	Receiver,
	P extends unknown[],
	Slots extends unknown[],
> = Slots extends [unknown, ...infer BeforeArity]
	? P["length"] extends Partial<BeforeArity>["length"]
		? unknown
		: CurryThis<Receiver>
	: CurryThis<Receiver>;

type CurryThis<Receiver> = undefined extends Receiver
	? Receiver | void
	: Receiver;

/** @internal */
type CurryStage<
	A extends unknown[],
	R,
	Slots extends unknown[],
	Receiver = unknown,
> = <P extends CurryPrefixes<A>>(
	this: CurryReceiver<Receiver, P, Slots>,
	...args: P
) => number extends Slots["length"]
	? unknown
	: P extends unknown
		? ReachesCurryArity<P, Slots> extends true
			? P extends A
				? R
				: unknown
			: number extends P["length"]
				? unknown
				: P extends Required<P>
					? CurryStage<
							DropCurryArgs<A, P>,
							R,
							DropCurryArgs<Slots, P>,
							Receiver
						>
					: unknown
		: never;

/**
 * A curried function over the parameters `A` with implicit arity. Each call accepts a prefix of
 * `A` and returns `unknown`: the parameter tuple does not determine the runtime arity.
 * Use `curry(fn, arity)` with a literal arity to infer typed stages and results.
 * @example
 * ```ts
 * const add: Curried<[number, number], number> = curry(
 * 	(a: number, b: number) => a + b,
 * );
 * const result = add(2, 3); // 5 at runtime, unknown in TypeScript
 * ```
 */
export type Curried<A extends unknown[], R> = CurryStage<A, R, unknown[]>;

/**
 * A callable with an unknown result. With a runtime arity, narrow the result of a curry stage
 * before calling it again or using it as a value of a specific type.
 * @example
 * ```ts
 * const add = (a: number, b: number) => a + b;
 * const arity: number = add.length;
 * const next = curry(add, arity)(2);
 * if (typeof next === "function") next(3); // 5
 * ```
 */
export type LooseFunction = (...args: unknown[]) => unknown;

/**
 * Creates a function that collects arguments until it has received `arity` of them (default
 * `fn.length`), then invokes `fn` with those arguments and the `this` of the latest call. Each
 * partial application can be reused. Throws `RangeError` unless `arity` is a non-negative safe
 * integer.
 * Without a literal arity, every call returns `unknown` in TypeScript. Defaults, optional
 * parameters, and tuple rest parameters can make `fn.length` differ from the declared parameters.
 * To migrate `curry(fn)(a)(b)`, write `curry(fn, 2)(a)(b)` when the function should wait for
 * two arguments. Literal arities from 0 to 32 track partial applications. A call that reaches
 * the arity before supplying all required parameters has an `unknown` result.
 * Arguments must fit the declared parameters. Declare an optional or rest parameter to accept
 * arguments beyond `fn.length`. If `fn` requires a receiver, supply it on any call that could
 * reach the arity, or bind `fn` before currying it.
 * @param fn The function to curry.
 * @param arity How many arguments to wait for.
 * @returns The curried function.
 * @example
 * ```ts
 * const add = curry((a: number, b: number, c: number) => a + b + c, 3);
 * const addOne = add(1);
 * addOne(2)(3); // 6
 * addOne(2, 3); // 6
 * add(1, 2, 3); // 6
 * ```
 */
export function curry<A extends unknown[], R, Receiver = unknown>(
	fn: (this: Receiver, ...args: A) => R,
	arity?: undefined,
): CurryStage<A, R, unknown[], Receiver>;
/** Curries to the supplied arity. A runtime arity returns a stage with an unknown result. */
export function curry<
	A extends unknown[],
	R,
	const N extends number | undefined,
	Receiver = unknown,
>(
	fn: (this: Receiver, ...args: A) => R,
	arity: N,
): CurryStage<A, R, [N] extends [number] ? AritySlots<N> : unknown[], Receiver>;
export function curry(fn: AnyFunction, arity?: number): unknown {
	assertFunction(fn, "fn");
	const required = arity ?? fn.length;
	if (!Number.isSafeInteger(required) || required < 0) {
		throw new RangeError("arity must be a non-negative safe integer");
	}
	const curried = function (this: unknown, ...args: unknown[]): unknown {
		if (args.length >= required) return Reflect.apply(fn, this, args);
		return function (this: unknown, ...more: unknown[]): unknown {
			return Reflect.apply(curried, this, args.concat(more));
		};
	};
	return curried;
}

/**
 * Refuses anything but functions; holes in a nested array count as `undefined`, so they are
 * refused too.
 */
function pipelineOf(
	fns: readonly (AnyFunction | readonly AnyFunction[])[],
): AnyFunction[] {
	const pipeline: AnyFunction[] = [];
	for (const entry of fns) {
		if (Array.isArray(entry)) {
			// Array.from preserves the indexed fallback when an array has no iterator.
			for (const fn of Array.from(entry)) pipeline.push(fn);
		} else {
			// Array.isArray does not narrow readonly arrays out of the union.
			pipeline.push(entry as AnyFunction);
		}
	}
	for (const fn of pipeline) assertFunction(fn, "each argument");
	return pipeline;
}

function pipeThrough(
	thisArg: unknown,
	fns: readonly AnyFunction[],
	args: unknown[],
): unknown {
	if (fns.length === 0) return args[0];
	let result = Reflect.apply(fns[0], thisArg, args);
	for (let i = 1; i < fns.length; i++)
		result = Reflect.apply(fns[i], thisArg, [result]);
	return result;
}

/**
 * Composes functions left to right: the first receives every argument, each subsequent function
 * receives the previous result, and all run with the caller's `this`. With no functions, it returns
 * its first argument. Arrays of functions are flattened one level, as in lodash.
 * @returns The composed function.
 * @example
 * ```ts
 * const shout = flow(
 * 	(s: string) => s.trim(),
 * 	(s: string) => s.toUpperCase(),
 * );
 * shout(" hi "); // "HI"
 * flow([(n: number) => String(n), (s: string) => s.length])(123); // 3
 * ```
 */
export function flow(): <T>(value: T) => T;
/** The homogeneous array form provides the legacy contextual types for array calls. */
export function flow<T>(fns: readonly ((value: T) => T)[]): (value: T) => T;
/** Flow over a tuple of stages, typed from first to last. */
export function flow<A extends unknown[], R>(
	fns: readonly [(...a: A) => R],
): (...a: A) => R;
/** Flow over a tuple of stages, typed from first to last. */
export function flow<A extends unknown[], B, C>(
	fns: readonly [(...a: A) => B, (b: B) => C],
): (...a: A) => C;
/** Flow over a tuple of stages, typed from first to last. */
export function flow<A extends unknown[], B, C, D>(
	fns: readonly [(...a: A) => B, (b: B) => C, (c: C) => D],
): (...a: A) => D;
/** Flow over a tuple of stages, typed from first to last. */
export function flow<A extends unknown[], B, C, D, E>(
	fns: readonly [(...a: A) => B, (b: B) => C, (c: C) => D, (d: D) => E],
): (...a: A) => E;
/** Flow over a tuple of stages, typed from first to last. */
export function flow<A extends unknown[], B, C, D, E, F>(
	fns: readonly [
		(...a: A) => B,
		(b: B) => C,
		(c: C) => D,
		(d: D) => E,
		(e: E) => F,
	],
): (...a: A) => F;
/** Flow over a tuple of stages, typed from first to last. */
export function flow<A extends unknown[], B, C, D, E, F, G>(
	fns: readonly [
		(...a: A) => B,
		(b: B) => C,
		(c: C) => D,
		(d: D) => E,
		(e: E) => F,
		(f: F) => G,
	],
): (...a: A) => G;
// Keep positional signatures last at each generic arity for explicit instantiation.
/** Flow over these functions, typed from first to last. */
export function flow<A extends unknown[], R>(
	fn: (...a: A) => R,
): (...a: A) => R;
/** Flow over these functions, typed from first to last. */
export function flow<A extends unknown[], B, C>(
	f1: (...a: A) => B,
	f2: (b: B) => C,
): (...a: A) => C;
/** Flow over these functions, typed from first to last. */
export function flow<A extends unknown[], B, C, D>(
	f1: (...a: A) => B,
	f2: (b: B) => C,
	f3: (c: C) => D,
): (...a: A) => D;
/** Flow over these functions, typed from first to last. */
export function flow<A extends unknown[], B, C, D, E>(
	f1: (...a: A) => B,
	f2: (b: B) => C,
	f3: (c: C) => D,
	f4: (d: D) => E,
): (...a: A) => E;
/** Flow over these functions, typed from first to last. */
export function flow<A extends unknown[], B, C, D, E, F>(
	f1: (...a: A) => B,
	f2: (b: B) => C,
	f3: (c: C) => D,
	f4: (d: D) => E,
	f5: (e: E) => F,
): (...a: A) => F;
/** Flow over these functions, typed from first to last. */
export function flow<A extends unknown[], B, C, D, E, F, G>(
	f1: (...a: A) => B,
	f2: (b: B) => C,
	f3: (c: C) => D,
	f4: (d: D) => E,
	f5: (e: E) => F,
	f6: (f: F) => G,
): (...a: A) => G;
/** The homogeneous overload also supplies the parameter types for `Parameters<typeof flow>`. */
export function flow<T>(
	...fns: (((value: T) => T) | readonly ((value: T) => T)[])[]
): (value: T) => T;
export function flow(
	...fns: (AnyFunction | readonly AnyFunction[])[]
): (...a: never[]) => unknown {
	const pipeline = pipelineOf(fns);
	return function (this: unknown, ...args: never[]): unknown {
		return pipeThrough(this, pipeline, args);
	};
}

/**
 * Composes functions right to left, as {@link flow} does left to right. Does not reverse an array
 * passed to it.
 * @returns The composed function.
 * @example
 * ```ts
 * const shout = compose(
 * 	(s: string) => s.toUpperCase(),
 * 	(s: string) => s.trim(),
 * );
 * shout(" hi "); // "HI"
 * compose([(s: string) => s.length, (n: number) => String(n)])(123); // 3
 * ```
 */
export function compose(): <T>(value: T) => T;
/** The homogeneous array form provides the legacy contextual types for array calls. */
export function compose<T>(fns: readonly ((value: T) => T)[]): (value: T) => T;
/** Compose a tuple of stages, typed from last to first. */
export function compose<A extends unknown[], R>(
	fns: readonly [(...a: A) => R],
): (...a: A) => R;
/** Compose a tuple of stages, typed from last to first. */
export function compose<A extends unknown[], B, C>(
	fns: readonly [(b: B) => C, (...a: A) => B],
): (...a: A) => C;
/** Compose a tuple of stages, typed from last to first. */
export function compose<A extends unknown[], B, C, D>(
	fns: readonly [(c: C) => D, (b: B) => C, (...a: A) => B],
): (...a: A) => D;
/** Compose a tuple of stages, typed from last to first. */
export function compose<A extends unknown[], B, C, D, E>(
	fns: readonly [(d: D) => E, (c: C) => D, (b: B) => C, (...a: A) => B],
): (...a: A) => E;
/** Compose a tuple of stages, typed from last to first. */
export function compose<A extends unknown[], B, C, D, E, F>(
	fns: readonly [
		(e: E) => F,
		(d: D) => E,
		(c: C) => D,
		(b: B) => C,
		(...a: A) => B,
	],
): (...a: A) => F;
/** Compose a tuple of stages, typed from last to first. */
export function compose<A extends unknown[], B, C, D, E, F, G>(
	fns: readonly [
		(f: F) => G,
		(e: E) => F,
		(d: D) => E,
		(c: C) => D,
		(b: B) => C,
		(...a: A) => B,
	],
): (...a: A) => G;
// Keep positional signatures last at each generic arity for explicit instantiation.
/** Compose these functions, typed from last to first. */
export function compose<A extends unknown[], R>(
	fn: (...a: A) => R,
): (...a: A) => R;
/** Compose these functions, typed from last to first. */
export function compose<A extends unknown[], B, C>(
	f2: (b: B) => C,
	f1: (...a: A) => B,
): (...a: A) => C;
/** Compose these functions, typed from last to first. */
export function compose<A extends unknown[], B, C, D>(
	f3: (c: C) => D,
	f2: (b: B) => C,
	f1: (...a: A) => B,
): (...a: A) => D;
/** Compose these functions, typed from last to first. */
export function compose<A extends unknown[], B, C, D, E>(
	f4: (d: D) => E,
	f3: (c: C) => D,
	f2: (b: B) => C,
	f1: (...a: A) => B,
): (...a: A) => E;
/** Compose these functions, typed from last to first. */
export function compose<A extends unknown[], B, C, D, E, F>(
	f5: (e: E) => F,
	f4: (d: D) => E,
	f3: (c: C) => D,
	f2: (b: B) => C,
	f1: (...a: A) => B,
): (...a: A) => F;
/** Compose these functions, typed from last to first. */
export function compose<A extends unknown[], B, C, D, E, F, G>(
	f6: (f: F) => G,
	f5: (e: E) => F,
	f4: (d: D) => E,
	f3: (c: C) => D,
	f2: (b: B) => C,
	f1: (...a: A) => B,
): (...a: A) => G;
/** The homogeneous overload also supplies the parameter types for `Parameters<typeof compose>`. */
export function compose<T>(
	...fns: (((value: T) => T) | readonly ((value: T) => T)[])[]
): (value: T) => T;
export function compose(
	...fns: (AnyFunction | readonly AnyFunction[])[]
): (...a: never[]) => unknown {
	const reversed = pipelineOf(fns).reverse();
	return function (this: unknown, ...args: never[]): unknown {
		return pipeThrough(this, reversed, args);
	};
}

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
	this: ThisParameterType<F>,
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
	resolver?: (...args: Parameters<F>) => unknown,
): Memoized<F> {
	assertFunction(fn, "fn");
	if (resolver != null) assertFunction(resolver, "resolver");
	const cache: MemoizeCache<unknown, ReturnType<F>> = new Map();
	const memoized: Memoized<F> = Object.assign(
		function (
			this: ThisParameterType<F>,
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

/**
 * Creates a function that calls `fn` once and returns that result on every later call. Calls made
 * while `fn` is still running, or after it throws, return `undefined` without calling `fn`. `fn` is
 * released after it is called.
 * @param fn The function to restrict.
 * @returns The restricted function.
 * @example
 * ```ts
 * const init = once(() => console.log("ready"));
 * init(); // logs 'ready'
 * init(); // does nothing
 * ```
 */
export function once<A extends unknown[], R>(
	fn: (...args: A) => R,
): (...args: A) => R | undefined {
	assertFunction(fn, "fn");
	let pending: ((...args: A) => R) | undefined = fn;
	let value: R | undefined;
	return function (this: unknown, ...args: A): R | undefined {
		if (pending) {
			const target = pending;
			pending = undefined;
			value = Reflect.apply(target, this, args);
		}
		return value;
	};
}
