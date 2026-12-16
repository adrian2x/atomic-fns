import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const apis = [
	"camelCase",
	"pascalCase",
	"snakeCase",
	"kebabCase",
	"startCase",
	"deburr",
	"slugify",
];

function phrase(input, camel, pascal, lowerWords, start, folded, slug) {
	return {
		input,
		expected: {
			camelCase: camel,
			pascalCase: pascal,
			snakeCase: lowerWords.replaceAll(" ", "_"),
			kebabCase: lowerWords.replaceAll(" ", "-"),
			startCase: start,
			deburr: folded,
			slugify: slug,
		},
	};
}

const fixtures = {
	empty: [phrase("", "", "", "", "", "", "")],
	ascii: [
		phrase(
			"fooBar",
			"fooBar",
			"FooBar",
			"foo bar",
			"Foo Bar",
			"fooBar",
			"fooBar",
		),
		phrase(
			"--item_id--",
			"itemId",
			"ItemId",
			"item id",
			"Item Id",
			"--item_id--",
			"item-id",
		),
		phrase("user2", "user2", "User2", "user 2", "User 2", "user2", "user2"),
	],
	acronyms: [
		phrase(
			"XMLHttpRequest",
			"xmlHttpRequest",
			"XmlHttpRequest",
			"xml http request",
			"XML Http Request",
			"XMLHttpRequest",
			"XMLHttpRequest",
		),
		phrase(
			"HTTP2Server",
			"http2Server",
			"Http2Server",
			"http 2 server",
			"HTTP 2 Server",
			"HTTP2Server",
			"HTTP2Server",
		),
	],
	pluralAcronym: [
		phrase(
			"APIsFoo",
			"apisFoo",
			"ApisFoo",
			"apis foo",
			"APIs Foo",
			"APIsFoo",
			"APIsFoo",
		),
	],
	coerceArray: [
		phrase(
			["New", "SKU"],
			"newSku",
			"NewSku",
			"new sku",
			"New SKU",
			"New,SKU",
			"New-SKU",
		),
	],
	coerceNullish: [
		phrase(null, "", "", "", "", "", ""),
		phrase(undefined, "", "", "", "", "", ""),
	],
	coerceObject: [
		phrase(
			{ sku: "New" },
			"objectObject",
			"ObjectObject",
			"object object",
			"Object Object",
			"[object Object]",
			"object-Object",
		),
	],
	mixed: [
		phrase(
			"iPhone 11th",
			"iPhone11th",
			"IPhone11th",
			"i phone 11th",
			"I Phone 11th",
			"iPhone 11th",
			"iPhone-11th",
		),
		phrase(
			"Don't Stop",
			"dontStop",
			"DontStop",
			"dont stop",
			"Dont Stop",
			"Don't Stop",
			"Dont-Stop",
		),
		phrase(
			"fooBar_bAZ",
			"fooBarBAz",
			"FooBarBAz",
			"foo bar b az",
			"Foo Bar B AZ",
			"fooBar_bAZ",
			"fooBar-bAZ",
		),
	],
	accents: [
		phrase(
			"Crème Brûlée",
			"crèmeBrûlée",
			"CrèmeBrûlée",
			"crème brûlée",
			"Crème Brûlée",
			"Creme Brulee",
			"Creme-Brulee",
		),
		phrase(
			"Ægir Ødin",
			"ægirØdin",
			"ÆgirØdin",
			"ægir ødin",
			"Ægir Ødin",
			"AEgir Odin",
			"AEgir-Odin",
		),
		phrase(
			"Œuvre Straße",
			"œuvreStraße",
			"ŒuvreStraße",
			"œuvre straße",
			"Œuvre Straße",
			"OEuvre Strasse",
			"OEuvre-Strasse",
		),
		phrase(
			"Cafe\u0301 menu",
			"cafe\u0301Menu",
			"Cafe\u0301Menu",
			"cafe\u0301 menu",
			"Cafe\u0301 Menu",
			"Cafe menu",
			"Cafe-menu",
		),
	],
	cjk: [
		phrase(
			"東京 大阪",
			"東京大阪",
			"東京大阪",
			"東京 大阪",
			"東京 大阪",
			"東京 大阪",
			"東京-大阪",
		),
		phrase(
			"北京 上海",
			"北京上海",
			"北京上海",
			"北京 上海",
			"北京 上海",
			"北京 上海",
			"北京-上海",
		),
	],
	emoji: [
		phrase(
			"Hi👩🏿‍🚀Bye",
			"hi👩🏿‍🚀Bye",
			"Hi👩🏿‍🚀Bye",
			"hi 👩🏿‍🚀 bye",
			"Hi 👩🏿‍🚀 Bye",
			"Hi👩🏿‍🚀Bye",
			"Hi-Bye",
		),
		phrase("🚀", "🚀", "🚀", "🚀", "🚀", "🚀", ""),
	],
	emojiModifiers: [
		phrase(
			"a🏻🏿b 👍🏿",
			"a🏻🏿B👍🏿",
			"A🏻🏿B👍🏿",
			"a 🏻🏿 b 👍🏿",
			"A 🏻🏿 B 👍🏿",
			"a🏻🏿b 👍🏿",
			"a-b",
		),
		phrase(
			"hi🏽🏻 bye",
			"hi🏽🏻Bye",
			"Hi🏽🏻Bye",
			"hi 🏽🏻 bye",
			"Hi 🏽🏻 Bye",
			"hi🏽🏻 bye",
			"hi-bye",
		),
	],
	astral: [
		phrase(
			"𐐨abc ǆemal",
			"𐐨abcǄemal",
			"𐐀abcǄemal",
			"𐐨abc ǆemal",
			"𐐀abc Ǆemal",
			"𐐨abc ǆemal",
			"𐐨abc-ǆemal",
		),
		phrase("x 𐐨y", "x𐐀y", "X𐐀y", "x 𐐨y", "X 𐐀y", "x 𐐨y", "x-𐐨y"),
	],
	unicode: [
		phrase(
			"Café 東京 🚀",
			"café東京🚀",
			"Café東京🚀",
			"café 東京 🚀",
			"Café 東京 🚀",
			"Cafe 東京 🚀",
			"Cafe-東京",
		),
		phrase(
			"𐐨abc Œuvre 👍🏿",
			"𐐨abcŒuvre👍🏿",
			"𐐀abcŒuvre👍🏿",
			"𐐨abc œuvre 👍🏿",
			"𐐀abc Œuvre 👍🏿",
			"𐐨abc OEuvre 👍🏿",
			"𐐨abc-OEuvre",
		),
	],
	slugSyntax: [
		{
			input: "  \u0301Café__l’été  \u2014  हिन्दी ٣! ",
			expected: { slugify: "Cafe-lete-हिन्दी-٣" },
		},
		{
			input: "Co\u00ADoperate می\u200Cخواهم admin\u3164",
			expected: { slugify: "Cooperate-میخواهم-admin" },
		},
	],
	phase1Ascii: [
		{
			input: "Payment received for HTTPServer invoice number 347 in December",
			expected: {
				camelCase: "paymentReceivedForHttpServerInvoiceNumber347InDecember",
				slugify:
					"Payment-received-for-HTTPServer-invoice-number-347-in-December",
			},
		},
	],
	phase1Intl: [
		{
			input: "Cre\u0300me brûlée 北京 HTTPServer 👨‍👩‍👧 123 dollars préférés",
			expected: {
				camelCase: "cre\u0300meBrûlée北京HttpServer👨‍👩‍👧123DollarsPréférés",
				slugify: "Creme-brulee-北京-HTTPServer-123-dollars-preferes",
			},
		},
	],
};

