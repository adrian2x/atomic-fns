import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import {
	camelCase,
	capitalize,
	deburr,
	kebabCase,
	pascalCase,
	type SlugifyOptions,
	slugify,
	snakeCase,
	startCase,
	truncate,
	words,
} from "../src/string/index.ts";
describe("words", () => {
	it("recognizes fully qualified emoji inside ICU word segments", () => {
		expect(words("🅰️")).toEqual(["🅰️"]);
		expect(words("aℹ️b")).toEqual(["a", "ℹ️", "b"]);
		expect(words("a🅰️b")).toEqual(["a", "🅰️", "b"]);
	});

	it("keeps a standalone skin tone after a word segment", () => {
		expect(words("A🏿")).toEqual(["A", "🏿"]);
	});

	it("drops French and CJK punctuation without emoji", () => {
		expect(words("« Bonjour » — dit-il… « ça va ? » – oui → non")).toEqual([
			"Bonjour",
			"dit",
			"il",
			"ça",
			"va",
			"oui",
			"non",
		]);
		expect(words("東京、大阪。「京都」…名古屋！")).toEqual([
			"東京",
			"大阪",
			"京都",
			"名古屋",
		]);
		expect(words("🇫🇷 «🏻»")).toEqual(["🇫🇷", "🏻"]);
	});

	it("recognizes embedded emoji before an ICU ZWJ boundary", () => {
		expect(words("aℹ️b\u200D😀")).toEqual(["a", "ℹ️", "b", "😀"]);
	});

	it("keeps emoji runs whole and drops joiners before non-RGI pictographs", () => {
		expect(words("A\u200D😀🏿")).toEqual(["A", "😀🏿"]);
		expect(words("A\u200D♥")).toEqual(["A"]);
	});

	it("looks past combining marks at acronym boundaries", () => {
		const decomposed = "HTTPS\u0301erver";
		expect(words(decomposed)).toEqual(["HTTP", "S\u0301erver"]);
		expect(words(decomposed.normalize())).toEqual(["HTTP", "Śerver"]);
	});

	it("looks past combining marks after a potential plural acronym", () => {
		const decomposed = "APIs\u0301foo";
		expect(words(decomposed)).toEqual(["AP", "Is\u0301foo"]);
		expect(words(decomposed.normalize())).toEqual(["AP", "Iśfoo"]);
		expect(words("IDs\u0338foo")).toEqual(["I", "Ds\u0338foo"]);
	});

	it("looks past combining marks after a potential ordinal suffix", () => {
		const decomposed = "5th\u0307x";
		expect(words(decomposed)).toEqual(["5", "th\u0307x"]);
		expect(words(decomposed.normalize())).toEqual(["5", "tḣx"]);
	});

	it("keeps an uppercase ordinal before a capitalized word", () => {
		expect(words("1STBlue 22NDS\u0301erver 1STX")).toEqual([
			"1ST",
			"Blue",
			"22ND",
			"S\u0301erver",
			"1",
			"STX",
		]);
	});

	it("accepts a RegExp from another realm", () => {
		const pattern = runInNewContext("/a/i") as RegExp;
		expect(words("AaBb", pattern)).toEqual(["A", "a"]);
	});

	it("splits on case changes, separators and digits", () => {
		expect(words("equipmentClassName")).toEqual(["equipment", "Class", "Name"]);
		for (const separator of [" ", "_", "-"]) {
			expect(words(["equipment", "class", "name"].join(separator))).toEqual([
				"equipment",
				"class",
				"name",
			]);
		}
		expect(words("equipment0class0name")).toEqual([
			"equipment",
			"0",
			"class",
			"0",
			"name",
		]);
		expect(words("")).toEqual([]);
		expect(words("   ")).toEqual([]);
	});

	it("emoji variation selectors and keycaps stay whole", () => {
		expect(words("abc‼️def")).toEqual(["abc", "‼️", "def"]);
		expect(words("1️⃣ x")).toEqual(["1️⃣", "x"]);
		expect(words("a👨‍👩‍👧b 🇺🇸 x")).toEqual(["a", "👨‍👩‍👧", "b", "🇺🇸", "x"]);
		expect(words("#️⃣ x")).toEqual(["#️⃣", "x"]);
		expect(words("a © b ™ c")).toEqual(["a", "b", "c"]);
	});

	it("splits adjacent keycaps into one word each", () => {
		expect(words("Room 1️⃣2️⃣")).toEqual(["Room", "1️⃣", "2️⃣"]);
		expect(words("1️⃣2️⃣3️⃣")).toEqual(["1️⃣", "2️⃣", "3️⃣"]);
		expect(words("11️⃣")).toEqual(["1", "1️⃣"]);
		expect(words("2️⃣nd place")).toEqual(["2️⃣", "nd", "place"]);
		expect(words("#️⃣#️⃣")).toEqual(["#️⃣", "#️⃣"]);
	});

	it("splits words at bidi controls", () => {
		expect(words("user\u202Eadmin")).toEqual(["user", "admin"]);
		expect(words("a\u2066b\u2069c")).toEqual(["a", "b", "c"]);
		expect(words("a\u200Fb")).toEqual(["a", "b"]);
	});

	it("splits at Unicode case boundaries", () => {
		expect(words("grandŒil")).toEqual(["grand", "Œil"]);
		expect(words("fooŁódź")).toEqual(["foo", "Łódź"]);
		expect(words("ПриветМир")).toEqual(["Привет", "Мир"]);
		expect(words("ΑλφαΒήτα")).toEqual(["Αλφα", "Βήτα"]);
		expect(words("fooBéta")).toEqual(["foo", "Béta"]);
		expect(words("café bar")).toEqual(["café", "bar"]);
		expect(words("שלוםWorld")).toEqual(["שלום", "World"]);
		expect(words("مرحباWorld")).toEqual(["مرحبا", "World"]);
		expect(words("HTMLParser\u00E9")).toEqual(["HTML", "Parser\u00E9"]);
	});

	it("ordinals stay one word", () => {
		expect(words("11th 12th 13th 21st 1st")).toEqual([
			"11th",
			"12th",
			"13th",
			"21st",
			"1st",
		]);
		expect(words("1stPlace")).toEqual(["1st", "Place"]);
		expect(words("5thx")).toEqual(["5", "thx"]);
		expect(words("1STX")).toEqual(["1", "STX"]);
		expect(words("1stX")).toEqual(["1st", "X"]);
		expect(words("2ab")).toEqual(["2", "ab"]);
		expect(words("١st")).toEqual(["١st"]);
		expect(words("١stPlace")).toEqual(["١st", "Place"]);
		expect(words("١thX")).toEqual(["١th", "X"]);
		expect(words("١THx")).toEqual(["١", "T", "Hx"]);
		expect(words("٢a")).toEqual(["٢", "a"]);
		expect(words("٢st\u0301")).toEqual(["٢st\u0301"]);
		expect(words("11th\u00E9")).toEqual(["11", "th\u00E9"]);
		expect(words("5thx\u00E9")).toEqual(["5", "thx\u00E9"]);
	});

	it("plural acronyms stay one word", () => {
		expect(words("IDs APIs XMLs URLs")).toEqual([
			"IDs",
			"APIs",
			"XMLs",
			"URLs",
		]);
		expect(words("XMLHttpRequest")).toEqual(["XML", "Http", "Request"]);
		expect(words("APIsFoo")).toEqual(["APIs", "Foo"]);
		expect(words("APIsfoo")).toEqual(["AP", "Isfoo"]);
		expect(words("føoAPIs")).toEqual(["føo", "APIs"]);
		expect(words("føoAPIs2")).toEqual(["føo", "APIs", "2"]);
		expect(words("føoAPIsFoo")).toEqual(["føo", "APIs", "Foo"]);
		expect(words("APIs\u0391")).toEqual(["APIs", "\u0391"]);
		expect(words("XML\u00CDs")).toEqual(["XML\u00CDs"]);
	});

	it("keeps a mid-word apostrophe and drops one at a word edge", () => {
		expect(words("don't stop")).toEqual(["don't", "stop"]);
		expect(words("don\u2019t")).toEqual(["don\u2019t"]);
		expect(words("é\u20192")).toEqual(["é", "2"]);
	});

	it("keeps marks, joiners and words of other scripts whole", () => {
		expect(words("foo2bar\u00E9")).toEqual(["foo", "2", "bar\u00E9"]);
		expect(words("foo\u00B7bar")).toEqual(["foo", "bar"]);
		expect(words("équipement.classe")).toEqual(["équipement", "classe"]);
		expect(words("ǅungla ǈubav")).toEqual(["ǅungla", "ǈubav"]);
		expect(words("٣٤ x")).toEqual(["٣٤", "x"]);
		expect(words("co\u00ADoperate")).toEqual(["co\u00ADoperate"]);
		expect(words("می\u200Cخواهم")).toStrictEqual(["می\u200Cخواهم"]);
		expect(words("東久留米市").join("")).toBe("東久留米市");
	});

	it("words treats a null pattern as no pattern", () => {
		expect(words("a null b", null)).toEqual(["a", "null", "b"]);
	});

	it("keeps a run of emoji modifiers together", () => {
		expect(words("🏻🏻")).toEqual(["🏻🏻"]);
	});

	it("words drops an apostrophe stranded by a camel boundary", () => {
		expect(words("O'Neil")).toEqual(["O", "Neil"]);
		expect(words("don'T")).toEqual(["don", "T"]);
		expect(words("O’Neil")).toEqual(["O", "Neil"]);
		expect(words("O'Neilé")).toEqual(["O", "Neilé"]);
	});

	it("words keeps letters and numbers the segmenter calls non-word-like", () => {
		expect(words("CO₂")).toEqual(["CO", "₂"]);
		expect(words("H₂O")).toEqual(["H", "₂", "O"]);
		expect(words("①②")).toEqual(["①", "②"]);
		expect(words("½ cup")).toEqual(["½", "cup"]);
		expect(words("a 々")).toEqual(["a", "々"]);
	});

	it("words splits a word from an emoji glued on by ZWJ", () => {
		expect(words("hello‍😀 world")).toEqual(["hello", "😀", "world"]);
		expect(words("42‍😀")).toEqual(["42", "😀"]);
		expect(words("foo‍🎉bar baz")).toEqual(["foo", "🎉", "bar", "baz"]);
	});

	it("keeps every whole match of a pattern, global or not", () => {
		expect(words("fred, barney, & pebbles", /[^, ]+/g)).toEqual([
			"fred",
			"barney",
			"&",
			"pebbles",
		]);
		expect(words("a1b22", /\d+/)).toEqual(["1", "22"]);
		expect(words("ab", /(a)(b)/)).toEqual(["ab"]);
		expect(words("abc", /x/)).toEqual([]);
	});

	it("throws a TypeError for a pattern that is not a RegExp", () => {
		const untypedWords = words as (s: unknown, pattern?: unknown) => string[];
		expect(() => ["fooBar"].map(untypedWords)).toThrow(
			new TypeError("words expects pattern to be a RegExp"),
		);
		expect(() => untypedWords("a,b", ",")).toThrow(TypeError);
	});

	it("reads null and undefined as empty and other values through String", () => {
		expect(words(null)).toEqual([]);
		expect(words(undefined)).toEqual([]);
		expect(words(123)).toEqual(["123"]);
	});

	it("keeps internal apostrophes and splits adjacent emoji", () => {
		expect(words("a'a' A'SA'S")).toEqual(["a'a", "A'SA'S"]);
		expect(words("👨‍👩‍👧👨‍👩‍👧")).toEqual(["👨‍👩‍👧", "👨‍👩‍👧"]);
	});
});

