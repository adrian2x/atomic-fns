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

	it("preserves prose, text fences and JSDoc-looking strings", () => {
		const markdown =
			"Intro\r\n" +
			"````text\n```ts\nconst b = ;\n```\n````\n" +
			"```text\n> ```\n```ts\nconst b=1\n```\n";
		const source =
			"/**\r\n * Description\r\n */\r\n" +
			"export const text = `/**\n * @example\n * const b=1\n */`;\n" +
			"/**\n * ```text\n * @example const b = ;\n * ```\n */\nexport const a = 1;\n";
		const readMarkdown = fixture("README.md", markdown);
		const readSource = fixture("src/fixture.ts", source);
		for (const args of [[], ["--write"]]) {
			const result = run(...args);
			expect(result.status, result.stderr).toBe(0);
			expect(readMarkdown()).toBe(markdown);
			expect(readSource()).toBe(source);
		}
	});

	it("rejects a mixed-prefix JSDoc fence without changing its bytes", () => {
		const input =
			"/**\n * @example\n * ```ts\n   const b = 1;\n * ```\n */\nexport const a = 1;\n";
		const read = fixture("src/fixture.ts", input);
		for (const args of [[], ["--write"]]) {
			const result = run(...args);
			expect(result.status, result.stderr).toBe(1);
			expect(result.stderr).toContain(
				"src/fixture.ts:4: Use the same JSDoc prefix throughout the example fence",
			);
			expect(read()).toBe(input);
		}
	});

	it("rejects unfenced JSDoc content without rewriting it", () => {
		const comments = {
			continued: "/** @example const x = foo\n * .bar()\n */",
			blank: "/**\n * @example\n * const a = 1;\n\n * const b = ;\n */",
			multiline: "/** @example if (true) { console.log(1); } */",
			caption:
				"/**\n * @example <caption>Example</caption>\n * console.log(1);\n */",
			trailing:
				"/**\n * @example\n * ```ts\n * const b = 1;\n * ```\n * More prose\n */",
		};
		const files = Object.entries(comments).map(([name, comment]) => {
			const file = `src/${name}.ts`;
			const input = `${comment}\nexport const a = 1;\n`;
			return { file, input, read: fixture(file, input) };
		});
		for (const args of [[], ["--write"]]) {
			const result = run(...args);
			expect(result.status, result.stderr).toBe(1);
			for (const { file, input, read } of files) {
				const diagnostic = result.stderr
					.split("\n")
					.find((line) => line.startsWith(`${file}:`));
				expect(diagnostic).toContain(
					"Use a fenced ts or js block for @example content",
				);
				expect(read()).toBe(input);
			}
		}
	});

	it("checks code after closed and unclosed container text fences", () => {
		const input = [
			"- ```text\n  some text\n  ```",
			"> ```text\n> literal",
			"- ```text\n  literal",
		]
			.map((text) => `${text}\n\n\`\`\`ts\nconst b = ;\n\`\`\`\n`)
			.join("");
		const read = fixture("README.md", input);
		for (const args of [[], ["--write"]]) {
			const result = run(...args);
			expect(result.status, result.stderr).toBe(1);
			for (const line of [6, 12, 18]) {
				expect(result.stderr).toContain(`README.md:${line}:`);
			}
			expect(read()).toBe(input);
		}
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

	it("rejects unsupported Markdown fence markers, prefixes and endings", () => {
		const fences = [
			"  ```ts\n  const b = 1;\n  ```\n",
			"- item\n\n  ```ts\n  const b = 1;\n  ```\n",
			"1. ```js\n   const b = 1;\n   ```\n",
			"> ```ts\n> const b = ;\n> ```\n",
			"````ts\nconst b = 1;\n````\n",
			"```ts\nconst b = 1;\n````\n",
			"~~~ts\nconst b = 1;\n~~~\n",
			"```ts\nconst b = 1;\n",
		];
		fixture("README.md", fences.join(""));
		const result = run();
		expect(result.status, result.stderr).toBe(1);
		for (const line of [1, 6, 9, 12, 15, 18, 21, 24]) {
			expect(result.stderr).toMatch(
				new RegExp(`README\\.md:${line}: .*example fence`),
			);
		}
	});

	it("formats TypeScript and JavaScript language aliases in Markdown and JSDoc", () => {
		const markdown = "```typescript\nconst b:number=1\n```\n";
		const source =
			"/**\n * @example\n * ```javascript\n * const b=1\n * ```\n */\nexport const a = 1;\n";
		const readMarkdown = fixture("README.md", markdown);
		const readSource = fixture("src/fixture.ts", source);
		const check = run();
		expect(check.status, check.stderr).toBe(1);
		expect(check.stdout).toBe("README.md:2\nsrc/fixture.ts:4\n");
		const write = run("--write");
		expect(write.status, write.stderr).toBe(0);
		expect(readMarkdown()).toBe(
			markdown.replace("b:number=1", "b: number = 1;"),
		);
		expect(readSource()).toBe(source.replace("b=1", "b = 1;"));
		const clean = run();
		expect(clean.status, clean.stderr).toBe(0);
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
