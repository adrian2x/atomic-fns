import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	mkdtempSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const directories: string[] = [];

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.doUnmock("node:child_process");
	for (const directory of directories.splice(0))
		rmSync(directory, { recursive: true, force: true });
});

function fixture(version = "3.2.1", name = "atomic-fns") {
	const directory = mkdtempSync(join(tmpdir(), "atomic-release-"));
	directories.push(directory);
	mkdirSync(join(directory, "package"));
	const manifest = JSON.stringify({ name, version });
	writeFileSync(join(directory, "package/package.json"), manifest);
	const tarball = join(directory, "package/release.tgz");
	execFileSync("tar", [
		"-czf",
		tarball,
		"-C",
		directory,
		"package/package.json",
	]);
	const bytes = readFileSync(tarball);
	const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
	const registry: {
		integrity?: string;
		tag?: string;
		explicitTag?: boolean;
		ignoreScripts?: boolean;
		access?: string;
		rejectPublish?: boolean;
		loseResponse?: boolean;
	} = {};
	const env = {
		...process.env,
		RUNNER_TEMP: directory,
		TARBALL: "release.tgz",
		VERSION: version,
		EXPECTED_SHA256: createHash("sha256").update(bytes).digest("hex"),
	};
	return {
		env,
		integrity,
		registry,
		publish: async () => {
			vi.resetModules();
			vi.stubGlobal("process", {
				...process,
				env,
				argv: [process.execPath, "release.ts", "publish"],
			});
			vi.doMock("node:child_process", () => ({
				execFileSync: (
					file: string,
					args: string[],
					options: { encoding: "utf8" },
				) => {
					if (file !== "npm") return execFileSync(file, args, options);
					const isIntegrityLookup =
						args[0] === "view" &&
						args[1] === `atomic-fns@${env.VERSION}` &&
						args[2] === "dist.integrity";
					if (!isIntegrityLookup || !registry.integrity) {
						throw new Error("registry lookup failed");
					}
					return `${registry.integrity}\n`;
				},
				spawnSync: (file: string, args: string[]) => {
					const isPublish = file === "npm" && args[0] === "publish";
					if (!isPublish) return { status: 1 };
					if (registry.integrity || registry.rejectPublish) {
						return { status: 1 };
					}
					registry.integrity = `sha512-${createHash("sha512")
						.update(readFileSync(args[args.length - 1]))
						.digest("base64")}`;
					registry.tag = args.includes("--tag")
						? args[args.indexOf("--tag") + 1]
						: "latest";
					registry.explicitTag = args.includes("--tag");
					registry.ignoreScripts = args.includes("--ignore-scripts");
					registry.access = args[args.indexOf("--access") + 1];
					return { status: registry.loseResponse ? 1 : 0 };
				},
			}));
			const output: string[] = [];
			vi.spyOn(console, "log").mockImplementation((text) =>
				output.push(String(text)),
			);
			try {
				await import("../scripts/release.ts");
				return { status: 0, stdout: output.join("\n"), stderr: "" };
			} catch (error) {
				return { status: 1, stdout: output.join("\n"), stderr: String(error) };
			}
		},
	};
}

describe("release tag", () => {
	const stable = {
		version: "3.2.1",
		tag: "v3.2.1",
		prerelease: "false",
		name: "atomic-fns",
	};
	const rc = {
		...stable,
		version: "3.2.1-rc.4",
		tag: "v3.2.1-rc.4",
		prerelease: "true",
	};

	it.each([
		{ ...stable, error: "" },
		{ ...rc, error: "" },
		{ ...stable, tag: "3.2.1", error: "not v<version>" },
		{ ...stable, name: "another-package", error: "expected atomic-fns" },
		{
			...stable,
			tag: "v3.2.2",
			error: "tag version 3.2.2 does not match package.json version 3.2.1",
		},
		{
			...stable,
			prerelease: "true",
			error: "but the GitHub release has prerelease=true",
		},
		{
			...rc,
			prerelease: "false",
			error: "but the GitHub release has prerelease=false",
		},
	])(
		"$name $tag prerelease=$prerelease",
		({ name, version, tag, prerelease, error }) => {
			const directory = mkdtempSync(join(tmpdir(), "atomic-release-cli-"));
			directories.push(directory);
			writeFileSync(
				join(directory, "package.json"),
				JSON.stringify({ name, version }),
			);
			const output = join(directory, "output");
			const script = join(import.meta.dirname, "../scripts/release.ts");
			const result = spawnSync(process.execPath, [script, "tag"], {
				cwd: directory,
				env: {
					...process.env,
					TAG: tag,
					RELEASE_PRERELEASE: prerelease,
					GITHUB_OUTPUT: output,
				},
				encoding: "utf8",
			});

			expect(result.status, result.stderr).toBe(error ? 1 : 0);
			expect(result.stdout).toBe("");
			if (error) {
				expect(result.stderr).toContain(error);
			} else {
				expect(result.stderr).toBe("");
				expect(readFileSync(output, "utf8")).toBe(`version=${version}\n`);
			}
		},
	);
});

describe("release publishing", () => {
	it.each([
		["3.2.1", "latest", false],
		["3.2.1-rc.4", "next", true],
	])("publishes %s to %s", async (version, tag, explicitTag) => {
		const release = fixture(version);

		const result = await release.publish();

		expect(result.status, result.stderr).toBe(0);
		expect(release.registry).toEqual({
			integrity: release.integrity,
			tag,
			explicitTag,
			ignoreScripts: true,
			access: "public",
		});
	});

	it("refuses a changed tarball", async () => {
		const release = fixture();
		release.env.EXPECTED_SHA256 = "0".repeat(64);

		const result = await release.publish();

		expect(result.status).not.toBe(0);
		expect(result.stderr).toContain("tarball checksum mismatch");
		expect(release.registry).toEqual({});
	});

	it.each([
		["3.2.1", "another-package"],
		["3.2.2", "atomic-fns"],
	])("refuses the wrong tarball identity %s %s", async (version, name) => {
		const release = fixture(version, name);
		release.env.VERSION = "3.2.1";

		const result = await release.publish();

		expect(result.status).not.toBe(0);
		expect(result.stderr).toContain("expected atomic-fns@3.2.1");
		expect(release.registry).toEqual({});
	});

	it.each(["already published", "lost response"])(
		"accepts matching registry integrity after %s",
		async (reason) => {
			const release = fixture();
			if (reason === "already published")
				release.registry.integrity = release.integrity;
			else release.registry.loseResponse = true;

			const result = await release.publish();

			expect(result.status, result.stderr).toBe(0);
			expect(result.stdout).toContain(
				"already published with matching integrity",
			);
			expect(release.registry.integrity).toBe(release.integrity);
			if (reason === "already published") {
				expect(release.registry).toEqual({ integrity: release.integrity });
			}
		},
	);

	it.each([
		{
			state: { integrity: "sha512-different" },
			error: "integrity does not match",
		},
		{ state: { rejectPublish: true }, error: "registry lookup failed" },
	])("fails closed on $error", async ({ state, error }) => {
		const release = fixture();
		Object.assign(release.registry, state);

		const result = await release.publish();

		expect(result.status).toBe(1);
		expect(result.stderr).toContain(error);
		expect(result.stdout).not.toContain(
			"already published with matching integrity",
		);
		expect(release.registry).toStrictEqual(state);
	});
});
