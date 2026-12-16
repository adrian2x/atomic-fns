import { describe, expectTypeOf, it } from "vitest";
import type {
	Collection,
	CollectionCallback,
	CollectionKey,
	CollectionReducer,
	CollectionValue,
	FormatBytesOptions,
	RandomNumberOptions,
	RandomOptions,
	RetryOptions,
	SleepOptions,
	SortKey,
	SortOrder,
	TimeoutOptions,
	TruncateOptions,
} from "../src/index.ts";

describe("public type exports", () => {
	it("resolves CollectionKey and CollectionValue per collection shape", () => {
		expectTypeOf<Collection>().toEqualTypeOf<
			object | string | null | undefined
		>();

		expectTypeOf<CollectionKey<string>>().toEqualTypeOf<number>();
		expectTypeOf<CollectionKey<Map<"a", 1>>>().toEqualTypeOf<"a">();
		expectTypeOf<CollectionKey<Set<boolean>>>().toEqualTypeOf<boolean>();
		expectTypeOf<CollectionKey<readonly bigint[]>>().toEqualTypeOf<number>();
		expectTypeOf<CollectionKey<{ a: 1 }>>().toEqualTypeOf<string>();
		expectTypeOf<CollectionKey<null | undefined>>().toEqualTypeOf<never>();
		expectTypeOf<CollectionKey<string | Map<"a", 1> | null>>().toEqualTypeOf<
			number | "a"
		>();

		expectTypeOf<CollectionValue<string>>().toEqualTypeOf<string>();
		expectTypeOf<CollectionValue<Map<"a", 1>>>().toEqualTypeOf<1>();
		expectTypeOf<CollectionValue<Set<boolean>>>().toEqualTypeOf<boolean>();
		expectTypeOf<CollectionValue<readonly bigint[]>>().toEqualTypeOf<bigint>();
		expectTypeOf<CollectionValue<{ a: 1; b: "x" }>>().toEqualTypeOf<1 | "x">();
		expectTypeOf<
			CollectionValue<Record<never, never>>
		>().toEqualTypeOf<unknown>();
		expectTypeOf<CollectionValue<null | undefined>>().toEqualTypeOf<never>();
		expectTypeOf<
			CollectionValue<string | Set<boolean> | undefined>
		>().toEqualTypeOf<string | boolean>();
	});

	it("types CollectionCallback and CollectionReducer with Map.prototype.forEach argument order", () => {
		expectTypeOf<
			CollectionCallback<Map<string, number>, boolean>
		>().toEqualTypeOf<
			(value: number, key: string, collection: Map<string, number>) => boolean
		>();
		expectTypeOf<
			CollectionReducer<Map<string, number>, bigint>
		>().toEqualTypeOf<
			(
				accumulator: bigint,
				value: number,
				key: string,
				collection: Map<string, number>,
			) => bigint
		>();
	});

	it("types SortKey and SortOrder as their documented unions", () => {
		expectTypeOf<SortKey>().toEqualTypeOf<
			number | bigint | string | null | undefined
		>();
		expectTypeOf<SortOrder>().toEqualTypeOf<"asc" | "desc">();
	});

	it("keeps every documented option with its type and accepts an empty options object", () => {
		expectTypeOf<
			Pick<
				RetryOptions,
				| "retries"
				| "minDelay"
				| "maxDelay"
				| "factor"
				| "jitter"
				| "signal"
				| "shouldRetry"
			>
		>().toEqualTypeOf<{
			retries?: number;
			minDelay?: number;
			maxDelay?: number;
			factor?: number;
			jitter?: boolean;
			signal?: AbortSignal;
			shouldRetry?: (
				error: unknown,
				attempt: number,
			) => boolean | PromiseLike<boolean>;
		}>();
		expectTypeOf<Pick<SleepOptions, "signal">>().toEqualTypeOf<{
			signal?: AbortSignal;
		}>();
		expectTypeOf<Pick<TimeoutOptions, "signal">>().toEqualTypeOf<{
			signal?: AbortSignal;
		}>();
		expectTypeOf<
			Pick<FormatBytesOptions, "locale" | "binary">
		>().toEqualTypeOf<{
			locale?: Intl.LocalesArgument;
			binary?: boolean;
		}>();
		expectTypeOf<Pick<RandomOptions, "random">>().toEqualTypeOf<{
			random?: () => number;
		}>();
		expectTypeOf<
			Pick<RandomNumberOptions, "random" | "float">
		>().toEqualTypeOf<{
			random?: () => number;
			float?: boolean;
		}>();
		expectTypeOf<Pick<TruncateOptions, "length" | "omission">>().toEqualTypeOf<{
			length?: number;
			omission?: string;
		}>();

		const empty = {};
		expectTypeOf(empty).toExtend<RetryOptions>();
		expectTypeOf(empty).toExtend<SleepOptions>();
		expectTypeOf(empty).toExtend<TimeoutOptions>();
		expectTypeOf(empty).toExtend<FormatBytesOptions>();
		expectTypeOf(empty).toExtend<RandomOptions>();
		expectTypeOf(empty).toExtend<RandomNumberOptions>();
		expectTypeOf(empty).toExtend<TruncateOptions>();
	});
});
