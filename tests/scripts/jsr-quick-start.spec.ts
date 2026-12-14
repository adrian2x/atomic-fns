import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("installs the exact JSR package and uses its alias for every quick-start import", () => {
	const readme = readFileSync(
		new URL("../../README.md", import.meta.url),
		"utf8",
	);
	const manifest = JSON.parse(
		readFileSync(new URL("../../deno.json", import.meta.url), "utf8"),
	) as { name: string; exports: Record<string, string> };
	const alias = manifest.name.split("/").at(-1);
	const quickStart = readme.split("## Install and import")[1].split("\n## ")[0];
	expect(quickStart).toContain(`\`deno add --unscoped jsr:${manifest.name}\``);
	const imports = Array.from(
		quickStart.matchAll(/(?:\bfrom\s+|^import\s+)["']([^"']+)["']/gm),
		(match) => match[1],
	);
	const specifiers = Object.keys(manifest.exports).map(
		(subpath) => `${alias}${subpath.slice(1)}`,
	);
	expect(imports).toContain(alias);
	for (const specifier of imports) expect(specifiers).toContain(specifier);
});
