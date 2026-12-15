import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

test("the browser smoke runner reports failure after trying every engine", () => {
	const runner = new URL("./browser-smoke/run.mjs", import.meta.url);
	const playwright = `
		export const chromium = {
			name: () => "chromium",
			launch: async () => {
				console.log("attempt:chromium");
				throw new Error("chromium launch failed");
			},
		};
		function workingEngine(name) {
			return {
				name: () => name,
				launch: async () => {
					console.log("attempt:" + name);
					return {
						newPage: async () => ({ goto: async () => {}, evaluate: async () => {} }),
						close: async () => {},
					};
				},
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
	expect(result.stdout).toContain("attempt:chromium");
	expect(result.stdout).toContain("attempt:firefox");
	expect(result.stdout).toContain("attempt:webkit");
});
