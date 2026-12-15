import { configDefaults, defineConfig } from "vitest/config";

// Intl output in the specs is asserted in en-US.
process.env.LC_ALL = "en_US.UTF-8";

const packageThresholds = {
	lines: 90,
	statements: 90,
	functions: 90,
	branches: 85,
};

const tooling = [
	"tests/scripts/**/*.spec.ts",
	"tests/release.spec.ts",
	"tests/runtime-readme.spec.ts",
];

export default defineConfig(({ mode }) => {
	// Release checks mock Node modules and process. Keep them in isolated forks.
	if (mode === "tooling") return { test: { include: tooling } };

	return {
		test: {
			include: ["tests/**/*.spec.ts"],
			exclude: [...configDefaults.exclude, ...tooling],
			pool: "threads",
			maxWorkers: 4,
			isolate: false,
			coverage: {
				provider: "v8",
				include: ["src/**/*.ts"],
				thresholds: { "src/**": packageThresholds },
			},
		},
	};
});
