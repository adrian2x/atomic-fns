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

	function fixture(file: string, input: string) {
		writeFileSync(join(directory, file), input);
		return () => readFileSync(join(directory, file), "utf8");
	}

	function run(...args: string[]) {
		return spawnSync(
			process.execPath,
			["scripts/format-examples.ts", ...args],
			{ cwd: directory, encoding: "utf8" },
		);
	}

	it("preserves JSDoc-looking text in a template literal", () => {
		const input =
			"export const text = `/**\n * @example\n * const b=1\n */`;\n";
		const read = fixture("src/fixture.ts", input);
		const result = run("--write");
		expect(result.status, result.stderr).toBe(0);
		expect(read()).toBe(input);
	});

	it("ignores nested fence markers inside a text fence", () => {
		fixture("README.md", "````text\n```ts\nconst b = ;\n```\n````\n");
		const result = run();
		expect(result.status, result.stderr).toBe(0);
	});

	it.each([
		["continued inline", "/** @example const x = foo\n * .bar()\n */"],
		[
			"bare blank line",
			"/**\n * @example\n * const a = 1;\n\n * const b = ;\n */",
		],
		[
			"multiline after formatting",
			"/** @example if (true) { console.log(1); } */",
		],
		[
			"caption",
			"/**\n * @example <caption>Example</caption>\n * console.log(1);\n */",
		],
		[
			"trailing prose",
			"/**\n * @example\n * ```ts\n * const b = 1;\n * ```\n * More prose\n */",
		],
	])("rejects unfenced JSDoc example content (%s)", (_, comment) => {
		const input = `${comment}\nexport const a = 1;\n`;
		const read = fixture("src/fixture.ts", input);
		for (const args of [[], ["--write"]]) {
			const result = run(...args);
			expect(result.status, result.stderr).toBe(1);
			expect(result.stderr).toMatch(
				/src\/fixture\.ts:\d+: Use a fenced ts or js block for @example content/,
			);
			expect(read()).toBe(input);
		}
	});

	it("ignores an @example tag inside a JSDoc text fence", () => {
		const input =
			"/**\n * ```text\n * @example const b = ;\n * ```\n */\nexport const a = 1;\n";
		const read = fixture("src/fixture.ts", input);
		const result = run("--write");
		expect(result.status, result.stderr).toBe(0);
		expect(read()).toBe(input);
	});

	it("checks a standalone TypeScript fence after a Markdown list text fence", () => {
		fixture(
			"README.md",
			"- ```text\n  some text\n  ```\n\n```ts\nconst b = ;\n```\n",
		);
		const result = run();
		expect(result.status, result.stderr).toBe(1);
		expect(result.stderr).toContain("README.md:6:");
	});

	it("rewrites fenced examples exactly and passes a clean second check", () => {
		const readMarkdown = fixture(
			"README.md",
			"Intro\n\n```js\nif(true){console.log('hello')}\n```\n\nEnd\n",
		);
		const readSource = fixture(
			"src/fixture.ts",
			"export class Demo {\n\t/**\n\t * @example\n\t * ```ts\n\t * if(true){console.log('hello')}\n\t *\n\t * const value:number=1\n\t * ```\n\t */\n\tmethod() {}\n}\n",
		);
		const check = run();
		expect(check.status, check.stderr).toBe(1);
		expect(check.stdout).toBe("README.md:4\nsrc/fixture.ts:5\n");
		const write = run("--write");
		expect(write.status, write.stderr).toBe(0);
		expect(readMarkdown()).toBe(
			'Intro\n\n```js\nif (true) {\n\tconsole.log("hello");\n}\n```\n\nEnd\n',
		);
		expect(readSource()).toBe(
			'export class Demo {\n\t/**\n\t * @example\n\t * ```ts\n\t * if (true) {\n\t * \tconsole.log("hello");\n\t * }\n\t *\n\t * const value: number = 1;\n\t * ```\n\t */\n\tmethod() {}\n}\n',
		);
		const second = run();
		expect(second.status, second.stderr).toBe(0);
		expect(second.stdout).toBe("");
		expect(second.stderr).toBe("");
	});

	it.each([
		["indented", "  ```ts\n  const b = 1;\n  ```\n"],
		["list-nested", "- item\n\n  ```ts\n  const b = 1;\n  ```\n"],
		["list marker", "1. ```js\n   const b = 1;\n   ```\n"],
		["blockquote", "> ```ts\n> const b = ;\n> ```\n"],
		["long opener", "````ts\nconst b = 1;\n````\n"],
		["long closer", "```ts\nconst b = 1;\n````\n"],
		["tilde", "~~~ts\nconst b = 1;\n~~~\n"],
		["language alias", "```typescript\nconst b = 1;\n```\n"],
		["unclosed", "```ts\nconst b = 1;\n"],
	])("rejects unsupported Markdown example fences (%s)", (_, input) => {
		fixture("README.md", input);
		const result = run();
		expect(result.status, result.stderr).toBe(1);
		expect(result.stderr).toMatch(/README\.md:\d+: .*example fence/);
	});

	it.each([
		["Markdown", "README.md", "```ts\r\nconst b = 1;\r\n```\r\n"],
		[
			"JSDoc",
			"src/fixture.ts",
			"/**\r\n * @example\r\n * ```ts\r\n * const b = 1;\r\n * ```\r\n */\r\nexport const a = 1;\r\n",
		],
	])("rejects CRLF in %s examples", (_, file, input) => {
		const read = fixture(file, input);
		for (const args of [[], ["--write"]]) {
			const result = run(...args);
			expect(result.status, result.stderr).toBe(1);
			expect(result.stderr).toContain("CRLF line endings; use LF");
			expect(read()).toBe(input);
		}
	});

	it("rejects an indented JSDoc example fence", () => {
		fixture(
			"src/fixture.ts",
			"/**\n * @example\n *   ```ts\n *   const b = 1;\n *   ```\n */\nexport const a = 1;\n",
		);
		const result = run();
		expect(result.status, result.stderr).toBe(1);
		expect(result.stderr).toMatch(/src\/fixture\.ts:3: .*example fence/);
	});
});
