// tsc keeps `.ts` in declaration file import paths, and TypeScript before 5.0 cannot resolve those paths.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const relativeTs =
	/((?:from|import)\s*\(?\s*['"]\.{1,2}\/[^'"]+?)(?<!\.d)\.ts(['"])/g;
const leftoverTsImport = /['"]\.{1,2}\/[^'"]*(?<!\.d)\.ts['"]/;

for (const file of readdirSync("dist", { recursive: true, encoding: "utf8" })) {
	if (!file.endsWith(".d.ts")) continue;
	const path = join("dist", file);
	const text = readFileSync(path, "utf8");
	const fixed = text.replace(relativeTs, "$1.js$2");
	if (fixed !== text) writeFileSync(path, fixed);
	if (leftoverTsImport.test(fixed)) {
		console.error(`${path} still imports a .ts path`);
		process.exit(1);
	}
}
