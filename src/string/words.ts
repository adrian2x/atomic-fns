import { isRegExp, regexpFlags, regexpSource } from "../internal/intrinsics.ts";
import { isAsciiString, toText } from "../internal/text.ts";

/** Lazy: Intl.Segmenter at module load fails where Intl is incomplete. */
let wordSegmenter: Intl.Segmenter | undefined;

function getWordSegmenter(): Intl.Segmenter {
	wordSegmenter ??= new Intl.Segmenter(undefined, { granularity: "word" });
	return wordSegmenter;
}

const IS_UPPER = /^[\p{Lu}\p{Lt}]$/u;
const IS_LOWER = /^\p{Ll}$/u;
const IS_OTHER_LETTER = /^[\p{Lo}\p{Lm}]$/u;
const IS_NUMBER = /^\p{N}$/u;
/**
 * Format characters that the segmenter keeps inside a word, but that must not reach a slug or key.
 */
const IS_BIDI_CONTROL = /^[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]$/u;
const IS_MARK_OR_FORMAT = /^[\p{M}\p{Cf}]$/u;
const HAS_LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;
const ZWJ_EMOJI = /\u200D\p{ExtPict}/u;
const RGI_EMOJI_AT = /\p{RGI_Emoji}/vy;
const EMOJI_OR_MODIFIER_RUN = /(\p{Emoji_Modifier}+)|\p{RGI_Emoji}/gv;
const TEXT_PRESENTATION = "\uFE0E";
const HAS_EMOJI = /\p{Emoji}/u;

const COMBINING_ENCLOSING_KEYCAP = 0x20e3;

const ORDINAL_LOWER = new Set(["st", "nd", "rd", "th"]);
const ORDINAL_UPPER = new Set(["ST", "ND", "RD", "TH"]);

type CharClass =
	| "upper"
	| "lower"
	| "otherLetter"
	| "number"
	| "mark"
	| "apostrophe"
	| "separator";

function isAsciiDigit(code: number): boolean {
	return code >= 0x30 && code <= 0x39;
}

function classifyAscii(cp: number): CharClass {
	if (cp >= 0x41 && cp <= 0x5a) return "upper";
	if (cp >= 0x61 && cp <= 0x7a) return "lower";
	if (isAsciiDigit(cp)) return "number";
	if (cp === 0x27) return "apostrophe";
	return "separator";
}

function classifyNonAscii(ch: string): CharClass {
	if (ch === "\u2019") return "apostrophe";
	if (IS_UPPER.test(ch)) return "upper";
	if (IS_LOWER.test(ch)) return "lower";
	if (IS_OTHER_LETTER.test(ch)) return "otherLetter";
	if (IS_NUMBER.test(ch)) return "number";
	if (IS_BIDI_CONTROL.test(ch)) return "separator";
	if (IS_MARK_OR_FORMAT.test(ch)) return "mark";
	return "separator";
}

/** ASCII takes a few comparisons; only the regexp-based non-ASCII classes are worth caching. */
function classifyCp(cp: number, cache: Map<number, CharClass>): CharClass {
	if (cp < 0x80) return classifyAscii(cp);
	let cls = cache.get(cp);
	if (cls === undefined) {
		cls = classifyNonAscii(String.fromCodePoint(cp));
		cache.set(cp, cls);
	}
	return cls;
}

/** The code point at UTF-16 index `i`, which the caller keeps below `s.length`. */
function codePointAt(s: string, i: number): number {
	return s.codePointAt(i) as number;
}

function classAt(
	s: string,
	i: number,
	cache: Map<number, CharClass>,
): CharClass | undefined {
	return i < s.length ? classifyCp(codePointAt(s, i), cache) : undefined;
}

/** Skips marks that belong to the preceding character. */
function nextBaseIndex(
	s: string,
	index: number,
	cache: Map<number, CharClass>,
): number {
	while (index < s.length) {
		const cp = codePointAt(s, index);
		if (classifyCp(cp, cache) !== "mark") break;
		index += cp > 0xffff ? 2 : 1;
	}
	return index;
}

function isLetter(cls: CharClass): boolean {
	return cls === "upper" || cls === "lower" || cls === "otherLetter";
}