describe("case converters", () => {
	it("capitalize leaves only the first code point in upper case", () => {
		expect(capitalize("test")).toBe("Test");
		expect(capitalize("FRED")).toBe("Fred");
		expect(capitalize("𐐨ABC")).toBe("𐐀abc");
		expect(capitalize("")).toBe("");
	});

	it("camelCase joins words in camel case", () => {
		expect(camelCase("equipment class name")).toBe("equipmentClassName");
		expect(camelCase("Equipment Class Name")).toBe("equipmentClassName");
		expect(camelCase("")).toBe("");
	});

	it("pascalCase joins words in Pascal case", () => {
		expect(pascalCase("equipment class name")).toBe("EquipmentClassName");
		expect(pascalCase("Equipment Class Name")).toBe("EquipmentClassName");
	});

	it("snakeCase joins lowercased words with _", () => {
		expect(snakeCase("equipment class name")).toBe("equipment_class_name");
		expect(snakeCase("Equipment Class Name")).toBe("equipment_class_name");
		expect(snakeCase("XMLHttpRequest")).toBe("xml_http_request");
	});

	it("kebabCase joins lowercased words with -", () => {
		expect(kebabCase("equipment class name")).toBe("equipment-class-name");
		expect(kebabCase("Equipment Class Name")).toBe("equipment-class-name");
		expect(kebabCase("--foo-bar--")).toBe("foo-bar");
	});

	it("capitalize applies Unicode titlecase to the first code point", () => {
		expect(capitalize("ǆemal")).toBe("ǅemal");
		expect(capitalize("ǳ")).toBe("ǲ");
		expect(capitalize("Ǳ")).toBe("ǲ");
		expect(capitalize("ǲ")).toBe("ǲ");
		expect(capitalize("ǅemal")).toBe("ǅemal");
		expect(capitalize("ǈ")).toBe("ǈ");
		expect(capitalize("ǋ")).toBe("ǋ");
		expect(capitalize("საქართველო")).toBe("საქართველო");
		expect(capitalize("ᾳb")).toBe("ᾼb");
		expect(capitalize("ᾀ")).toBe("ᾈ");
		expect(capitalize("ᾧ")).toBe("ᾯ");
		expect(capitalize("ᾲ")).toBe("Ὰͅ");
		expect(capitalize("ŉb")).toBe("ʼNb");
		expect(capitalize("ᾈ")).toBe("ᾈ");
		expect(capitalize("ßa")).toBe("Ssa");
	});

	it("converters lowercase a final sigma in context", () => {
		expect(capitalize("ΑΣ")).toBe("Ας");
		expect(pascalCase("ΑΣ")).toBe("Ας");
	});

	it("converters keep a dotted capital I as one letter", () => {
		expect(capitalize("\u0130stanbul")).toBe("\u0130stanbul");
		expect(pascalCase("\u0130zmir")).toBe("\u0130zmir");
	});

	it("capitalizes Turkish text with default case mappings", () => {
		expect(capitalize("KIŞ")).toBe("Kiş");
		expect(capitalize("istanbul")).toBe("Istanbul");
		expect(capitalize("I\u0307x")).toBe("I\u0307x");
	});

	it("converters keep accents", () => {
		expect(pascalCase("føo bar")).toBe("FøoBar");
	});

	it("startCase capitalizes each word and keeps the rest", () => {
		expect(startCase("--foo-bar--")).toBe("Foo Bar");
		expect(startCase("fooBar")).toBe("Foo Bar");
		expect(startCase("__FOO_BAR__")).toBe("FOO BAR");
		expect(startCase("don't stop")).toBe("Dont Stop");
		expect(startCase("")).toBe("");
	});
});

