import { closeIterator, isObject } from "../internal/iterator.ts";

type IteratorStep<Value> =
	| { done?: boolean; value: Value }
	| { done: true; value?: unknown };

type InnerStep = { done?: boolean; value?: unknown };

type DirectIterator<Step> = {
	next(): Step;
	return?: ((value: never) => object) | null | undefined;
};

type IterableSource<Step> = object & {
	[Symbol.iterator](): DirectIterator<Step>;
};

type ObjectIterable<Value = unknown> = IterableSource<IteratorStep<Value>>;
type Input = DirectIterator<InnerStep> | IterableSource<InnerStep>;
type Mode = "shortest" | "longest" | "strict";
type Options = object &
	(
		| {
				mode?: Mode | undefined;
				padding?: IterableSource<InnerStep> | undefined;
		  }
		| { mode?: "shortest" | "strict" | undefined; padding?: unknown }
	);

type IteratorRecord = {
	source: { next(): unknown; return?: () => unknown };
	next: () => unknown;
};
type Sources = (IteratorRecord | undefined)[];

const exhausted = Symbol();

function getIterator(value: unknown, allowDirect = false): IteratorRecord {
	if (!isObject(value)) throw new TypeError("expected an iterable object");
	const method = (value as { [Symbol.iterator]?: () => unknown })[
		Symbol.iterator
	];
	const iterator =
		allowDirect && method == null
			? value
			: Reflect.apply(method as () => unknown, value, []);
	if (!isObject(iterator)) throw new TypeError("expected an iterator object");
	const source = iterator as IteratorRecord["source"];
	return { source, next: source.next };
}

function nextResult({ source, next }: IteratorRecord): {
	done?: unknown;
	value?: unknown;
} {
	const result = Reflect.apply(next, source, []);
	if (!isObject(result))
		throw new TypeError("iterator next must produce an object");
	return result;
}

function stepValue(iterator: IteratorRecord): unknown {
	const result = nextResult(iterator);
	return result.done ? exhausted : result.value;
}

function closeAll(sources: Sources, preserveError = false): void {
	let failed = false;
	let firstError: unknown;
	for (let column = sources.length - 1; column >= 0; column--) {
		const iterator = sources[column];
		if (iterator === undefined) continue;
		try {
			closeIterator(iterator.source);
		} catch (error) {
			if (!failed) firstError = error;
			failed = true;
		}
	}
	if (failed && !preserveError) throw firstError;
}

function acquireInputs(iterables: object): Sources {
	const outer = getIterator(iterables);
	const sources: Sources = [];
	let closeOuter = false;
	try {
		for (;;) {
			closeOuter = false;
			const input = stepValue(outer);
			if (input === exhausted) return sources;
			closeOuter = true;
			sources.push(getIterator(input, true));
		}
	} catch (error) {
		closeAll(sources, true);
		if (closeOuter) closeAll([outer], true);
		throw error;
	}
}

function acquirePadding(padding: object, sources: Sources): unknown[] {
	try {
		const iterator = getIterator(padding);
		const values: unknown[] = [];
		for (let column = 0; column < sources.length; column++) {
			const value = stepValue(iterator);
			if (value === exhausted) return values;
			values.push(value);
		}
		closeIterator(iterator.source);
		return values;
	} catch (error) {
		closeAll(sources, true);
		throw error;
	}
}

function lengthMismatch(sources: Sources): never {
	const error = new TypeError("strict zip inputs must have the same length");
	closeAll(sources, true);
	throw error;
}

function checkStrictTail(sources: Sources): void {
	let column = 1;
	try {
		for (; column < sources.length; column++) {
			const source = sources[column] as IteratorRecord;
			if (!nextResult(source).done) break;
			sources[column] = undefined;
		}
	} catch (error) {
		sources[column] = undefined;
		closeAll(sources, true);
		throw error;
	}
	if (column < sources.length) lengthMismatch(sources);
}

class ZipIterator extends Iterator<unknown[], undefined, unknown> {
	#sources: Sources | undefined;
	#padding: unknown[] | undefined;
	#mode: Mode;
	#remaining: number;
	#state: "start" | "running" | "suspended" = "start";

	constructor(sources: Sources, mode: Mode, padding: unknown[] | undefined) {
		super();
		this.#sources = sources;
		this.#padding = padding;
		this.#mode = mode;
		this.#remaining = sources.length;
	}

