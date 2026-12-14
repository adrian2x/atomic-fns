import { Buffer } from "node:buffer";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
	camelCase,
	deburr,
	kebabCase,
	pascalCase,
	type SlugifyOptions,
	slugify,
	snakeCase,
	startCase,
} from "../src/string/index.ts";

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
] as const;

for (const [column, convert] of converters.entries()) {
	it(`${convert.name} converts identifiers`, () => {
		for (const [label, input, ...expected] of identifierCases) {
			expect.soft(convert(input), label).toBe(expected[column]);
		}
	});
}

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
	["NaN", NaN, "NaN"],
	["infinity", Infinity, "Infinity"],
	["bigint", 9007199254740993n, "9007199254740993"],
	["symbol", Symbol("Field ID"), "Symbol(Field ID)"],
	["plain record", { title: "SKU" }, "[object Object]"],
	[
		"class instance",
		new URL("https://example.com/sku"),
		"https://example.com/sku",
	],
	["string coercion hint", reference, "SKU42"],
	["dense array", ["New", "SKU"], "New,SKU"],
	["sparse array", Object.assign(new Array<string>(2), { 1: "SKU" }), ",SKU"],
	["empty array", [], ""],
	["typed array", Uint8Array.of(12, 34), "12,34"],
	["buffer", Buffer.from("Café"), "Café"],
	["map", new Map([["sku", 42]]), "[object Map]"],
	["set", new Set(["SKU"]), "[object Set]"],
	["date", publishedAt, String(publishedAt)],
	["regexp", /sku/i, "/sku/i"],
	["function", Number, String(Number)],
	["iterator", [42].values(), "[object Array Iterator]"],
	["promise", Promise.resolve("SKU"), "[object Promise]"],
];

describe("string input coercion", () => {
	for (const convert of [...converters, deburr, slugify]) {
		it(`${convert.name} uses text input`, () => {
			for (const [label, input, text] of coercionCases) {
				expect.soft(convert(input), label).toBe(convert(text));
			}
			expect(() => convert(Object.create(null))).toThrow(TypeError);
		});
	}
});

it("deburr folds Latin letters and preserves other text", () => {
	const marks = "\u0301".repeat(30);
	const cases = [
		["", ""],
		["Déjà vu Ægir Ødin Œuvre Straße", "Deja vu AEgir Odin OEuvre Strasse"],
		["1\u0301 3️⃣ a\uFE0F\u0301", "1 3️⃣ a\uFE0F"],
		["いろは й ά が हिन्दी", "いろは й ά が हिन्दी"],
		[
			`ก${"\u0344".repeat(30)}`.repeat(2),
			`ก${"\u0308\u0301".repeat(30)}`.repeat(2),
		],
		[`a${marks}\u0301 ก${marks} ก${marks}\u0301`, `a ก${marks} ก${marks}`],
	] as const;
	for (const [input, expected] of cases) {
		expect.soft(deburr(input), input).toBe(expected);
	}
});

it("slugify generates URL slugs with optional case preservation", () => {
	expectTypeOf<SlugifyOptions>().toEqualTypeOf<{ lower?: boolean }>();

	const cases: ReadonlyArray<
		readonly [string, SlugifyOptions | undefined, string]
	> = [
		["", undefined, ""],
		["-- 🗼 --", undefined, ""],
		["  \u0301Café__l’été  \u2014  हिन्दी ٣! ", undefined, "cafe-lete-हिन्दी-٣"],
		["Ægir og Ødin", {}, "aegir-og-odin"],
		["Ægir og Ødin Йога がぎ", { lower: false }, "AEgir-og-Odin-Йога-がぎ"],
		["ΑΣ ΟΔΟΣ", { lower: true }, "ας-οδος"],
		[
			"Co\u00ADoperate می\u200Cخواهم admin\u3164",
			undefined,
			"cooperate-میخواهم-admin",
		],
		["हिन्दी's rock 'n' roll", undefined, "हिन्दीs-rock-n-roll"],
		[
			`STRAẞE й\u034Fога a: \u0301: b ก${"\u0301".repeat(100)}`,
			undefined,
			`strasse-йога-a-b-ก${"\u0301".repeat(30)}`,
		],
		["foo: \u0301bar", undefined, "foo-bar"],
	];
	for (const [input, options, expected] of cases) {
		expect.soft(slugify(input, options), input).toBe(expected);
	}

	expect(slugify(`a${"\u2014".repeat(5e6)}b`)).toBe("a-b");
});