describe("deburr", () => {
	it("deburr folds Latin letters and preserves other text", () => {
		const marks = "\u0301".repeat(30);
		const cases = [
			["", ""],
			["Déjà vu Ægir Ødin Œuvre Straße", "Deja vu AEgir Odin OEuvre Strasse"],
			[
				"ÆÐØÞßæðøþĐđĦħıĲĳĸĿŀŁłŉŊŋŒœŦŧſẞ",
				"AEDOTHssaedothDdHhiIJijqLlLl'nNnOEoeTtsSS",
			],
			["1\u0301 3️⃣ a\uFE0F\u0301", "1 3️⃣ a\uFE0F"],
			["いろは й ά が हिन्दी", "いろは й ά が हिन्दी"],
			[`a${"\u0316\u0301".repeat(2)}b`, "ab"],
			[
				`ก${"\u0344".repeat(30)}`.repeat(2),
				`ก${"\u0308\u0301".repeat(30)}`.repeat(2),
			],
			[`a${marks}\u0301 ก${marks} ก${marks}\u0301`, `a ก${marks} ก${marks}`],
		] as const;
		for (const [input, expected] of cases) {
			expect.soft(deburr(input), input).toBe(expected);
		}
		expect(words(deburr("1\uFE0F\u20E3 x"))).toEqual(["1\uFE0F\u20E3", "x"]);
	});
});

