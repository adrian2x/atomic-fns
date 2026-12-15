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
	const command = readme.match(/`(deno add [^`]+)`/)?.[1] ?? "";
	expect(command).toBe(`deno add --unscoped jsr:${manifest.name}`);
	const code = readme.match(/^```ts\n([\s\S]*?)^```$/m)?.[1] ?? "";
	const imports = Array.from(
		code.matchAll(/\bimport\s+(?:[^"']*\bfrom\s+)?["']([^"']+)["']/g),
		(match) => match[1],
	);
	const specifiers = Object.keys(manifest.exports).map((subpath) =>
		subpath === "." ? alias : `${alias}${subpath.slice(1)}`,
	);
	expect(imports.length).toBeGreaterThan(0);
	for (const specifier of imports) expect(specifiers).toContain(specifier);
});
