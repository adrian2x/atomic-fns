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

it("documents that randomInt throws after its rejection bound", () => {
	expect(readme).toMatch(
		/After 64 rejected\s+candidates it throws a `RangeError` instead of returning a biased value\./,
	);
	expect(readme).not.toMatch(/returns the upper bound/);
});