describe("slugify", () => {
	it("slugify generates URL slugs with optional case preservation", () => {
		const cases: ReadonlyArray<
			readonly [string, SlugifyOptions | undefined, string]
		> = [
			["", undefined, ""],
			["-- 🗼 --", undefined, ""],
			["equipment_class_name", undefined, "equipment-class-name"],
			[
				"  \u0301Café__l’été  \u2014  हिन्दी ٣! ",
				undefined,
				"cafe-lete-हिन्दी-٣",
			],
			["Ægir og Ødin", {}, "aegir-og-odin"],
			[
				"Antoine de Saint-Exupéry Ægir Йога がぎ",
				{ lower: false },
				"Antoine-de-Saint-Exupery-AEgir-Йога-がぎ",
			],
			["ΑΣ ΟΔΟΣ", { lower: true }, "ας-οδος"],
			["สวัสดี ครับ தமிழ்", undefined, "สวัสดี-ครับ-தமிழ்"],
			[
				"Co\u00ADoperate می\u200Cخواهم admin\u3164 \u3164",
				undefined,
				"cooperate-میخواهم-admin",
			],
			["हिन्दी's rock 'n' roll", undefined, "हिन्दीs-rock-n-roll"],
			[
				`STRAẞE Й\u034Fога a: \u0301: b ก${"\u0301".repeat(31)}`,
				undefined,
				`strasse-йога-a-b-ก${"\u0301".repeat(30)}`,
			],
			["foo: \u0301bar a\u2014\u2014b", undefined, "foo-bar-a-b"],
		];
		for (const [input, options, expected] of cases) {
			expect.soft(slugify(input, options), input).toBe(expected);
		}
		expect(kebabCase("हिन्दी's")).toBe("हिन्दीs");
	});
});

