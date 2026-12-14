import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const design = readFileSync(
	new URL("../docs/design.md", import.meta.url),
	"utf8",
);

it("bounds the documented cloneDeep view geometry by the copied buffer", () => {
	for (const docs of [readme, design]) {
		expect(docs).toMatch(
			/preserves the view's offset and length\s+when readable and within\s+the copied buffer's bounds/,
		);
	}
});

it("documents that retry jitter can round to the unscaled delay", () => {
	expect(readme).toMatch(
		/from 0\.5 up to 1\.\s+Floating-point rounding can yield the unscaled delay\./,
	);
});

it("documents the integer and index rejection limit", () => {
	for (const docs of [readme, design]) {
		expect(docs).toMatch(
			/An integer or index\s+draw throws `RangeError` after 64 consecutive rejected candidates\./,
		);
	}
});

it("documents UUIDv7 creation order within one module instance", () => {
	expect(readme).toMatch(
		/`uuidv7` preserves creation order within one module instance/,
	);
});