	#finish(): void {
		this.#sources = undefined;
		this.#padding = undefined;
	}

	#readRow(sources: Sources): unknown[] | undefined {
		if (this.#remaining === 0) return undefined;
		const row: unknown[] = [];
		let column = 0;
		try {
			for (; column < sources.length; column++) {
				const source = sources[column];
				if (source !== undefined) {
					const value = stepValue(source);
					if (value !== exhausted) {
						row.push(value);
						continue;
					}
					sources[column] = undefined;
					if (this.#mode !== "longest") break;
					if (--this.#remaining === 0) return undefined;
				}
				row.push(this.#padding?.[column]);
			}
		} catch (error) {
			sources[column] = undefined;
			closeAll(sources, true);
			throw error;
		}
		if (column === sources.length) return row;
		if (this.#mode === "shortest") {
			closeAll(sources);
		} else {
			if (column !== 0) lengthMismatch(sources);
			checkStrictTail(sources);
		}
		return undefined;
	}

	override next(): IteratorResult<unknown[], undefined> {
		if (this.#state === "running")
			throw new TypeError("iteratorZip is running");
		const sources = this.#sources;
		if (sources === undefined) return { value: undefined, done: true };
		this.#state = "running";
		try {
			const row = this.#readRow(sources);
			if (row === undefined) return { value: undefined, done: true };
			this.#state = "suspended";
			return { value: row, done: false };
		} finally {
			if (this.#state === "running") {
				this.#finish();
				this.#state = "start";
			}
		}
	}

	override return(): IteratorReturnResult<undefined> {
		if (this.#state === "running")
			throw new TypeError("iteratorZip is running");
		const sources = this.#sources;
		this.#finish();
		if (sources !== undefined) {
			if (this.#state === "suspended") this.#state = "running";
			try {
				closeAll(sources);
			} finally {
				this.#state = "start";
			}
		}
		return { value: undefined, done: true };
	}
}

/**
 * Combines synchronous iterators into fresh, dense rows on demand. Matches
 * {@link https://tc39.es/proposal-joint-iteration/ Iterator.zip}.
 * Pass an object iterable of object iterables or direct iterators. Inputs are acquired immediately
 * and stepped left to right only when a row is requested.
 *
 * @param iterables The iterable of inputs.
 * @param options The mode defaults to `"shortest"`. Use `"strict"` for equal lengths or
 * `"longest"` to exhaust every input. Longest mode reads an optional object iterable of padding
 * values at creation, one per column, with `undefined` for missing padding.
 * @returns A chainable iterator. Early exit closes open inputs in reverse order, even before the
 * first row. If a pull or validation fails, its error takes precedence over cleanup errors.
 * @throws {TypeError} For invalid input protocols or options, or unequal lengths in strict mode.
 * @example
 * ```ts
 * iteratorZip([["a", "b"], new Set([1])], { mode: "longest" }).toArray(); // [["a", 1], ["b", undefined]]
 * ```
 */
export function iteratorZip<
	Inputs extends readonly (
		| {
				next(): { done?: boolean; value?: unknown };
				return?: ((value: never) => object) | null | undefined;
		  }
		| (object & {
				[Symbol.iterator](): {
					next(): { done?: boolean; value?: unknown };
					return?: ((value: never) => object) | null | undefined;
				};
		  })
	)[],
	const Config extends
		| {
				mode?: "shortest" | "longest" | "strict" | undefined;
				padding?:
					| (object & {
							[Symbol.iterator](): {
								next(): { done?: boolean; value?: unknown };
								return?: ((value: never) => object) | null | undefined;
							};
					  })
					| undefined;
		  }
		| { mode?: "shortest" | "strict" | undefined; padding?: unknown }
		| undefined = undefined,
>(
	iterables: readonly [...Inputs],
	options?: Config,
): IteratorObject<
	{
		-readonly [Column in keyof Inputs]:
			| ((
					Inputs[Column] extends infer Source
						? Source extends { [Symbol.iterator](): infer Iterator }
							? Iterator
							: Source extends {
										[Symbol.iterator]?: (() => infer Iterator) | null;
									}
								? Source | Iterator
								: Source
						: never
			  ) extends infer Iterator
					? Iterator extends { next(): infer Step }
						? Step extends { done: true }
							? never
							: "value" extends keyof Step
								? Step["value"]
								: undefined
						: never
					: never)
			| (Config extends { mode?: "shortest" | "longest" | "strict" | undefined }
					? "mode" extends keyof Config
						? "longest" extends Config["mode"]
							?
									| undefined
									| (Config extends { padding?: infer Padding }
											? Padding extends readonly unknown[]
												? Column extends keyof Padding
													? Padding[Column]
													: number extends Padding["length"]
														? Column extends `${infer Index extends number}`
															? Padding[Index]
															: never
														: never
												: (
															Padding extends infer Source
																? Source extends {
																		[Symbol.iterator](): infer Iterator;
																	}
																	? Iterator
																	: Source extends {
																				[Symbol.iterator]?:
																					| (() => infer Iterator)
																					| null;
																			}
																		? Source | Iterator
																		: Source
																: never
														) extends infer Iterator
													? Iterator extends { next(): infer Step }
														? Step extends { done: true }
															? never
															: "value" extends keyof Step
																? Step["value"]
																: undefined
														: never
													: never
											: never)
							: never
						: never
					: never);
	},
	undefined,
	unknown
>;
/** Combines the columns from an iterable whose column count is unknown. */
export function iteratorZip<
	Inputs extends object & {
		[Symbol.iterator](): {
			next():
				| {
						done?: boolean;
						value:
							| {
									next(): { done?: boolean; value?: unknown };
									return?: ((value: never) => object) | null | undefined;
							  }
							| (object & {
									[Symbol.iterator](): {
										next(): { done?: boolean; value?: unknown };
										return?: ((value: never) => object) | null | undefined;
									};
							  });
				  }
				| { done: true; value?: unknown };
			return?: ((value: never) => object) | null | undefined;
		};
	},
	const Config extends
		| {
				mode?: "shortest" | "longest" | "strict" | undefined;
				padding?:
					| (object & {
							[Symbol.iterator](): {
								next(): { done?: boolean; value?: unknown };
								return?: ((value: never) => object) | null | undefined;
							};
					  })
					| undefined;
		  }
		| { mode?: "shortest" | "strict" | undefined; padding?: unknown }
		| undefined = undefined,
>(
	iterables: Inputs,
	options?: Config,
): IteratorObject<
	(
		| ((
				(
					Inputs extends { [Symbol.iterator](): infer OuterIterator }
						? OuterIterator extends { next(): infer OuterStep }
							? OuterStep extends { done: true }
								? never
								: "value" extends keyof OuterStep
									? OuterStep["value"]
									: undefined
							: never
						: never
				) extends infer Source
					? Source extends { [Symbol.iterator](): infer Iterator }
						? Iterator
						: Source extends {
									[Symbol.iterator]?: (() => infer Iterator) | null;
								}
							? Source | Iterator
							: Source
					: never
		  ) extends infer Iterator
				? Iterator extends { next(): infer Step }
					? Step extends { done: true }
						? never
						: "value" extends keyof Step
							? Step["value"]
							: undefined
					: never
				: never)
		| (Config extends { mode?: "shortest" | "longest" | "strict" | undefined }
				? "mode" extends keyof Config
					? "longest" extends Config["mode"]
						?
								| undefined
								| (Config extends { padding?: infer Padding }
										? Padding extends readonly unknown[]
											? Padding[number]
											: (
														Padding extends infer Source
															? Source extends {
																	[Symbol.iterator](): infer Iterator;
																}
																? Iterator
																: Source extends {
																			[Symbol.iterator]?:
																				| (() => infer Iterator)
																				| null;
																		}
																	? Source | Iterator
																	: Source
															: never
													) extends infer Iterator
												? Iterator extends { next(): infer Step }
													? Step extends { done: true }
														? never
														: "value" extends keyof Step
															? Step["value"]
															: undefined
													: never
												: never
										: never)
						: never
					: never
				: never)
	)[],
	undefined,
	unknown
>;
export function iteratorZip(
	iterables: ObjectIterable<Input>,
	options?: Options,
): IteratorObject<unknown[], undefined, unknown> {
	if (!isObject(iterables)) throw new TypeError("expected an iterable object");
	if (options !== undefined && !isObject(options))
		throw new TypeError("expected an options object");
	const option = options?.mode;
	const mode = option === undefined ? "shortest" : option;
	if (mode !== "shortest" && mode !== "longest" && mode !== "strict") {
		throw new TypeError("zip mode must be shortest, longest, or strict");
	}
	const padding = mode === "longest" ? options?.padding : undefined;
	if (padding !== undefined && !isObject(padding))
		throw new TypeError("expected an iterable padding object");
	const sources = acquireInputs(iterables);
	const values =
		padding === undefined ? undefined : acquirePadding(padding, sources);
	return new ZipIterator(sources, mode, values);
}
