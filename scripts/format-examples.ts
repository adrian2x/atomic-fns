import { parse, parseExpression } from "@babel/parser";
import { spawnSync } from "node:child_process";
import {
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { root } from "./packages.ts";

type Line = {
	text: string;
	start: number;
	next: number;
};

type Block = {
	file: string;
	line: number;
	extension: "ts" | "js";
	start: number;
	end: number;
	source: string;
	prefix?: string;
	temp?: string;
	replacement?: string;
};

type Document = {
	file: string;
	path: string;
	text: string;
	blocks: Block[];
};

type BiomeDiagnostic = {
	severity: string;
	category: string;
	message: string;
	location?: {
		path?: string;
		start?: { line?: number };
	};
};

const write = process.argv.includes("--write");

function lines(text: string): Line[] {
	const parts = text.split("\n");
	let start = 0;
	return parts.map((part, index) => {
		const line = {
			text: part,
			start,
			next: start + part.length + (index < parts.length - 1 ? 1 : 0),
		};
		start = line.next;
		return line;
	});
}

function stripPrefix(text: string, prefix: string): string {
	return text
		.split("\n")
		.map((line) => {
			if (line === "" || line === prefix) return "";
			if (line.startsWith(`${prefix} `)) return line.slice(prefix.length + 1);
			throw new Error(`Invalid JSDoc line prefix: ${line}`);
		})
		.join("\n");
}

function addPrefix(text: string, prefix: string | undefined): string {
	if (prefix === undefined || text === "") return text;
	const newline = text.endsWith("\n") ? "\n" : "";
	const body = newline ? text.slice(0, -1) : text;
	return `${body
		.split("\n")
		.map((line) => (line ? `${prefix} ${line}` : prefix))
		.join("\n")}${newline}`;
}

type TextEdit = {
	start: number;
	end: number;
	text: string;
};

function formatString(raw: string): string {
	const quote = raw[0];
	let singleCost = 0;
	let doubleCost = 0;
	for (let index = 1; index < raw.length - 1; index++) {
		const character = raw[index];
		const next = character === "\\" ? raw[index + 1] : character;
		if (next === "'") singleCost++;
		if (next === '"') doubleCost++;
		if (character === "\\") index++;
	}
	const preferred = doubleCost <= singleCost ? '"' : "'";
	if (preferred === quote) return raw;
	let text = preferred;
	for (let index = 1; index < raw.length - 1; index++) {
		const character = raw[index];
		if (character === "\\") {
			const next = raw[index + 1];
			text += next === quote ? next : `\\${next}`;
			index++;
		} else {
			text += character === preferred ? `\\${character}` : character;
		}
	}
	return `${text}${preferred}`;
}

function expressionEdits(
	expression: string,
	extension: "ts" | "js",
): TextEdit[] {
	try {
		const parsed = parseExpression(expression, {
			plugins: extension === "ts" ? ["typescript"] : ["jsx"],
			tokens: true,
		});
		const comments = new Set(
			(parsed.comments ?? []).map((comment) => comment.start),
		);
		const tokens = (parsed.tokens ?? []).filter(
			(token) => !comments.has(token.start),
		);
		const end = tokens.at(-1)?.end ?? parsed.end ?? 0;
		if (expression.slice(end).trim() !== "") return [];
		const edits: TextEdit[] = [];
		function visit(value: unknown): void {
			if (Array.isArray(value)) {
				for (const item of value) visit(item);
				return;
			}
			if (typeof value !== "object" || value === null) return;
			const node = value as Record<string, unknown>;
			if (
				node.type === "StringLiteral" &&
				typeof node.start === "number" &&
				typeof node.end === "number"
			) {
				const raw = expression.slice(node.start, node.end);
				const text = formatString(raw);
				if (text !== raw) {
					edits.push({ start: node.start, end: node.end, text });
				}
				return;
			}
			for (const [key, child] of Object.entries(node)) {
				if (!["loc", "extra", "tokens", "comments"].includes(key)) visit(child);
			}
		}
		visit(parsed);
		return edits;
	} catch {
		return [];
	}
}

function formatComments(code: string, extension: "ts" | "js"): string {
	const parsed = parse(code, {
		sourceType: "module",
		plugins: extension === "ts" ? ["typescript"] : ["jsx"],
	});
	const edits = (parsed.comments ?? []).flatMap((comment) => {
		if (
			comment.type !== "CommentLine" ||
			comment.start == null ||
			comment.end == null
		) {
			return [];
		}
		const raw = code.slice(comment.start, comment.end);
		if (!raw.startsWith("// ") || (!raw.includes("'") && !raw.includes('"'))) {
			return [];
		}
		const start = comment.start + 3;
		return expressionEdits(raw.slice(3), extension).map((edit) => ({
			start: start + edit.start,
			end: start + edit.end,
			text: edit.text,
		}));
	});
	for (const edit of edits.toSorted((a, b) => b.start - a.start)) {
		code = `${code.slice(0, edit.start)}${edit.text}${code.slice(edit.end)}`;
	}
	return code;
}

function makeBlock(
	document: Document,
	rows: Line[],
	open: number,
	close: number,
	extension: "ts" | "js",
	prefix?: string,
): Block {
	const start = rows[open].next;
	const end = rows[close].start;
	const text = document.text.slice(start, end);
	return {
		file: document.file,
		line: open + 2,
		extension,
		start,
		end,
		source: prefix === undefined ? text : stripPrefix(text, prefix),
		prefix,
	};
}

function markdownBlocks(document: Document): Block[] {
	const rows = lines(document.text);
	for (let open = 0; open < rows.length; open++) {
		const match = rows[open].text.match(
			/^```(ts|typescript|js|javascript)[ \t]*$/,
		);
		if (!match) continue;
		for (let close = open + 1; close < rows.length; close++) {
			if (!/^```[ \t]*$/.test(rows[close].text)) continue;
			document.blocks.push(
				makeBlock(
					document,
					rows,
					open,
					close,
					match[1].startsWith("t") ? "ts" : "js",
				),
			);
			open = close;
			break;
		}
	}
	return document.blocks;
}