const publishedAt = new Date("2026-12-14T12:00:00Z");
const reference = {
	[Symbol.toPrimitive]: (hint: string) => (hint === "string" ? "SKU42" : 42),
};
const coercionCases: ReadonlyArray<
	readonly [label: string, input: unknown, text: string]
> = [
	["undefined", undefined, ""],
	["null", null, ""],
	["boolean", false, "false"],
	["finite number", -12.5, "-12.5"],
	["negative zero", -0, "0"],
	["bigint", 9007199254740993n, "9007199254740993"],
	["plain record", { title: "SKU" }, "[object Object]"],
	[
		"class instance",
		new URL("https://example.com/sku"),
		"https://example.com/sku",
	],
	["string coercion hint", reference, "SKU42"],
	["dense array", ["New", "SKU"], "New,SKU"],
	["typed array", Uint8Array.of(12, 34), "12,34"],
	["date", publishedAt, String(publishedAt)],
	["regexp", /sku/i, "/sku/i"],
];

describe("string input coercion", () => {
	for (const convert of [
		capitalize,
		camelCase,
		pascalCase,
		snakeCase,
		kebabCase,
		startCase,
		deburr,
		slugify,
	]) {
		it(`${convert.name} reads null and undefined as empty and other values through String`, () => {
			for (const [label, input, text] of coercionCases) {
				expect.soft(convert(input), label).toBe(convert(text));
			}
		});
	}
});

