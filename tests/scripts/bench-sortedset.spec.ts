import { expect, test } from "vitest";

const casesUrl = new URL("../../bench/cases/sortedset.mjs", import.meta.url);
const implementationUrl = new URL("../../src/index.ts", import.meta.url).href;

test.each([1, 123456789, 4294967295])(
	"the SortedSet removeRange comparison-error fixture validates with seed %i",
	async (seed) => {
		const { create } = await import(casesUrl.href);
		const fixture = await create({
			caseId: "sortedset/removeRange/comparison-error",
			implementationUrl,
		});
		expect(() => fixture.validate(seed)).not.toThrow();
	},
);
