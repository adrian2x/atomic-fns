import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import {
	cpSync,
	mkdtempSync,
	mkdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

const root = join(import.meta.dirname, "../..");
const { scripts } = JSON.parse(
	readFileSync(join(root, "package.json"), "utf8"),
) as {
	scripts: Record<string, string>;
};

function fixture(
	files: Record<string, string>,
	check: (
		run: (script: string, ...args: string[]) => SpawnSyncReturns<string>,
		cwd: string,
	) => void,
	entries: Record<string, string> = { ".": "index" },
): void {
	const cwd = mkdtempSync(join(tmpdir(), "atomic-fns-public-api-"));
	try {
		mkdirSync(join(cwd, "src"));
		mkdirSync(join(cwd, "dist"));
		mkdirSync(join(cwd, "docs"));
		cpSync(join(root, "scripts"), join(cwd, "scripts"), { recursive: true });
		symlinkSync(
			join(root, "node_modules"),
			join(cwd, "node_modules"),
			"junction",
		);
		writeFileSync(
			join(cwd, "package.json"),
			JSON.stringify({
				name: "public-api-fixture",
				version: "1.0.0",
				type: "module",
				scripts: { "docs:lint": scripts["docs:lint"] },
				files: ["dist"],
				exports: Object.fromEntries(
					Object.entries(entries).map(([subpath, file]) => [
						subpath,
						{ types: `./dist/${file}.d.ts`, default: `./dist/${file}.js` },
					]),
				),
			}),
		);
		writeFileSync(
			join(cwd, "deno.json"),
			JSON.stringify({
				exports: Object.fromEntries(
					Object.entries(entries).map(([subpath, file]) => [
						subpath,
						`./src/${file}.ts`,
					]),
				),
			}),
		);
		for (const [file, contents] of Object.entries(files))
			writeFileSync(join(cwd, file), contents);
		check(
			(script, ...args) =>
				spawnSync(process.execPath, [`scripts/check-${script}.ts`, ...args], {
					cwd,
					encoding: "utf8",
					env: { ...process.env, CONSUMER_TYPESCRIPT: "" },
				}),
			cwd,
		);
	} finally {
		rmSync(cwd, { force: true, recursive: true });
	}
}

function expectMissingType(result: SpawnSyncReturns<string>, name: string) {
	expect(result.status).toBe(1);
	expect(result.stdout).toMatch(new RegExp(`TS(?:2305|2694):[^\\n]*'${name}'`));
}

test("packed consumer rejects a missing aliased type-only export", () => {
	fixture(
		{
			"src/index.ts":
				'export { type Hidden as Public, count } from "./impl.ts";',
			"src/impl.ts": "export type Hidden = 1; export const count = 1;",
			"dist/index.js": "export const count = 1;",
			"dist/index.d.ts": "export declare const count: 1;",
		},
		(run) => expectMissingType(run("consumer"), "Public"),
	);
});

test("packed consumer rejects loss of the type side of a merged alias", () => {
	fixture(
		{
			"src/index.ts":
				'export { merged as First, merged as Public } from "./impl.ts";',
			"src/impl.ts":
				"export const merged = 1; export interface merged<T> { value: T }",
			"dist/index.js": "export const First = 1; export const Public = 1;",
			"dist/index.d.ts":
				"export declare const First: 1; export interface First<T> { value: T } export declare const Public: 1;",
		},
		(run) => expectMissingType(run("consumer"), "Public"),
	);
});

test("packed consumer rejects a type missing only from a subpath", () => {
	fixture(
		{
			"src/index.ts": 'export { count, type Public } from "./subpath.ts";',
			"src/subpath.ts": "export const count = 1; export type Public = 1;",
			"dist/index.js": "export const count = 1;",
			"dist/index.d.ts":
				"export declare const count: 1; export type Public = 1;",
			"dist/subpath.js": "export const count = 1;",
			"dist/subpath.d.ts": "export declare const count: 1;",
		},
		(run) => expectMissingType(run("consumer"), "Public"),
		{ ".": "index", "./subpath": "subpath" },
	);
});

test.each([
	{ description: "accepts", type: "export type Member = 1;" },
	{ description: "rejects", type: "" },
])(
	"packed consumer $description a namespace depending on its type member",
	({ type }) => {
		fixture(
			{
				"src/index.ts":
					"export namespace NS { export type Member = 1; export const value = 2; }",
				"dist/index.js": "export const NS = { value: 2 };",
				"dist/index.d.ts": `export declare namespace NS { ${type} const value: 2; }`,
			},
			(run) => {
				const result = run("consumer");
				if (type) {
					expect(result.status, result.stdout + result.stderr).toBe(0);
					expect(result.stdout).toContain("ok tsconfig.node.json");
					expect(result.stdout).toContain("ok tsconfig.browser.json");
				} else expectMissingType(result, "Member");
			},
		);
	},
);

test("strict docs rejects an empty rendered example", () => {
	// Deno renders U+FEFF as example text. JavaScript trim treats it as whitespace.
	fixture(
		{
			"src/index.ts": `/** @module */
/**
 * A public type.
 * @example \uFEFF
 */
export type Empty = number;`,
		},
		(run) => {
			const result = run("docs", "--examples");
			expect(result.status).toBe(1);
			expect(result.stderr).toContain("src/index.ts: Empty");
		},
	);
});

test("docs:lint rejects a rendered alias and a type missing their examples", () => {
	fixture(
		{
			"biome.json": readFileSync(join(root, "biome.json"), "utf8"),
			"README.md": "",
			"docs/design.md": "",
			"src/index.ts": `/** @module */
export { answer, answer as otherName, type Missing } from "./impl.ts";`,
			"src/impl.ts": `/**
 * The answer.
 * @example
 * \`\`\`ts
 * answer();
 * \`\`\`
 */
export function answer(): number { return 42 }
/** A public type. */
export type Missing = number;`,
		},
		(_run, cwd) => {
			const result = spawnSync("npm", ["run", "docs:lint"], {
				cwd,
				encoding: "utf8",
			});
			expect(result.status).toBe(1);
			expect(result.stderr).toContain("src/index.ts: otherName");
			expect(result.stderr).toContain("src/index.ts: Missing");
			expect(result.stderr).not.toContain("src/index.ts: answer");
		},
	);
});

test("docs:lint rejects an unformatted README example", () => {
	fixture(
		{
			"biome.json": readFileSync(join(root, "biome.json"), "utf8"),
			"README.md": "```ts\nconst b = 1;\n```\n",
			"docs/design.md": "",
			"src/index.ts": `/** @module */
/**
 * The answer.
 * @example
 * \`\`\`ts
 * answer();
 * \`\`\`
 */
export function answer(): number {
	return 42;
}`,
		},
		(_run, cwd) => {
			const lint = () =>
				spawnSync("npm", ["run", "docs:lint"], { cwd, encoding: "utf8" });
			const formatted = lint();
			expect(formatted.status, formatted.stdout + formatted.stderr).toBe(0);
			writeFileSync(join(cwd, "README.md"), "```ts\nconst b=1;\n```\n");
			const unformatted = lint();
			expect(unformatted.status, unformatted.stdout + unformatted.stderr).toBe(
				1,
			);
		},
	);
});

test("strict docs accepts an inline example on a rendered renamed export", () => {
	fixture(
		{
			"src/index.ts":
				'/** @module */\nexport { type Hidden as Public } from "./impl.ts";',
			"src/impl.ts": `/**
 * A public type.
 * @example const n: Public = 1;
 */
export type Hidden = number;`,
		},
		(run) => {
			const result = run("docs", "--examples");
			expect(result.status, result.stdout + result.stderr).toBe(0);
		},
	);
});
