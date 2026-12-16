import {
	closeIterator,
	closeThenThrow,
	isObject,
} from "../internal/iterator.ts";

type IteratorStep = { done?: boolean; value?: unknown };

type Yielded<Step extends IteratorStep> = Step extends { done: true }
	? never
	: "value" extends keyof Step
		? Step["value"]
		: undefined;

type DirectIterator<Step extends IteratorStep = IteratorStep> = {
	next(): Step;
	return?: ((...args: never[]) => object) | null;
};

class ChunksIterator<Step extends IteratorStep> extends Iterator<
	Yielded<Step>[],
	undefined,
	unknown
> {
	#source: DirectIterator<Step> | undefined;
	#next: DirectIterator<Step>["next"] | undefined;
	#width: number;
	#state: "start" | "running" | "suspended" | "done" = "start";

	constructor(source: DirectIterator<Step>, width: number) {
		super();
		this.#source = source;
		this.#next = source.next;
		this.#width = width;
	}

	#finish(): void {
		this.#state = "done";
		this.#source = undefined;
		this.#next = undefined;
	}

	override next(): IteratorResult<Yielded<Step>[], undefined> {
		if (this.#state === "running")
			throw new TypeError("iteratorChunks is running");
		const source = this.#source;
		if (source === undefined) return { value: undefined, done: true };

		const next = this.#next as DirectIterator<Step>["next"];
		const batch: Yielded<Step>[] = [];
		this.#state = "running";
		try {
			while (batch.length < this.#width) {
				const step = Reflect.apply(next, source, []);
				if (!isObject(step)) {
					throw new TypeError("iterator next must produce an object");
				}
				if (step.done) {
					return batch.length === 0
						? { value: undefined, done: true }
						: { value: batch, done: false };
				}
				batch.push(step.value as Yielded<Step>);
			}
			this.#state = "suspended";
			return { value: batch, done: false };
		} finally {
			if (this.#state === "running") this.#finish();
		}
	}

	override return(): IteratorReturnResult<undefined> {
		if (this.#state === "running")
			throw new TypeError("iteratorChunks is running");
		const source = this.#source;
		const suspended = this.#state === "suspended";
		this.#finish();
		if (source !== undefined) {
			if (suspended) this.#state = "running";
			try {
				closeIterator(source);
			} finally {
				this.#state = "done";
			}
		}
		return { value: undefined, done: true };
	}
}

/**
 * Lazily batches a direct synchronous iterator into fresh arrays, including any shorter final
 * batch. Matches {@link https://tc39.es/proposal-iterator-chunking/ Iterator.prototype.chunks}.
 * An invalid width closes the source before reading its `next` and takes precedence over close errors.
 *
 * @param iterator Source iterator. Use `Iterator.from(xs)` to turn an iterable into an iterator.
 * @param width Integer batch width from 1 through 2 ** 32 - 1.
 * @returns A chainable iterator. Returning early closes a source that is still open.
 * @throws {TypeError} For a primitive `iterator`, a nonintegral or non-number width, or malformed iterator methods or results.
 * @throws {RangeError} For an integral width outside the valid range.
 * @example
 * ```ts
 * iteratorChunks(Iterator.from([1, 2, 3, 4, 5]), 2).toArray(); // [[1, 2], [3, 4], [5]]
 * ```
 */
export function iteratorChunks<
	Step extends { done?: boolean; value?: unknown },
>(
	iterator: {
		next(): Step;
		return?: ((...args: never[]) => object) | null;
	},
	width: number,
): IteratorObject<
	(Step extends { done: true }
		? never
		: "value" extends keyof Step
			? Step["value"]
			: undefined)[],
	undefined,
	unknown
> {
	if (!isObject(iterator)) throw new TypeError("expected an iterator object");
	if (!Number.isInteger(width)) {
		closeThenThrow(
			iterator,
			new TypeError("iteratorChunks width must be an integer"),
		);
	}
	if (width < 1 || width > 0xffffffff) {
		closeThenThrow(
			iterator,
			new RangeError("iteratorChunks width must be between 1 and 2 ** 32 - 1"),
		);
	}
	return new ChunksIterator(iterator, width);
}
