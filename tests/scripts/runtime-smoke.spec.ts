import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

test("the CI Deno smoke step gates the workflow", () => {
	const workflow = readFileSync(
		new URL("../../.github/workflows/check.yml", import.meta.url),
		"utf8",
	);
	const step = workflow.match(
		/^ {6}- name: Verify Deno .+\n(?: {8}[^\n]*\n)+/m,
	)?.[0];
	expect(step).toContain(
		"node_modules/.bin/deno run tests/scripts/runtime-smoke.mjs",
	);
	expect(step).not.toContain("continue-on-error:");
});

test("the browser smoke runner reports failure after trying every engine", () => {
	const runner = new URL("./browser-smoke/run.mjs", import.meta.url);
	const playwright = `
		export const chromium = {
			name: () => "chromium",
			launch: async () => { throw new Error("chromium launch failed"); },
		};
		function workingEngine(name) {
			return {
				name: () => name,
				launch: async () => ({
					newPage: async () => ({ goto: async () => {}, evaluate: async () => {} }),
					close: async () => {},
				}),
			};
		}
		export const firefox = workingEngine("firefox");
		export const webkit = workingEngine("webkit");
	`;
	const result = spawnSync(
		process.execPath,
		[
			"--input-type=module",
			"--eval",
			`
				import { registerHooks } from "node:module";
				registerHooks({
					resolve(specifier, context, next) {
						if (specifier !== "playwright") return next(specifier, context);
						return {
							shortCircuit: true,
							url: "data:text/javascript," + encodeURIComponent(${JSON.stringify(playwright)}),
						};
					},
				});
				await import(${JSON.stringify(runner.href)});
			`,
		],
		{ encoding: "utf8", timeout: 5000 },
	);
	expect(result.status, result.stderr).toBe(1);
	expect(result.stderr).toContain("chromium launch failed");
	expect(result.stdout).toContain("firefox page and worker smoke passed");
	expect(result.stdout).toContain("webkit page and worker smoke passed");
});
