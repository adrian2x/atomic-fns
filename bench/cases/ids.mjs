import assert from "node:assert/strict";

const urlSymbols =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
const digits = "0123456789";
const hex = "0123456789abcdef";
const oversizedBmp = Array.from({ length: 257 }, (_, i) =>
	String.fromCodePoint(0x100 + i),
).join("");
const astral = Array.from({ length: 256 }, (_, i) =>
	String.fromCodePoint(0x1f300 + i),
).join("");

function row(shape, config) {
	return { id: `ids/nanoid/${shape}`, api: "nanoid", ...config };
}

export const cases = [
	row("default", {}),
	row("url-1", { size: 1 }),
	row("url-8", { size: 8 }),
	row("url-21", { size: 21 }),
	row("url-256", { size: 256 }),
	row("url-1024", { size: 1024 }),
	row("hex-8", { size: 8, alphabet: hex }),
	row("digits-default-size", { alphabet: digits }),
	row("digits-21", { size: 21, alphabet: digits }),
	row("digits-256", { size: 256, alphabet: digits }),
	row("unicode-8", { size: 8, alphabet: "Qé😀" }),
	row("unicode-1024", { size: 1024, alphabet: "😀😃" }),
	row("unicode-256-symbols", { size: 21, alphabet: astral }),
	row("unicode-1", { size: 1, alphabet: "Qé😀" }),
	row("invalid-size-zero", { size: 0, error: "RangeError" }),
	row("invalid-size-negative", { size: -1, error: "RangeError" }),
	row("invalid-size-fraction", { size: 1.5, error: "RangeError" }),
	row("invalid-size-over-limit", { size: 1025, error: "RangeError" }),
	row("invalid-size-nan", { nonFinite: "NaN", error: "RangeError" }),
	row("invalid-size-infinity", { nonFinite: "Infinity", error: "RangeError" }),
	row("invalid-size-type", { size: "8", error: "TypeError" }),
	row("invalid-alphabet-type", { size: 8, alphabet: null, error: "TypeError" }),
	row("invalid-alphabet-empty", { size: 8, alphabet: "", error: "RangeError" }),
	row("invalid-alphabet-single", {
		size: 8,
		alphabet: "😀",
		error: "RangeError",
	}),
	row("invalid-alphabet-duplicate", {
		size: 8,
		alphabet: "😀a😀",
		error: "RangeError",
	}),
	row("invalid-alphabet-surrogate", {
		size: 8,
		alphabet: "ab\uD800",
		error: "RangeError",
	}),
	row("invalid-alphabet-over-limit", {
		size: 8,
		alphabet: `${astral}a`,
		error: "RangeError",
	}),
	row("invalid-alphabet-over-limit-bmp", {
		size: 8,
		alphabet: oversizedBmp,
		error: "RangeError",
	}),
];

function validateId(result, length, allowed) {
	assert.equal(typeof result, "string");
	const codePoints = [...result];
	assert.equal(codePoints.length, length);
	for (const symbol of codePoints) {
		assert(allowed.has(symbol), `Unexpected ID symbol ${symbol}`);
	}
}

function invalidCase(entry, nanoid) {
	const size = entry.nonFinite ? Number(entry.nonFinite) : entry.size;
	const ErrorType = entry.error === "TypeError" ? TypeError : RangeError;
	const input = entry.alphabet === undefined ? [size] : [size, entry.alphabet];
	return {
		prepare: ({ count }) => new Array(count).fill(input),
		run(args) {
			try {
				nanoid(...args);
			} catch (error) {
				if (!Error.isError(error)) throw error;
				if (Object.getPrototypeOf(error) !== ErrorType.prototype) throw error;
				return ErrorType;
			}
			assert.fail(`Expected nanoid to throw ${ErrorType.name}`);
		},
		validate(seed) {
			const [args] = this.prepare({ seed, offset: 5, count: 1 });
			this.run(args);
		},
	};
}

export function makeCase(entry, apiObject) {
	assert(entry?.api === "nanoid", "Unknown ID benchmark case");
	const { nanoid } = apiObject;
	assert.equal(typeof nanoid, "function", "Expected an export named nanoid");
	if (entry.error) return invalidCase(entry, nanoid);

	const { size, alphabet } = entry;
	const symbols = alphabet === undefined ? undefined : [...alphabet];
	const length = size ?? 21;
	return {
		// Cap the retained strings and their V8 cons cells in large result windows.
		maxBatchSize: Math.min(4096, Math.floor(262144 / length)),
		prepare({ seed, offset, count }) {
			if (!symbols) return new Array(count).fill(size);
			return Array.from({ length: count }, (_, i) => {
				const start = ((seed + offset + i) >>> 0) % symbols.length;
				return symbols.slice(start).concat(symbols.slice(0, start)).join("");
			});
		},
		run: symbols
			? (input) => nanoid(size, input)
			: size === undefined
				? () => nanoid()
				: (input) => nanoid(input),
		validate(seed) {
			const inputs = this.prepare({ seed, offset: 5, count: 3 });
			// Matching a repeating pair across 128 more symbols is at most 2^-128.
			const repeats = Math.ceil(128 / length);
			for (const input of inputs) {
				const allowed = new Set(symbols ? input : urlSymbols);
				const pair = [this.run(input), this.run(input)];
				for (const id of pair) validateId(id, length, allowed);
				let varies = false;
				for (let i = 0; i < repeats; i++) {
					const result = this.run(input);
					validateId(result, length, allowed);
					if (result !== pair[i % 2]) varies = true;
				}
				assert(varies, "Expected nanoid to vary for the same input");
			}
		},
	};
}

export async function create({
	caseId,
	implementationUrl = new URL("../../dist/index.js", import.meta.url).href,
}) {
	return makeCase(
		cases.find((entry) => entry.id === caseId),
		await import(implementationUrl),
	);
}
