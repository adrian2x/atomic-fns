import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium, firefox, webkit } from "playwright";

const root = new URL("../../../", import.meta.url);
const fixture = "/tests/scripts/runtime-smoke.mjs";
const server = createServer(async (request, response) => {
	const path = request.url;
	if (path === "/") {
		response.setHeader("Content-Type", "text/html");
		response.end("<!doctype html><title>atomic-fns smoke test</title>");
		return;
	}
	response.setHeader("Content-Type", "text/javascript");
	if (path === "/worker.js") {
		response.end(`import "${fixture}"; postMessage("ok");`);
		return;
	}
	if (path === fixture || /^\/dist\/(?:[\w-]+\/)*[\w-]+\.js$/.test(path)) {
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

async function smoke(engine, url) {
	const browser = await engine.launch();
	try {
		const page = await browser.newPage();
		await page.goto(url);
		await page.evaluate((path) => import(path), fixture);
		await page.evaluate(() => {
			return new Promise((resolve, reject) => {
				const worker = new Worker("/worker.js", { type: "module" });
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
