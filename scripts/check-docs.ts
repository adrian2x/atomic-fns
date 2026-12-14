import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pkg, root } from "./packages.ts";

const deno = join(root, "node_modules", ".bin", "deno");
const denoOptions = {
	cwd: root,
	// Without package.json detection, Deno skips the root @types/node, which source must not use.
	env: { ...process.env, DENO_NO_PACKAGE_JSON: "1" },
};

type Location = { filename: string; byteIndex: number };
type Declaration = {
	location: Location;
	kind: string;
	def: { target?: Location; typeParams?: unknown[]; elements?: SymbolDoc[] };
	jsDoc?: { tags?: { kind: string; doc?: string }[] };
};
export type SymbolDoc = { name: string; declarations: Declaration[] };

export function renderedExports(file: string): SymbolDoc[] {
	const output = execFileSync(deno, ["doc", "--json", file], {
		...denoOptions,
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
	});
	const docs = JSON.parse(output) as {
		nodes: Record<string, { symbols: SymbolDoc[] }>;
	};
	const modules = Object.values(docs.nodes);
	if (modules.length !== 1) throw new Error(`Expected docs for ${file}`);
	return modules[0].symbols;
}

if (import.meta.main) {
	const files = Object.values(pkg.jsrExports);
	execFileSync(deno, ["doc", "--lint", ...files], {
		...denoOptions,
		stdio: "inherit",
	});

	if (process.argv.includes("--examples")) {
		const missing = [];
		// Render each entry independently so references between entry points do not hide examples.
		for (const file of files) {
			for (const { name, declarations } of renderedExports(file)) {
				const hasExample = declarations.some((declaration) =>
					declaration.jsDoc?.tags?.some(
						(tag) => tag.kind === "example" && tag.doc?.trim(),
					),
				);
				if (!hasExample) missing.push(`${file}: ${name}`);
			}
		}
		if (missing.length) {
			console.error(`Missing rendered @example:\n${missing.join("\n")}`);
			process.exitCode = 1;
		} else {
			console.log(
				`Rendered @example coverage passed for ${files.length} entry points`,
			);
		}
	}
}