/** `IDs`, `APIs`: an `s` at `sIndex` followed by the end, a non-letter or a new capital. */
function isPluralAcronym(
	s: string,
	sIndex: number,
	cache: Map<number, CharClass>,
): boolean {
	if (s[sIndex] !== "s") return false;
	const afterCls = classAt(s, nextBaseIndex(s, sIndex + 1, cache), cache);
	return afterCls === undefined || !isLetter(afterCls) || afterCls === "upper";
}

/**
 * `11th`, `1stPlace`, `1ST`: an ordinal suffix at `start` followed by the end, a non-letter or a
 * capital. An uppercase suffix needs a case boundary before the following word.
 */
function isOrdinalSuffix(
	s: string,
	start: number,
	cache: Map<number, CharClass>,
): boolean {
	const two = s.slice(start, start + 2);
	const lower = ORDINAL_LOWER.has(two);
	if (!lower && !ORDINAL_UPPER.has(two)) return false;
	const after = nextBaseIndex(s, start + 2, cache);
	const afterCls = classAt(s, after, cache);
	if (afterCls === undefined || !isLetter(afterCls)) return true;
	if (afterCls !== "upper") return false;
	if (lower) return true;
	const end = after + (codePointAt(s, after) > 0xffff ? 2 : 1);
	return classAt(s, nextBaseIndex(s, end, cache), cache) === "lower";
}

/** A camel boundary right after a mid-word apostrophe strands it; it belongs to neither word. */
function endBeforeApostrophe(s: string, end: number): number {
	const last = s[end - 1];
	return last === "'" || last === "\u2019" ? end - 1 : end;
}

/**
 * Splits one word-like run at case and letter-digit changes, keeping ordinals, plural acronyms
 * and digit keycaps whole. Walks UTF-16 indices, so it allocates only the words.
 */
function splitRun(s: string, cache: Map<number, CharClass>): string[] {
	const out: string[] = [];
	let wordStart = -1;
	let prev: CharClass | undefined;
	let prevStart = -1;
	let i = 0;

	const flush = (end: number): void => {
		if (wordStart >= 0 && end > wordStart) out.push(s.slice(wordStart, end));
		wordStart = -1;
		prev = undefined;
	};

	while (i < s.length) {
		const cp = codePointAt(s, i);
		const end = i + (cp > 0xffff ? 2 : 1);
		const cls = classifyCp(cp, cache);

		if (cls === "mark") {
			if (
				cp === COMBINING_ENCLOSING_KEYCAP &&
				prev === "number" &&
				isAsciiDigit(s.charCodeAt(prevStart))
			) {
				// The segmenter puts `1️⃣2️⃣` in one Numeric segment; each keycap is its own word.
				flush(prevStart);
				out.push(s.slice(prevStart, end));
			}
			// A mark extends the current word; after a flush it has no word to attach to and is dropped.
			i = end;
			continue;
		}
		if (cls === "separator") {
			flush(i);
			i = end;
			continue;
		}
		if (cls === "apostrophe") {
			const nextCls = classAt(s, end, cache);
			// Mid-word apostrophe: wordStart is already set whenever prev is a letter.
			const isMidWordApostrophe =
				prev !== undefined &&
				isLetter(prev) &&
				nextCls !== undefined &&
				isLetter(nextCls);
			if (!isMidWordApostrophe) flush(i);
			i = end;
			continue;
		}

		let boundary = false;
		if (prev !== undefined) {
			if ((prev === "lower" || prev === "otherLetter") && cls === "upper") {
				boundary = true;
			} else if (prev === "upper" && cls === "upper") {
				const next = nextBaseIndex(s, end, cache);
				boundary =
					classAt(s, next, cache) === "lower" &&
					!isPluralAcronym(s, next, cache);
			} else if (isLetter(prev) && cls === "number") {
				boundary = true;
			} else if (prev === "number" && isLetter(cls)) {
				if (isOrdinalSuffix(s, i, cache)) {
					// Consume both suffix letters. A following capital starts a new word.
					prev = "lower";
					i += 2;
					continue;
				}
				boundary = true;
			}
		}

		if (boundary) flush(endBeforeApostrophe(s, i));
		if (wordStart < 0) wordStart = i;
		prev = cls;
		prevStart = i;
		i = end;
	}
	flush(s.length);
	return out;
}

/** Steps one emoji at a time: `\p{RGI_Emoji}+` overflows the regexp stack on a long segment. */
function isRgiEmojiRun(s: string): boolean {
	RGI_EMOJI_AT.lastIndex = 0;
	while (RGI_EMOJI_AT.lastIndex < s.length) {
		if (!RGI_EMOJI_AT.test(s)) return false;
	}
	return true;
}

