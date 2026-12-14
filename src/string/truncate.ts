import { toText } from "../internal/text.ts";

/**
 * Options for {@link truncate}.
 * @example
 * ```ts
 * const options: TruncateOptions = { length: 5, omission: "…" };
 * truncate("abcdef", options); // "abcd…"
 * ```
 */
export interface TruncateOptions {
	/**
	 * Maximum number of graphemes in the result, including `omission` (default 30 when `length` is
	 * `null` or `undefined`). If `omission` alone is at least as long, the result is `omission`.
	 */
	length?: number;
	/** String that marks the cut (default `'...'`). */
	omission?: string;
}

/** Lazy: Intl.Segmenter at module load fails where Intl is incomplete. */
let graphemeSegmenter: Intl.Segmenter | undefined;

function getGraphemeSegmenter(): Intl.Segmenter {
	graphemeSegmenter ??= new Intl.Segmenter(undefined, {
		granularity: "grapheme",
	});
	return graphemeSegmenter;
}

function simplePrefix(text: string, end: number): boolean {
	for (let i = 0; i < end; i++) {
		const unit = text.charCodeAt(i);
		if (unit === 13 || unit > 127) return false;
	}
	return true;
}

/**
 * Shortens a string to at most `length` graphemes, ending with `omission` when truncated. Lengths
 * count user-perceived characters, so an emoji family or a letter with its marks is never split.
 * When `omission` alone is at least as long as `length`, the result is `omission`, as in lodash.
 * @param s The string to shorten.
 * @param options `length` and `omission`. Primitive `options` values are treated as omitted.
 * @returns The shortened string.
 * @throws {TypeError} when a supplied non-nullish `length` is not a number.
 * @throws {RangeError} when a numeric `length` is not a non-negative safe integer.
 * @example
 * ```ts
 * truncate("hi-diddly-ho there, neighborino", { length: 24 }); // "hi-diddly-ho there, n..."
 * truncate("👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧", { length: 2, omission: "" }); // "👨‍👩‍👧👨‍👩‍👧"
 * ```
 */
export function truncate(s: unknown, options?: TruncateOptions): string {
	const text = toText(s);
	const bag =
		typeof options === "object" || typeof options === "function"
			? options
			: undefined;
	const length = bag?.length ?? 30;
	const omission = toText(bag?.omission ?? "...");
	if (typeof length !== "number") {
		throw new TypeError("length must be a number");
	}
	if (!Number.isSafeInteger(length) || length < 0) {
		throw new RangeError("length must be a non-negative safe integer");
	}
	if (text.length <= length) return text;
	// Within ASCII only CRLF joins two units into one grapheme. The extra unit proves
	// the input exceeds the limit, even if a combining mark follows that unit.
	const simpleOmission = simplePrefix(
		omission,
		Math.min(omission.length, length),
	);
	let keep = Math.max(0, length - omission.length);
	if (simpleOmission && simplePrefix(text, length + 1))
		return text.slice(0, keep) + omission;
	const segmenter = getGraphemeSegmenter();
	if (!simpleOmission) {
		keep = length;
		for (const _ of segmenter.segment(omission)) {
			if (--keep === 0) break;
		}
	}
	let count = 0;
	let cut = 0;
	for (const { index } of segmenter.segment(text)) {
		if (count === keep) cut = index;
		if (++count > length) return text.slice(0, cut) + omission;
	}
	return text;
}
