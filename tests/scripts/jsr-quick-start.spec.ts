import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("installs the unscoped JSR alias used by the quick-start imports", () => {
	const readme = readFileSync(
		new URL("../../README.md", import.meta.url),
		"utf8",
	);
	const manifest = JSON.parse(
		readFileSync(new URL("../../deno.json", import.meta.url), "utf8"),
	) as { name: string };
	const alias = manifest.name.split("/").at(-1);
	const quickStart = readme.split("## Install and import")[1].split("\n## ")[0];
	expect(quickStart).toContain(`deno add --unscoped jsr:${manifest.name}`);
	expect(quickStart).toContain(`from "${alias}";`);
});
