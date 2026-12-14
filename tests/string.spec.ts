import { describe, expect, it } from "vitest";
import {
	camelCase,
	deburr,
	kebabCase,
	pascalCase,
	slugify,
	snakeCase,
	startCase,
} from "../src/string/index.ts";

describe("case converters", () => {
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

	it("pascalCase lowercases a final sigma in context", () => {
		expect(pascalCase("ΑΣ")).toBe("Ας");
	});

	it("pascalCase keeps a dotted capital I as one letter", () => {
		expect(pascalCase("\u0130zmir")).toBe("\u0130zmir");
	});

	it("pascalCase and startCase uppercase an astral first code point", () => {
		expect(pascalCase("𐐨abc")).toBe("𐐀abc");
		expect(startCase("𐐨abc")).toBe("𐐀abc");
	});

	it("pascalCase and startCase uppercase a digraph rather than titlecasing it", () => {
		expect(pascalCase("ǆemal")).toBe("Ǆemal");
		expect(startCase("ǆemal")).toBe("Ǆemal");
	});

	it("converters drop apostrophes", () => {
		expect(camelCase("don't stop")).toBe("dontStop");
		expect(camelCase("don\u2019t stop")).toBe("dontStop");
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

	it.each([
		["HTTPServer 1stPlace 2xx", "HTTP Server 1st Place 2 Xx"],
		["APIsFoo", "APIs Foo"],
		["abc‼️def Room 1️⃣2️⃣", "Abc ‼️ Def Room 1️⃣ 2️⃣"],
		["user\u202Eadmin", "User Admin"],
	] as const)(
		"startCase splits %s at identifier boundaries",
		(input, expected) => {
			expect(startCase(input)).toBe(expected);
		},
	);

	it("converters read null and undefined as empty and other values through String", () => {
		expect(camelCase(undefined)).toBe("");
		expect(kebabCase(true)).toBe("true");
		expect(startCase(null)).toBe("");
	});
});

describe("deburr", () => {
	it("deburr folds Latin letters and keeps other scripts", () => {
		expect(deburr("Antoine de Saint-Exupéry")).toBe("Antoine de Saint-Exupery");
		expect(deburr("й")).toBe("й");
		expect(deburr("が")).toBe("が");
		expect(deburr("a\u0301")).toBe("a");
		expect(deburr("\u03AC")).toBe("\u03AC");
	});

	it("deburr applies the CLDR Latin-ASCII letter folds", () => {
		expect(deburr("ÆÐØÞßæðøþĐđĦħıĲĳĸĿŀŁłŉŊŋŒœŦŧſẞ")).toBe(
			"AEDOTHssaedothDdHhiIJijqLlLl'nNnOEoeTtsSS",
		);
		expect(deburr("1\u0301")).toBe("1");
		expect(slugify("STRA\u1E9EE")).toBe(slugify("Straße"));
	});

	it("deburr keeps variation selectors, so a keycap stays an emoji", () => {
		expect(deburr("1\uFE0F\u20E3")).toBe("1\uFE0F\u20E3");
		expect(deburr("Top 3\uFE0F\u20E3 cafés")).toBe("Top 3\uFE0F\u20E3 cafes");
		expect(deburr("a\uFE0F\u0301")).toBe("a\uFE0F");
	});

	it("deburr cuts a mark run to 30, so normalize stays linear", () => {
		const marks = (n: number): string => "́".repeat(n);
		expect(deburr(`ก${marks(100)}`)).toBe(`ก${marks(30)}`);
		expect(deburr(`ก${marks(30)}x`)).toBe(`ก${marks(30)}x`);
		expect(deburr(`a${"̖́".repeat(50)}b`)).toBe("ab");
		expect(slugify(`ก${marks(100)}`)).toBe(`ก${marks(30)}`);
	});

	it("deburr preserves normalized marks after another script", () => {
		expect(deburr(`ก${"\u0344".repeat(30)}`.repeat(2))).toBe(
			`ก${"\u0308\u0301".repeat(30)}`.repeat(2),
		);
		expect(deburr(`ก${"\u0301".repeat(31)}`.repeat(2))).toBe(
			`ก${"\u0301".repeat(30)}`.repeat(2),
		);
	});
});

describe("slugify", () => {
	it("slugify lowercases and keeps Unicode letters after removing marks", () => {
		expect(slugify("equipment_class_name")).toBe("equipment-class-name");
		expect(slugify("Equipment Class Name")).toBe("equipment-class-name");
		expect(slugify("Antoine de Saint-Exupéry")).toBe(
			"antoine-de-saint-exupery",
		);
		expect(slugify("Ægir og Ødin")).toBe("aegir-og-odin");
		expect(slugify("がぎ")).toBe("がぎ");
		expect(slugify("Йога")).toBe("йога");
		expect(slugify("")).toBe("");
	});

	it("slugify keeps the case with lower: false", () => {
		expect(slugify("Antoine de Saint-Exupéry", { lower: false })).toBe(
			"Antoine-de-Saint-Exupery",
		);
		expect(slugify("Ægir og Ødin", { lower: false })).toBe("AEgir-og-Odin");
		expect(slugify("Йога", { lower: false })).toBe("Йога");
		expect(slugify("ΑΣ ΟΔΟΣ")).toBe("ας-οδος");
	});

	it("slugify keeps non-Latin marks inside words", () => {
		expect(slugify("हिन्दी")).toBe("हिन्दी");
		expect(slugify("สวัสดี ครับ")).toBe("สวัสดี-ครับ");
		expect(slugify("தமிழ்")).toBe("தமிழ்");
	});

	it("slugify drops apostrophes inside words, as kebabCase does", () => {
		expect(slugify("don't stop")).toBe("dont-stop");
		expect(slugify("l\u2019\u00e9t\u00e9")).toBe("lete");
		expect(slugify("rock 'n' roll")).toBe("rock-n-roll");
		expect(slugify("हिन्दी's")).toBe("हिन्दीs");
		expect(kebabCase("हिन्दी's")).toBe("हिन्दीs");
	});

	it("slugify drops default-ignorable code points", () => {
		expect(slugify("\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645")).toBe(
			"\u0645\u06CC\u062E\u0648\u0627\u0647\u0645",
		);
		expect(slugify("co\u00ADoperate")).toBe("cooperate");
		expect(slugify("admin\u3164")).toBe("admin");
		expect(slugify("\u3164")).toBe("");
		expect(slugify("\u0439\u034F\u043E\u0433\u0430")).toBe(
			"\u0439\u043E\u0433\u0430",
		);
	});

	it("slugify drops a mark that has no letter to sit on", () => {
		expect(slugify("\u0301a")).toBe("a");
		expect(slugify("foo: \u0301bar")).toBe("foo-bar");
		expect(slugify("a: \u0301: b")).toBe("a-b");
	});

	it("slugify takes a long two-byte run past the regexp backtrack stack", () => {
		expect(slugify("\u2014".repeat(5e6))).toBe("");
		expect(slugify(`a${"\u2014".repeat(5e6)}b`)).toBe("a-b");
	});

	it("deburr and slugify read null and undefined as empty and other values through String", () => {
		expect(deburr(null)).toBe("");
		expect(deburr(123)).toBe("123");
		expect(slugify(0)).toBe("0");
		expect(slugify(undefined)).toBe("");
	});
});
