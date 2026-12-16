import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, firefox, webkit } from "playwright";

const root = new URL("../../../", import.meta.url);
const fixture = "/tests/scripts/runtime-smoke.mjs";
const dateFixture = "/tests/scripts/date-runtime.mjs";
const isolatedFixture = "/tests/scripts/browser-smoke/shared-buffer.mjs";
const server = createServer(async (request, response) => {
	const path = request.url;
	const isolated = path === "/isolated/" || path === "/isolated/worker.js";
	if (isolated) {
		response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
		response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
	}
	if (path === "/" || path === "/isolated/") {
		response.setHeader("Content-Type", "text/html");
		response.end("<!doctype html><title>atomic-fns smoke test</title>");
		return;
	}
	response.setHeader("Content-Type", "text/javascript");
	if (path === "/worker.js" || path === "/isolated/worker.js") {
		response.end(`
			import "${isolated ? isolatedFixture : fixture}";
			if (crossOriginIsolated !== ${isolated})
				throw new Error("Unexpected worker isolation state");
			postMessage("ok");
		`);
		return;
	}
	if (
		path === fixture ||
		path === dateFixture ||
		path === isolatedFixture ||
		/^\/dist\/(?:[\w-]+\/)*[\w-]+\.js$/.test(path)
	) {
		response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
		try {
			response.end(await readFile(new URL(path.slice(1), root)));
			return;
		} catch {
			// A missing build artifact fails the browser's module import.
		}
	}
	response.writeHead(404).end();
});
server.listen(0, "127.0.0.1");

async function smokePage(page, url, path, isolated) {
	await page.goto(url);
	await page.evaluate(
		async ({ path, isolated }) => {
			if (crossOriginIsolated !== isolated)
				throw new Error("Unexpected page isolation state");
			await import(path);
			const { hash, isEqual } = await import("/dist/index.js");
			const frame = document.createElement("iframe");
			document.body.append(frame);
			try {
				const { DOMException: ForeignDOMException } = frame.contentWindow;
				const aborted = new ForeignDOMException("Aborted", "AbortError");
				const matching = new ForeignDOMException("Aborted", "AbortError");
				const cancelled = new ForeignDOMException("Cancelled", "AbortError");
				if (aborted instanceof Object)
					throw new Error("Expected a foreign DOMException");
				if (!isEqual(aborted, matching) || hash(aborted) !== hash(matching))
					throw new Error("Expected equal foreign DOMExceptions to match");
				if (isEqual(aborted, cancelled))
					throw new Error("Expected foreign DOMException messages to differ");
			} finally {
				frame.remove();
			}
		},
		{ path, isolated },
	);
	await page.evaluate(() => {
		return new Promise((resolve, reject) => {
			const worker = new Worker("./worker.js", { type: "module" });
			const timer = setTimeout(() => {
				worker.terminate();
				reject(new Error("Worker smoke test timed out"));
			}, 10_000);
			worker.onmessage = ({ data }) => {
				clearTimeout(timer);
				worker.terminate();
				if (data === "ok") resolve();
				else reject(new Error(`Unexpected worker response: ${data}`));
			};
			worker.onerror = ({ message }) => {
				clearTimeout(timer);
				worker.terminate();
				reject(new Error(message || "Worker smoke test failed"));
			};
		});
	});
}

async function smokeHttpCrypto(page, url) {
	// Loopback is trustworthy even over HTTP. Serve the same build at an ordinary origin.
	await page.route("http://atomic.test/**", async (route) => {
		const { pathname } = new URL(route.request().url());
		const response = await route.fetch({ url: url + pathname });
		await route.fulfill({ response });
	});
	await page.goto("http://atomic.test/");
	await page.evaluate(async () => {
		if (isSecureContext) throw new Error("Expected an insecure HTTP page");
		const { digest } = await import("/dist/index.js");
		await digest("SHA-256", "abc").then(
			() => {
				throw new Error("Expected digest to reject over HTTP");
			},
			(error) => {
				if (!(error instanceof TypeError)) throw error;
			},
		);
	});
}

async function smoke(engine, url) {
	const browser = await engine.launch();
	try {
		const page = await browser.newPage();
		await smokePage(page, url, fixture, false);
		await smokePage(page, `${url}/isolated/`, isolatedFixture, true);
		await smokeHttpCrypto(page, url);
		console.log(`${engine.name()} page and worker smoke passed`);
	} finally {
		await browser.close();
	}
}

try {
	await once(server, "listening");
	const url = `http://127.0.0.1:${server.address().port}`;
	const failures = [];
	for (const engine of [chromium, firefox, webkit]) {
		try {
			await smoke(engine, url);
		} catch (cause) {
			failures.push(new Error(`${engine.name()} smoke failed`, { cause }));
		}
	}
	if (failures.length)
		throw new AggregateError(failures, "Browser smoke failed");
} finally {
	server.close();
}