function docFence(line: Line): RegExpMatchArray | null {
	return line.text.match(
		/^([ \t]*\*) ?```(ts|typescript|js|javascript)[ \t]*$/,
	);
}

function docFenceClose(line: Line, prefix: string): boolean {
	const text = line.text.trimEnd();
	return text === `${prefix}\`\`\`` || text === `${prefix} \`\`\``;
}

function docTag(line: Line, prefix: string): boolean {
	return (
		line.text.startsWith(`${prefix} @`) || line.text.startsWith(`${prefix}@`)
	);
}

function sourceBlocks(document: Document): Block[] {
	const rows = lines(document.text);
	let inDoc = false;
	for (let open = 0; open < rows.length; open++) {
		const line = rows[open];
		if (!inDoc) {
			if (line.text.includes("/**")) inDoc = true;
			else continue;
		}
		const fence = docFence(line);
		if (fence) {
			const prefix = fence[1];
			for (let close = open + 1; close < rows.length; close++) {
				if (!docFenceClose(rows[close], prefix)) continue;
				document.blocks.push(
					makeBlock(
						document,
						rows,
						open,
						close,
						fence[2].startsWith("t") ? "ts" : "js",
						prefix,
					),
				);
				open = close;
				break;
			}
		} else {
			const example = line.text.match(/^([ \t]*\*) ?@example[ \t]*$/);
			if (example && !/^[ \t]*\* ?```/.test(rows[open + 1].text)) {
				const prefix = example[1];
				let close = open + 1;
				while (
					close < rows.length &&
					!docTag(rows[close], prefix) &&
					!rows[close].text.includes("*/")
				) {
					close++;
				}
				let codeEnd = close;
				while (
					codeEnd > open + 1 &&
					rows[codeEnd - 1].text.trimEnd() === prefix
				) {
					codeEnd--;
				}
				if (codeEnd > open + 1) {
					document.blocks.push(
						makeBlock(document, rows, open, codeEnd, "ts", prefix),
					);
				}
			}
		}
		if (rows[open].text.includes("*/")) inDoc = false;
	}
	return document.blocks;
}

function readDocument(file: string): Document {
	const path = join(root, file);
	const document: Document = {
		file,
		path,
		text: readFileSync(path, "utf8"),
		blocks: [],
	};
	if (file.endsWith(".md")) markdownBlocks(document);
	else sourceBlocks(document);
	return document;
}

const sourceFiles = readdirSync(join(root, "src"), {
	recursive: true,
	encoding: "utf8",
})
	.filter((file) => file.endsWith(".ts"))
	.toSorted()
	.map((file) => join("src", file));
const documents = ["README.md", "docs/design.md", ...sourceFiles].map(
	readDocument,
);
const blocks = documents.flatMap((document) => document.blocks);
const temp = mkdtempSync(join(root, "scripts", "format-examples-"));
const invalid = new Set<Block>();
let failed = false;

try {
	for (const [index, block] of blocks.entries()) {
		block.temp = join(temp, `${index}.${block.extension}`);
		writeFileSync(block.temp, block.source);
	}
	if (blocks.length > 0) {
		const result = spawnSync(
			join(root, "node_modules", ".bin", "biome"),
			[
				"format",
				"--write",
				`--config-path=${join(root, "biome.json")}`,
				"--reporter=json",
				"--max-diagnostics=none",
				temp,
			],
			{ cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
		);
		if (result.error) throw result.error;
		const report = JSON.parse(result.stdout) as {
			diagnostics?: BiomeDiagnostic[];
		};
		const diagnostics = report.diagnostics ?? [];
		const reported = new Set<string>();
		for (const diagnostic of diagnostics) {
			if (diagnostic.severity !== "error" || diagnostic.category !== "parse") {
				continue;
			}
			const path = diagnostic.location?.path;
			const block = blocks.find(
				(candidate) =>
					candidate.temp !== undefined &&
					resolve(root, path ?? "") === resolve(candidate.temp),
			);
			if (!block) continue;
			invalid.add(block);
			failed = true;
			const line =
				block.line + Math.max(1, diagnostic.location?.start?.line ?? 1) - 1;
			const message = `${block.file}:${line}: ${diagnostic.message}`;
			if (!reported.has(message)) {
				console.error(message);
				reported.add(message);
			}
		}
		const unexpected = diagnostics.filter(
			(diagnostic) =>
				diagnostic.severity === "error" &&
				diagnostic.category !== "parse" &&
				!blocks.some(
					(block) =>
						invalid.has(block) &&
						block.temp !== undefined &&
						resolve(root, diagnostic.location?.path ?? "") ===
							resolve(block.temp),
				),
		);
		if (unexpected.length > 0 || (result.status !== 0 && invalid.size === 0)) {
			throw new Error(
				[
					...unexpected.map((diagnostic) => diagnostic.message),
					result.stderr.trim(),
				]
					.filter(Boolean)
					.join("\n"),
			);
		}
	}

	for (const block of blocks) {
		if (invalid.has(block) || block.temp === undefined) continue;
		const formatted = addPrefix(
			formatComments(readFileSync(block.temp, "utf8"), block.extension),
			block.prefix,
		);
		const document = documents.find(
			(candidate) => candidate.file === block.file,
		);
		if (
			!document ||
			formatted === document.text.slice(block.start, block.end)
		) {
			continue;
		}
		block.replacement = formatted;
	}

	for (const document of documents) {
		const changed = document.blocks.filter(
			(block) => block.replacement !== undefined,
		);
		for (const block of changed) console.log(`${block.file}:${block.line}`);
		if (!write || changed.length === 0) continue;
		let text = document.text;
		for (const block of changed.toSorted((a, b) => b.start - a.start)) {
			text = `${text.slice(0, block.start)}${block.replacement}${text.slice(block.end)}`;
		}
		writeFileSync(document.path, text);
	}
} finally {
	rmSync(temp, { recursive: true, force: true });
}

if (
	failed ||
	(!write && blocks.some((block) => block.replacement !== undefined))
) {
	process.exitCode = 1;
}
