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
	indent?: string;
	inline?: boolean;
	replacement?: string;
};

type Document = {
	file: string;
	path: string;
	text: string;
	blocks: Block[];
};

type Example = {
	document: Document;
	block: Block;
	tempFile: string;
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

const LINE_COMMENT = "// ";

const write = process.argv.includes("--write");

function lines(text: string): Line[] {
	const parts = text.split("\n");
	let start = 0;
	return parts.map((part, index) => {
		const line = {
			text: part.endsWith("\r") ? part.slice(0, -1) : part,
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
		const unescaped = character === "\\" ? raw[index + 1] : character;
		if (unescaped === "'") singleCost++;
		if (unescaped === '"') doubleCost++;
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
	let parsed: ReturnType<typeof parseExpression>;
	try {
		parsed = parseExpression(expression, {
			plugins: extension === "ts" ? ["typescript"] : ["jsx"],
			tokens: true,
		});
	} catch {
		return [];
	}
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
}

function requoteCommentStrings(code: string, extension: "ts" | "js"): string {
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
		if (
			!raw.startsWith(LINE_COMMENT) ||
			(!raw.includes("'") && !raw.includes('"'))
		) {
			return [];
		}
		const start = comment.start + LINE_COMMENT.length;
		return expressionEdits(raw.slice(LINE_COMMENT.length), extension).map(
			(edit) => ({
				start: start + edit.start,
				end: start + edit.end,
				text: edit.text,
			}),
		);
	});
	for (const edit of edits.toSorted((a, b) => b.start - a.start)) {
		code = `${code.slice(0, edit.start)}${edit.text}${code.slice(edit.end)}`;
	}
	return code;
}

const FENCE = "```";

const EXTENSION_OF_FENCE_TAG: Record<string, "ts" | "js"> = {
	ts: "ts",
	typescript: "ts",
	js: "js",
	javascript: "js",
};

const FENCE_TAGS = Object.keys(EXTENSION_OF_FENCE_TAG).join("|");
const MARKDOWN_FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const DOC_FENCE = new RegExp(`^([ \\t]*\\*) ?${FENCE}(${FENCE_TAGS})[ \\t]*$`);

function makeBlock(
	document: Document,
	rows: Line[],
	open: number,
	close: number,
	extension: "ts" | "js",
	prefix?: string,
): Block {
	const start = rows[open].next;
	const end = rows[close]?.start ?? document.text.length;
	const text = document.text.slice(start, end).replaceAll("\r\n", "\n");
	// `open` counts rows from 0 while line numbers start at 1, and the code starts on the row after
	// the fence.
	const firstCodeLine = open + 2;
	return {
		file: document.file,
		line: firstCodeLine,
		extension,
		start,
		end,
		source: prefix === undefined ? text : stripPrefix(text, prefix),
		prefix,
	};
}

function markdownBlocks(document: Document): void {
	const rows = lines(document.text);
	for (let open = 0; open < rows.length; open++) {
		const match = rows[open].text.match(MARKDOWN_FENCE);
		if (!match) continue;
		const [, indent, marker, info] = match;
		if (marker[0] === "`" && info.includes("`")) continue;
		let close = open + 1;
		for (; close < rows.length; close++) {
			const end = /^(?: {0,3})(`{3,}|~{3,})[ \t]*$/.exec(rows[close].text)?.[1];
			if (end?.[0] === marker[0] && end.length >= marker.length) break;
		}
		const tag = info.trim().split(/\s+/, 1)[0];
		if (Object.hasOwn(EXTENSION_OF_FENCE_TAG, tag)) {
			const block = makeBlock(
				document,
				rows,
				open,
				close,
				EXTENSION_OF_FENCE_TAG[tag],
			);
			block.indent = indent;
			block.source = block.source.replace(
				new RegExp(`^ {0,${indent.length}}`, "gm"),
				"",
			);
			document.blocks.push(block);
		}
		open = close;
	}
}

function docFence(line: Line): RegExpMatchArray | null {
	return line.text.match(DOC_FENCE);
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

function sourceBlocks(document: Document): void {
	const ast = parse(document.text, {
		sourceType: "module",
		plugins: ["typescript"],
	});
	for (const comment of ast.comments ?? []) {
		if (comment.type !== "CommentBlock" || !comment.value.startsWith("*"))
			continue;
		const { start, end, loc } = comment;
		if (start == null || end == null || loc == null) continue;
		const local: Document = {
			...document,
			text: document.text.slice(start, end - 2),
			blocks: [],
		};
		docBlocks(local, loc.start.column);
		for (const block of local.blocks) {
			block.start += start;
			block.end += start;
			block.line += loc.start.line - 1;
			document.blocks.push(block);
		}
	}
}

function docBlocks(document: Document, startColumn: number): void {
	const rows = lines(document.text);
	for (let open = 0; open < rows.length; open++) {
		const line = rows[open];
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
						EXTENSION_OF_FENCE_TAG[fence[2]],
						prefix,
					),
				);
				open = close;
				break;
			}
		} else {
			const example = line.text.match(
				/^([ \t]*\*|\/\*\*) ?@example(?:[ \t]+(.*))?$/,
			);
			const inline = example?.[2]?.trimEnd();
			if (example && inline) {
				const start = line.start + line.text.length - example[2].length;
				document.blocks.push({
					file: document.file,
					line: open + 1,
					extension: "ts",
					start,
					end: start + inline.length,
					source: inline,
					inline: true,
					prefix: open === 0 ? `${" ".repeat(startColumn + 1)}*` : example[1],
				});
			} else if (
				example &&
				!/^[ \t]*\* ?```/.test(rows[open + 1]?.text ?? "")
			) {
				const prefix = example[1];
				let close = open + 1;
				while (
					close < rows.length &&
					!docTag(rows[close], prefix) &&
					rows[close].text.startsWith(prefix)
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
				open = close - 1;
			}
		}
	}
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
// Biome only formats paths under `files.includes` in biome.json, so the temp dir stays in scripts/.
const temp = mkdtempSync(join(root, "scripts", "format-examples-"));
const examples: Example[] = documents
	.flatMap((document) => document.blocks.map((block) => ({ document, block })))
	.map(({ document, block }, index) => ({
		document,
		block,
		tempFile: join(temp, `${index}.${block.extension}`),
	}));
const exampleByTempPath = new Map(
	examples.map((example) => [resolve(example.tempFile), example]),
);
const invalid = new Set<Block>();

function exampleOf(diagnostic: BiomeDiagnostic): Example | undefined {
	return exampleByTempPath.get(resolve(root, diagnostic.location?.path ?? ""));
}

try {
	for (const { block, tempFile } of examples) {
		writeFileSync(tempFile, block.source);
	}
	if (examples.length > 0) {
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
			const example = exampleOf(diagnostic);
			if (!example) continue;
			const { block } = example;
			invalid.add(block);
			const line =
				block.line + Math.max(1, diagnostic.location?.start?.line ?? 1) - 1;
			const message = `${block.file}:${line}: ${diagnostic.message}`;
			if (!reported.has(message)) {
				console.error(message);
				reported.add(message);
			}
		}
		const unexpected = diagnostics.filter((diagnostic) => {
			const example = exampleOf(diagnostic);
			return (
				diagnostic.severity === "error" &&
				diagnostic.category !== "parse" &&
				!(example && invalid.has(example.block))
			);
		});
		const unexplainedFailure = result.status !== 0 && invalid.size === 0;
		if (unexpected.length > 0 || unexplainedFailure) {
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

	for (const { document, block, tempFile } of examples) {
		if (invalid.has(block)) continue;
		let formatted = requoteCommentStrings(
			readFileSync(tempFile, "utf8"),
			block.extension,
		);
		if (block.inline) {
			const [first, ...rest] = formatted.trimEnd().split("\n");
			formatted = rest.length
				? `${first}\n${addPrefix(rest.join("\n"), block.prefix)}`
				: first;
		} else {
			formatted = addPrefix(formatted, block.prefix);
			if (block.indent) formatted = formatted.replace(/^(?=.)/gm, block.indent);
		}
		const original = document.text.slice(block.start, block.end);
		if (original.includes("\r\n"))
			formatted = formatted.replaceAll("\n", "\r\n");
		if (formatted === original) continue;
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
	invalid.size > 0 ||
	(!write && examples.some(({ block }) => block.replacement !== undefined))
) {
	process.exitCode = 1;
}