const shapes = [
	["empty", "empty", 1],
	["small-ascii", "ascii", 1],
	["medium-ascii", "mixed", 12],
	["long-ascii", "acronyms", 320],
	["long-ascii-plural-acronym", "pluralAcronym", 320],
	["acronyms", "acronyms", 1],
	["plural-acronym", "pluralAcronym", 1],
	["coerce-array", "coerceArray", 1],
	["coerce-nullish", "coerceNullish", 1],
	["coerce-object", "coerceObject", 1],
	["mixed-case", "mixed", 1],
	["accents", "accents", 1],
	["cjk", "cjk", 1],
	["emoji", "emoji", 1],
	["emoji-modifiers", "emojiModifiers", 1],
	["astral", "astral", 1],
	["long-unicode", "unicode", 320],
];

const wordsFixtures = {
	ascii: [["fooBar baz_qux", ["foo", "Bar", "baz", "qux"]]],
	unicode: [["Café 東京 🚀", ["Café", "東京", "🚀"]]],
	punctuation: [
		[
			"« Bonjour » — dit-il… « ça va ? » – oui → non",
			["Bonjour", "dit", "il", "ça", "va", "oui", "non"],
		],
		["東京、大阪。「京都」…名古屋！", ["東京", "大阪", "京都", "名古屋"]],
	],
	emojiModifiers: [
		[
			"a🏻🏿b 👍🏿",
			{ current: ["a", "🏻🏿", "b", "👍🏿"], legacy: ["a", "b", "👍🏿"] },
		],
		["hi🏽🏻 bye", { current: ["hi", "🏽🏻", "bye"], legacy: ["hi", "bye"] }],
	],
};

