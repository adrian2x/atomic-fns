/** @internal */
export type PropertyName<K> = K extends number ? `${K}` : K;

type ArrayMembers<T extends readonly unknown[]> = T extends unknown[]
	? T[number][]
	: readonly T[number][];

// These standard methods return the receiver, including tuple positions and metadata.
type ArrayMember<
	T extends readonly unknown[],
	K extends keyof ArrayMembers<T>,
> = K extends "copyWithin" | "fill" | "sort"
	? ArrayMembers<T>[K] extends (...args: infer P) => unknown
		? (...args: P) => T
		: never
	: ArrayMembers<T>[K];

type CustomArrayKey<
	T extends readonly unknown[],
	K extends keyof T,
> = K extends keyof ArrayMembers<T>
	? [T[K], ArrayMember<T, K>] extends [ArrayMember<T, K>, T[K]]
		? never
		: K
	: K;

/** @internal */
export type ArrayDataKey<T extends readonly unknown[]> =
	| CustomArrayKey<T, Exclude<keyof T, number | "length">>
	// Mutable tuples can grow past their declared positions.
	| (T extends unknown[]
			? number
			: number extends T["length"]
				? number
				: never);

/** @internal */
export type EnumerableKey<T> = Extract<
	T extends readonly unknown[] ? ArrayDataKey<T> : keyof T,
	string | number
>;

// A numeric index signature hides literal properties such as -1 in keyof T.
type NumericFields<T> = {
	[K in keyof T as K extends number
		? number extends K
			? never
			: K
		: never]: T[K];
};

/** @internal */
export type EnumerableValue<T> = T extends unknown
	? T[EnumerableKey<T> & keyof T] | NumericFields<T>[keyof NumericFields<T>]
	: never;

type NonfiniteName = "NaN" | "Infinity" | "-Infinity";

/** @internal */
export type NumericEntryKey<T, K> = number extends K
	? K | Exclude<NonfiniteName, keyof T>
	: K;

/** @internal */
export type EnumerableResultKey<T, K> =
	K extends EnumerableKey<T> ? NumericEntryKey<T, K> : never;

/** @internal */
export type EnumerableName<T> = T extends unknown
	? PropertyName<NumericEntryKey<T, EnumerableKey<T>>>
	: never;

/** @internal */
export type EnumerableCallback<T, R> = (
	value: NoInfer<EnumerableValue<T>>,
	key: NoInfer<EnumerableName<T>>,
	obj: NoInfer<T>,
) => R;
