import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { pow10CacheExports } from "./tests/decimal/pow10-cache.ts";

// Intl output in the specs is asserted in en-US.
process.env.LC_ALL = "en_US.UTF-8";

const packageThresholds = {
	lines: 90,
	statements: 90,
	functions: 90,
	branches: 85,
};

const sourceDirectory = fileURLToPath(
	new URL("./src/", import.meta.url),
).replaceAll("\\", "/");

export function injectSortedMapInspection(code: string): string {
	const anchor = /^[ \t]*static\s*\{/m;
	if (!anchor.test(code)) {
		throw new Error("Cannot inject the SortedMap tree accessor");
	}
	// Insert on the same line to preserve source line numbers for coverage.
	const accessor = [
		"static inspectTree(map) {",
		"return { root: map.#root, size: map.#size, keyOnly: map.#keyOnly,",
		"compare: map.#cmp.bind(map), capacity: NODE_CAPACITY, minFill: MIN_FILL };",
		"}",
	].join(" ");
	return code.replace(anchor, (block) => `${accessor} ${block}`);
}

export default defineConfig({
	plugins: [
		{
			name: "inspect-test-internals",
			enforce: "pre",
			transform(code, id) {
				if (!id.startsWith(sourceDirectory)) return;
				switch (id.slice(sourceDirectory.length)) {
					case "collections/sorted-map.ts":
						return injectSortedMapInspection(code);
					case "decimal/internal/pow10.ts":
						return code + pow10CacheExports;
					case "string/words.ts":
						return `${code}\nexport { fromSegments as segmenterWords };\n`;
				}
			},
		},
	],
	test: {
		execArgv: ["--expose-gc"],
		include: ["tests/**/*.spec.ts"],
		coverage: {
			provider: "v8",
			include: ["src/**/*.ts"],
			thresholds: { "src/**": packageThresholds },
		},
	},
});