describe("truncate", () => {
	it("preserves RangeError for nonnumeric lengths and defaults nullish lengths", () => {
		expect(() => truncate("abc", { length: "2" as never })).toThrow(RangeError);
		expect(truncate("abc", { length: null as never })).toBe("abc");
	});

	it("keeps a string that fits", () => {
		expect(truncate("hi-diddly-ho")).toBe("hi-diddly-ho");
		expect(truncate("abcd", { length: 4, omission: "\u2026" })).toBe("abcd");
	});

	it("cuts to length graphemes, omission included, as lodash does", () => {
		expect(truncate("hi-diddly-ho there, neighborino")).toBe(
			"hi-diddly-ho there, neighbo...",
		);
		expect(truncate("hi-diddly-ho there, neighborino", { length: 24 })).toBe(
			"hi-diddly-ho there, n...",
		);
		expect(
			truncate("hi-diddly-ho there, neighborino", { omission: " [...]" }),
		).toBe("hi-diddly-ho there, neig [...]");
		expect(truncate("abcdef", { length: 2 })).toBe("...");
		expect(truncate("abcdef", { length: 0, omission: "" })).toBe("");
	});

	it("counts CRLF and combining marks at the cut or in the omission", () => {
		expect(truncate("a\r\nbc", { length: 3, omission: "" })).toBe("a\r\nb");
		expect(truncate("abcde", { length: 3, omission: "\r\n" })).toBe("ab\r\n");
		expect(truncate("abc\u0301", { length: 3 })).toBe("abc\u0301");
		expect(truncate("abcde", { length: 3, omission: "e\u0301" })).toBe(
			"abe\u0301",
		);
	});

	it("never splits a grapheme", () => {
		const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
		expect(truncate(family.repeat(3), { length: 2, omission: "" })).toBe(
			family.repeat(2),
		);
		expect(truncate("e\u0301e\u0301e\u0301", { length: 2, omission: "" })).toBe(
			"e\u0301e\u0301",
		);
		expect(truncate(`abc${family}`, { length: 3, omission: "\u2026" })).toBe(
			"ab\u2026",
		);
		expect(truncate("\u{1F1EF}\u{1F1F5}xy", { length: 2, omission: "." })).toBe(
			"\u{1F1EF}\u{1F1F5}.",
		);
	});

	it("refuses a length that is not a non-negative integer", () => {
		for (const length of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(() => truncate("abc", { length })).toThrow(RangeError);
		}
	});

	it("reads null and undefined as empty", () => {
		expect(truncate(null)).toBe("");
		expect(truncate(undefined, { length: 0 })).toBe("");
	});

	it("keeps the whole omission when it exceeds the requested length", () => {
		expect(truncate("界界", { length: 1, omission: "éé" })).toBe("éé");
	});
});