const localeFixtures = [
	{
		input: "İstanbul ışık",
		expected: {
			camelCase: "i\u0307stanbulIşık",
			startCase: "İstanbul Işık",
			snakeCase: "i\u0307stanbul_ışık",
		},
	},
	{
		input: "ΣΑΣ ΟΔΟΣ",
		expected: {
			camelCase: "σαςΟδος",
			startCase: "ΣΑΣ ΟΔΟΣ",
			snakeCase: "σας_οδος",
		},
	},
];

const legacyMarks = {
	"doubled-marks": {
		marks: "\u0344",
		count: 30,
		repeats: 100_000,
		normalized: "\u0308\u0301".repeat(30),
	},
	"long-marks": {
		marks: "\u0301",
		count: 1000,
		repeats: 3000,
		normalized: "\u0301".repeat(30),
	},
};

export const cases = [
	...apis.flatMap((api) =>
		shapes.map(([shape, fixture, repeats]) => ({
			id: `text/${api}/${shape}`,
			api,
			fixture,
			repeats,
		})),
	),
	...["camelCase", "slugify"].flatMap((api) => [
		{ id: `text/${api}/phase1-ascii`, api, fixture: "phase1Ascii", repeats: 1 },
		{ id: `text/${api}/phase1-intl`, api, fixture: "phase1Intl", repeats: 1 },
	]),
	{
		id: "text/slugify/slug-syntax",
		api: "slugify",
		fixture: "slugSyntax",
		repeats: 1,
	},
	{
		id: "text/slugify/accents-empty-options",
		api: "slugify",
		fixture: "accents",
		repeats: 1,
		options: {},
	},
	{
		id: "text/slugify/accents-lower-true",
		api: "slugify",
		fixture: "accents",
		repeats: 1,
		options: { lower: true },
	},
	{
		id: "text/slugify/accents-lower-false",
		api: "slugify",
		fixture: "accents",
		repeats: 1,
		options: { lower: false },
	},
	{
		id: "text/slugify/long-unicode-lower-false",
		api: "slugify",
		fixture: "unicode",
		repeats: 320,
		options: { lower: false },
	},
	...["camelCase", "startCase", "snakeCase"].map((api) => ({
		id: `text/${api}/locale`,
		api,
		fixture: "locale",
		repeats: 1,
	})),
	...[
		["ascii", "ascii", 1],
		["long-unicode", "unicode", 320],
		["punctuation", "punctuation", 1],
		["long-punctuation", "punctuation", 40],
		["emoji-modifiers", "emojiModifiers", 1],
	].map(([shape, fixture, repeats]) => ({
		id: `text/words/${shape}`,
		api: "words",
		fixture,
		repeats,
	})),
	...Object.entries(legacyMarks).map(([fixture, { count, repeats }]) => ({
		id: `text/deburr/${fixture}`,
		api: "deburr",
		fixture,
		marksPerBlock: count,
		repeats,
	})),
];

