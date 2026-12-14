import { spawnSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

describe("format-examples", () => {
	let directory: string;
	beforeEach(() => {
		directory = mkdtempSync(join(tmpdir(), "atomic-format-examples-"));
		for (const dir of ["src", "docs", "scripts"])
			mkdirSync(join(directory, dir));
		for (const file of [
			"package.json",
			"deno.json",
			"biome.json",
			"scripts/format-examples.ts",
			"scripts/packages.ts",
		]) {
			copyFileSync(file, join(directory, file));
		}
		symlinkSync(
			join(process.cwd(), "node_modules"),
			join(directory, "node_modules"),
		);
		writeFileSync(join(directory, "README.md"), "");
		writeFileSync(join(directory, "docs/design.md"), "");
	});
	afterEach(() => rmSync(directory, { recursive: true, force: true }));

	function run(file: string, input: string, ...args: string[]) {
		writeFileSync(join(directory, file), input);
		return spawnSync(
			process.execPath,
			["scripts/format-examples.ts", ...args],
			{ cwd: directory, encoding: "utf8" },
		);
	}

	it("preserves JSDoc-looking text in a template literal", () => {
		const input =
			"export const text = `/**\n * @example\n * const b=1\n */`;\n";
		const result = run("src/fixture.ts", input, "--write");
		expect(result.status, result.stderr).toBe(0);
		expect(readFileSync(join(directory, "src/fixture.ts"), "utf8")).toBe(input);
	});

	it.each([
		"  ```ts\n  const b = ;\n  ```\n",
		"```ts\r\nconst b = ;\r\n```\r\n",
		"````ts\nconst b = ;\n````\n",
	])("checks Markdown examples with valid fence syntax", (input) => {
		const result = run("README.md", input);
		expect(result.status, result.stderr).toBe(1);
		expect(result.stderr).toContain("README.md:2:");
	});

	it("ignores nested fence markers inside a text fence", () => {
		const result = run(
			"README.md",
			"````text\n```ts\nconst b = ;\n```\n````\n",
		);
		expect(result.status, result.stderr).toBe(0);
	});

	it.each([
		"/**\n * @example const b = ;\n */\nexport const a = 1;\n",
		"/** @example const b = ; */\nexport const a = 1;\n",
	])("checks same-line JSDoc examples", (input) => {
		const result = run("src/fixture.ts", input);
		expect(result.status, result.stderr).toBe(1);
		expect(result.stderr).toContain("src/fixture.ts:");
	});
});