const converters = [camelCase, pascalCase, snakeCase, kebabCase, startCase];
const astronaut = "👩🏿‍🚀";
const family = "👨‍👩‍👧‍👦";
const unmodifiedAstronaut = "👩‍🚀";
const combinedEmojiTokens = [
	astronaut,
	family,
	family,
	astronaut,
	unmodifiedAstronaut,
	family,
] as const;
const identifierCases = [
	["empty", "", "", "", "", "", ""],
	["only separators", " ._- ", "", "", "", "", ""],
	[
		"acronym, camel humps and version digits",
		"--XMLHttpRequest_v2.0--",
		"xmlHttpRequestV20",
		"XmlHttpRequestV20",
		"xml_http_request_v_2_0",
		"xml-http-request-v-2-0",
		"XML Http Request V 2 0",
	],
	[
		"plural acronyms and true and false ordinal suffixes",
		"APIsFoo ID3 1stPlace 2NDPlace 3rdparty",
		"apisFooId31stPlace2ndPlace3Rdparty",
		"ApisFooId31stPlace2ndPlace3Rdparty",
		"apis_foo_id_3_1st_place_2nd_place_3_rdparty",
		"apis-foo-id-3-1st-place-2nd-place-3-rdparty",
		"APIs Foo ID 3 1st Place 2ND Place 3 Rdparty",
	],
	[
		"straight, curly and surrounding apostrophes",
		"Don't l’été rock 'n' roll हिन्दी's",
		"dontLétéRockNRollहिन्दीs",
		"DontLétéRockNRollहिन्दीs",
		"dont_lété_rock_n_roll_हिन्दीs",
		"dont-lété-rock-n-roll-हिन्दीs",
		"Dont Lété Rock N Roll हिन्दीs",
	],
	[
		"astral initial, digraph, dotted I and final sigma",
		"𐐨abc ǆemal İZMİR ΑΣ",
		"𐐨abcǄemalİzmi\u0307rΑς",
		"𐐀abcǄemalİzmi\u0307rΑς",
		"𐐨abc_ǆemal_i\u0307zmi\u0307r_ας",
		"𐐨abc-ǆemal-i\u0307zmi\u0307r-ας",
		"𐐀abc Ǆemal İZMİR ΑΣ",
	],
	[
		"combining mark at a Unicode acronym boundary and marked plural acronym",
		"HTTPS\u0301erver APIs\u0301foo",
		"httpS\u0301erverApIs\u0301foo",
		"HttpS\u0301erverApIs\u0301foo",
		"http_s\u0301erver_ap_is\u0301foo",
		"http-s\u0301erver-ap-is\u0301foo",
		"HTTP S\u0301erver AP Is\u0301foo",
	],
	[
		"bidi control",
		"user\u202Eadmin",
		"userAdmin",
		"UserAdmin",
		"user_admin",
		"user-admin",
		"User Admin",
	],
	[
		"adjacent keycaps and emoji beside letters",
		"Room 1️⃣2️⃣abc‼️def",
		"room1️⃣2️⃣Abc‼️Def",
		"Room1️⃣2️⃣Abc‼️Def",
		"room_1️⃣_2️⃣_abc_‼️_def",
		"room-1️⃣-2️⃣-abc-‼️-def",
		"Room 1️⃣ 2️⃣ Abc ‼️ Def",
	],
	[
		"modifier run between letters and complete modified emoji",
		"a🏻🏿b 👍🏿",
		"a🏻🏿B👍🏿",
		"A🏻🏿B👍🏿",
		"a_🏻🏿_b_👍🏿",
		"a-🏻🏿-b-👍🏿",
		"A 🏻🏿 B 👍🏿",
	],
	[
		"word joined to a combined emoji followed by an unattached modifier run",
		"A\u0301\u200D👩🏿‍🚀\u0301🏻🏿",
		"a\u0301👩🏿‍🚀🏻🏿",
		"A\u0301👩🏿‍🚀🏻🏿",
		"a\u0301_👩🏿‍🚀_🏻🏿",
		"a\u0301-👩🏿‍🚀-🏻🏿",
		"A\u0301 👩🏿‍🚀 🏻🏿",
	],
	[
		"combined non-RGI emoji runs",
		`${astronaut}\u200D${family} ${family}\u200D${astronaut} ${unmodifiedAstronaut}\u200D${family}`,
		combinedEmojiTokens.join(""),
		combinedEmojiTokens.join(""),
		combinedEmojiTokens.join("_"),
		combinedEmojiTokens.join("-"),
		combinedEmojiTokens.join(" "),
	],
	[
		"text presentation with an unattached modifier",
		"a 😀\uFE0E🏻\uFE0E 👩\uFE0E\u200D🚀b",
		"a🏻🚀B",
		"A🏻🚀B",
		"a_🏻_🚀_b",
		"a-🏻-🚀-b",
		"A 🏻 🚀 B",
	],
	[
		"modifier run between letters ignores a text presentation selector",
		"a🏻︎b",
		"a🏻B",
		"A🏻B",
		"a_🏻_b",
		"a-🏻-b",
		"A 🏻 B",
	],
	[
		"joiner before an unattached modifier stays in the preceding word",
		"a‍🏿b",
		"a‍🏿B",
		"A‍🏿B",
		"a‍_🏿_b",
		"a‍-🏿-b",
		"A‍ 🏿 B",
	],
] as const;

describe("case converters", () => {
	for (const [column, convert] of converters.entries()) {
		it(`${convert.name} converts identifiers`, () => {
			for (const [label, input, ...expected] of identifierCases) {
				expect.soft(convert(input), label).toBe(expected[column]);
			}
		});
	}
});

describe("locale independence", () => {
	it("case helpers use default Unicode case mappings, not the host locale", () => {
		const turkish = "\u0131stanbul \u0130ZM\u0130R I";
		expect(camelCase(turkish)).toBe("\u0131stanbul\u0130zmi\u0307rI");
		expect(snakeCase(turkish)).toBe("\u0131stanbul_i\u0307zmi\u0307r_i");
		expect(capitalize("istanbul")).toBe("Istanbul");
		expect(words("\u0131stanbul \u0130ZM\u0130R")).toEqual([
			"\u0131stanbul",
			"\u0130ZM\u0130R",
		]);
	});
});