function fromSegments(s: string): string[] {
	const out: string[] = [];
	const cache = new Map<number, CharClass>();

	const pushWords = (run: string): void => {
		for (const part of splitRun(run, cache)) out.push(part);
	};

	const pushEmojiRun = (run: string): void => {
		if (isRgiEmojiRun(run)) {
			out.push(run);
			return;
		}
		if (!HAS_EMOJI.test(run)) return;
		EMOJI_OR_MODIFIER_RUN.lastIndex = 0;
		let match: RegExpExecArray | null;
		while ((match = EMOJI_OR_MODIFIER_RUN.exec(run)) !== null) {
			if (
				match[1] !== undefined ||
				run[EMOJI_OR_MODIFIER_RUN.lastIndex] !== TEXT_PRESENTATION
			)
				out.push(match[0]);
		}
	};

	const pushMixed = (run: string): void => {
		let start = 0;
		EMOJI_OR_MODIFIER_RUN.lastIndex = 0;
		let match: RegExpExecArray | null;
		while ((match = EMOJI_OR_MODIFIER_RUN.exec(run)) !== null) {
			// ICU can glue a preceding word to an emoji with a ZWJ.
			const end =
				match[1] === undefined && run[match.index - 1] === "\u200D"
					? match.index - 1
					: match.index;
			if (start < end) pushWords(run.slice(start, end));
			start = EMOJI_OR_MODIFIER_RUN.lastIndex;
			if (match[1] !== undefined || run[start] !== TEXT_PRESENTATION)
				out.push(match[0]);
		}
		if (start < run.length) pushWords(run.slice(start));
	};

	for (const { segment, isWordLike } of getWordSegmenter().segment(s)) {
		if (!isWordLike && !HAS_LETTER_OR_NUMBER.test(segment)) {
			const mayHoldEmoji = segment.length > 1 || segment.charCodeAt(0) > 0x7f;
			if (mayHoldEmoji) pushEmojiRun(segment);
			continue;
		}
		if (!isWordLike) {
			// ICU can glue a word and a pictograph into one non-word segment.
			const glue = segment.search(ZWJ_EMOJI);
			if (glue >= 0) {
				pushMixed(segment.slice(0, glue));
				pushEmojiRun(segment.slice(glue + 1));
				continue;
			}
		}
		pushMixed(segment);
	}
	return out;
}

/**
 * Splits a string into words. Without `pattern`, it uses `Intl.Segmenter` word boundaries plus
 * identifier case rules: `fooBar` and `HTTPServer` split at case changes, ordinals (`11th`) and
 * plural acronyms (`IDs`) stay whole, digits split from letters, emoji stay whole, and bidi
 * controls separate words. With a `pattern`, every match is a word even when the pattern is not
 * global, and capture groups are ignored; lodash returns only the first match and its groups for a
 * non-global pattern. A `null` pattern is treated as no pattern, whereas lodash matches `'null'`. A
 * `null` or `undefined` input is treated as `''`, and other values are passed through `String`.
 * @param s The string to split.
 * @param pattern A regular expression that matches each word.
 * @throws {TypeError} When `pattern` is neither a `RegExp` nor `null` or `undefined`.
 * @returns The words, in order.
 * @example
 * ```ts
 * words("fooBar_baz qux"); // ["foo", "Bar", "baz", "qux"]
 * words("HTTPServer2xx"); // ["HTTP", "Server", "2", "xx"]
 * words("fred, barney, & pebbles", /[^, ]+/g); // ["fred", "barney", "&", "pebbles"]
 * ```
 */
export function words(s: unknown, pattern?: RegExp | null): string[] {
	const text = toText(s);
	if (pattern != null) {
		if (!isRegExp(pattern))
			throw new TypeError("words expects pattern to be a RegExp");
		const flags = regexpFlags(pattern);
		return Array.from(
			text.matchAll(
				new RegExp(
					regexpSource(pattern),
					flags.includes("g") ? flags : `${flags}g`,
				),
			),
			(match) => match[0],
		);
	}
	// On ASCII, the segmenter breaks only where splitRun also splits, so ASCII text skips the
	// segmenter.
	return isAsciiString(text) ? splitRun(text, new Map()) : fromSegments(text);
}