const separators = {
	camelCase: "",
	pascalCase: "",
	snakeCase: "_",
	kebabCase: "-",
	startCase: " ",
	deburr: " ",
	slugify: "-",
};

function repeated(first, rest, separator, count) {
	return first + (separator + rest).repeat(count - 1);
}

// Baselines up to the stack parent drop stray emoji modifiers; the candidate (this checkout's dist) must keep them.
function wordsVariant(apiObject, isCandidate) {
	if (isCandidate) return "current";
	return apiObject.words("a🏻b").length === 3 ? "current" : "legacy";
}

function sameFile(leftUrl, rightUrl) {
	try {
		return (
			realpathSync(fileURLToPath(leftUrl)) ===
			realpathSync(fileURLToPath(rightUrl))
		);
	} catch {
		return false;
	}
}

function wordsPairs({ fixture, repeats }, variant) {
	return wordsFixtures[fixture].map(([input, expected]) => {
		const tokens = Array.isArray(expected) ? expected : expected[variant];
		if (repeats === 1) return [input, tokens];
		return [
			Array.from({ length: repeats }, () => input).join(" "),
			Array.from({ length: repeats }, () => tokens).flat(),
		];
	});
}

function fixturePairs({ api, fixture, repeats, options }) {
	if (fixture === "locale") {
		return localeFixtures.map(({ input, expected }) => [input, expected[api]]);
	}
	if (Object.hasOwn(legacyMarks, fixture)) {
		const { marks, count, normalized } = legacyMarks[fixture];
		return [
			[
				`ก${marks.repeat(count)}`.repeat(repeats),
				`ก${normalized}`.repeat(repeats),
			],
		];
	}
	return fixtures[fixture].map(({ input, expected }) => {
		const first =
			api === "slugify" && options?.lower !== false
				? expected.slugify.toLowerCase()
				: expected[api];
		if (repeats === 1) return [input, first];
		const rest = api === "camelCase" ? expected.pascalCase : first;
		return [
			repeated(input, input, " ", repeats),
			repeated(first, rest, separators[api], repeats),
		];
	});
}

export function makeCase(entry, apiObject, isCandidate = false) {
	if (entry === undefined) throw new RangeError("Unknown text benchmark case");
	const { id, api } = entry;
	const options =
		entry.options === undefined ? undefined : { ...entry.options };
	const convert = apiObject[api];
	if (typeof convert !== "function") {
		throw new TypeError(`Missing callable export ${api} for ${id}`);
	}
	const pairs =
		api === "words"
			? wordsPairs(entry, wordsVariant(apiObject, isCandidate))
			: fixturePairs(entry);
	const variantAt = (seed, index) =>
		((seed % pairs.length) + index) % pairs.length;
	return {
		maxBatchSize: Object.hasOwn(legacyMarks, entry.fixture)
			? 1
			: entry.repeats >= 320
				? 128
				: 4096,
		prepare({ seed, offset, count }) {
			return Array.from({ length: count }, (_, i) => {
				const [input] = pairs[variantAt(seed, offset + i)];
				return input !== null && typeof input === "object"
					? structuredClone(input)
					: input;
			});
		},
		run: options === undefined ? convert : (input) => convert(input, options),
		validate(seed) {
			const offset = seed >>> 16;
			const inputs = this.prepare({ seed, offset, count: pairs.length });
			for (const [index, input] of inputs.entries()) {
				const [original, expected] = pairs[variantAt(seed, offset + index)];
				const message = `${id}, seed ${seed}, index ${offset + index}`;
				assert.deepEqual(this.run(input), expected, message);
				assert.deepEqual(input, original, `${message}, input mutated`);
				assert.deepEqual(options, entry.options, `${message}, options mutated`);
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	const ownDist = new URL("../../dist/index.js", import.meta.url).href;
	return makeCase(
		cases.find((entry) => entry.id === caseId),
		await import(implementationUrl),
		sameFile(implementationUrl, ownDist),
	);
}
