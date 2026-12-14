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

function lines(text: string, start: number): Line[] {
	const parts = text.split("\n");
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
// Recognize container prefixes to diagnose misplaced examples and skip opaque non-code fences.
const FENCE_LINE =
	/^((?:[ \t]*(?:>[ \t]?|(?:[-+*]|\d+[.)])[ \t]+))*)[ \t]*(`{3,}|~{3,})(.*)$/;
const CONTAINER_MARKER = /[ \t]*(?:>[ \t]?|(?:[-+*]|\d+[.)])[ \t]+)/g;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const DOC_PREFIX = /^[ \t]* \* /;
const DOC_TAG = /^@\w+\b/;
const EXAMPLE_CONTENT = "Use a fenced ts or js block for @example content";

let invalidConvention = false;

function conventionError(file: string, line: number, message: string): void {
	console.error(`${file}:${line}: ${message}`);
	invalidConvention = true;
}

function containerContents(
	line: string,
	containers: string[],
): string | undefined {
	for (const container of containers) {
		if (container.includes(">")) {
			const quote = /^ {0,3}>[ \t]?/.exec(line);
			if (!quote) return undefined;
			line = line.slice(quote[0].length);
		} else if (line.trim()) {
			const indent = /^[ \t]*/.exec(line)?.[0].length ?? 0;
			if (indent < container.length) return undefined;
			line = line.slice(container.length);
		}
	}
	return line;
}

function scanFences(
	document: Document,
	text: string,
	start: number,
	firstLine: number,
	jsdoc: boolean,
): void {
	const rows = lines(text, start);
	const contents = rows.map((row, index) => {
		const text = row.text.replace(/\r$/, "");
		if (!jsdoc) return text;
		return index === 0 ? text.trimStart() : text.replace(/^[ \t]*\* ?/, "");
	});

	let inExample = false;
	for (let index = 0; index < rows.length; index++) {
		const open = index;
		const content = contents[open];
		const line = firstLine + open;
		const fence = FENCE_LINE.exec(content);
		if (!fence) {
			if (jsdoc && DOC_TAG.test(content.trimStart())) {
				inExample = /^@example(?:\s|$)/.test(content.trimStart());
				if (!inExample || content.trim() === "@example") continue;
			}
			if (inExample && content.trim()) {
				conventionError(document.file, line, EXAMPLE_CONTENT);
				inExample = false;
			}
			continue;
		}

		const [, containerPrefix, marker, info] = fence;
		const exampleTag = /^(ts|js|typescript|javascript)(?:\s|$)/i.exec(
			info.trimStart(),
		)?.[1];
		if (marker[0] === FENCE[0] && info.includes(FENCE[0])) {
			if (exampleTag)
				conventionError(
					document.file,
					line,
					"Unsupported example fence; use exactly three backticks followed by a TypeScript or JavaScript tag",
				);
			continue;
		}
		const containers = containerPrefix.match(CONTAINER_MARKER) ?? [];
		let close = open + 1;
		let closed = false;
		for (; close < rows.length; close++) {
			const inside = containerContents(contents[close], containers);
			if (inside === undefined) break;
			const end = FENCE_CLOSE.exec(inside)?.[1];
			if (end?.[0] === marker[0] && end.length >= marker.length) {
				closed = true;
				break;
			}
		}
		// If the container ended, scan the boundary line again as a possible opener.
		index = closed ? close : close - 1;
		if (!exampleTag) {
			if (inExample) {
				conventionError(document.file, line, EXAMPLE_CONTENT);
				inExample = false;
			}
			continue;
		}
		const crlf = rows
			.slice(open, index + 1)
			.findIndex((row) => row.text.endsWith("\r"));
		if (crlf !== -1) {
			conventionError(
				document.file,
				line + crlf,
				"CRLF line endings; use LF for example fences",
			);
			continue;
		}
		const opener = rows[open].text;
		const prefix = jsdoc ? opener.match(DOC_PREFIX)?.[0] : "";
		if (
			prefix === undefined ||
			info !== exampleTag.toLowerCase() ||
			opener !== prefix + FENCE + info
		) {
			conventionError(
				document.file,
				line,
				"Unsupported example fence; use exactly three backticks followed by a TypeScript or JavaScript tag at the start of the line or after the JSDoc prefix",
			);
			continue;
		}
		if (!closed || rows[close].text !== prefix + FENCE) {
			conventionError(
				document.file,
				line,
				"Close the example fence with exactly three backticks and the same prefix",
			);
			continue;
		}
		const body = rows.slice(open + 1, close);
		const blankPrefix = prefix.trimEnd();
		const invalid = prefix
			? body.findIndex(
					({ text }) =>
						text !== "" && text !== blankPrefix && !text.startsWith(prefix),
				)
			: -1;
		if (invalid !== -1) {
			conventionError(
				document.file,
				line + invalid + 1,
				"Use the same JSDoc prefix throughout the example fence",
			);
			continue;
		}
		document.blocks.push({
			file: document.file,
			line: line + 1,
			extension: info.startsWith("t") ? "ts" : "js",
			start: rows[open].next,
			end: rows[close].start,
			source: body.map(({ text }) => `${text.slice(prefix.length)}\n`).join(""),
			prefix: jsdoc ? blankPrefix : undefined,
		});
	}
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
		scanFences(
			document,
			document.text.slice(start + 3, end - 2),
			start + 3,
			loc.start.line,
			true,
		);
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
	if (file.endsWith(".md")) scanFences(document, document.text, 0, 1, false);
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
		const formatted = addPrefix(
			requoteCommentStrings(readFileSync(tempFile, "utf8"), block.extension),
			block.prefix,
		);
		const original = document.text.slice(block.start, block.end);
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
	invalidConvention ||
	invalid.size > 0 ||
	(!write && examples.some(({ block }) => block.replacement !== undefined))
) {
	process.exitCode = 1;
}
