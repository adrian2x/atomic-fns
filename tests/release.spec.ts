import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	copyFileSync,
	existsSync,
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
const releaseScript = new URL("../scripts/release.ts", import.meta.url);

function tempDirectory() {
	const directory = mkdtempSync(join(tmpdir(), "atomic-release-"));
	directories.push(directory);
	return directory;
}

afterEach(() => {
	vi.doUnmock("node:child_process");
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	for (const directory of directories.splice(0))
		rmSync(directory, { recursive: true, force: true });
});

function validateTag({
	version = "3.2.1",
	name = "atomic-fns",
	tag = `v${version}`,
	prerelease = version.includes("-"),
}: {
	version?: string;
	name?: string;
	tag?: string;
	prerelease?: boolean;
}) {
	const cwd = tempDirectory();
	writeFileSync(join(cwd, "package.json"), JSON.stringify({ name, version }));
	const script = join(cwd, "release.mts");
	copyFileSync(releaseScript, script);
	const output = join(cwd, "output");
	const result = spawnSync(process.execPath, [script, "tag"], {
		cwd,
		env: {
			...process.env,
			TAG: tag,
			RELEASE_PRERELEASE: String(prerelease),
			GITHUB_OUTPUT: output,
		},
		encoding: "utf8",
	});
	return { result, output };
}

describe("release tag validation", () => {
	it.each(["3.2.1", "3.2.1-rc.4"])(
		"passes the verified version %s to the workflow",
		(version) => {
			const { result, output } = validateTag({ version });
			expect(result.status, result.stderr).toBe(0);
			expect(readFileSync(output, "utf8")).toBe(`version=${version}\n`);
		},
	);

	it.each([
		{ reason: "a tag without v", tag: "3.2.1" },
		{ reason: "a tag for another version", tag: "v3.2.2" },
		{ reason: "another package", name: "another-package" },
		{ reason: "a stable version marked prerelease", prerelease: true },
		{
			reason: "a prerelease marked stable",
			version: "3.2.1-rc.4",
			prerelease: false,
		},
	])("blocks $reason before handing off a version", (options) => {
		const { result, output } = validateTag(options);
		expect(result.status).toBe(1);
		expect(existsSync(output)).toBe(false);
	});
});

function packedRelease({
	version = "3.2.1",
	name = "atomic-fns",
	packedVersion = version,
	changed = false,
	publishStatus = 0,
	registry = "unavailable",
}: {
	version?: string;
	name?: string;
	packedVersion?: string;
	changed?: boolean;
	publishStatus?: number;
	registry?: "matching" | "different" | "unavailable";
} = {}) {
	const directory = tempDirectory();
	mkdirSync(join(directory, "package"));
	writeFileSync(
		join(directory, "package/package.json"),
		JSON.stringify({ name, version: packedVersion }),
	);
	const tarball = join(directory, "package/release.tgz");
	execFileSync("tar", [
		"-czf",
		tarball,
		"-C",
		directory,
		"package/package.json",
	]);
	const bytes = readFileSync(tarball);
	const checksum = createHash("sha256").update(bytes).digest("hex");
	const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
	if (changed) writeFileSync(tarball, Buffer.concat([bytes, Buffer.from([0])]));
	vi.stubEnv("VERSION", version);
	vi.stubEnv("RUNNER_TEMP", directory);
	vi.stubEnv("TARBALL", "release.tgz");
	vi.stubEnv("EXPECTED_SHA256", checksum);
	vi.stubGlobal("process", {
		...process,
		argv: [process.execPath, "release.ts", "publish"],
	});

	const publish = vi.fn((_command: string, _args: string[]) => ({
		status: publishStatus,
	}));
	vi.doMock("node:child_process", () => ({
		spawnSync: publish,
		execFileSync: (
			command: string,
			args: string[],
			options: { encoding: "utf8" },
		) => {
			if (command === "tar") return execFileSync(command, args, options);
			if (
				command !== "npm" ||
				args[0] !== "view" ||
				args[1] !== `atomic-fns@${version}` ||
				args[2] !== "dist.integrity" ||
				registry === "unavailable"
			)
				throw new Error("Cannot verify the registry artifact");
			return registry === "matching" ? `${integrity}\n` : "sha512-other\n";
		},
	}));
	vi.resetModules();
	return { publish, tarball, run: () => import("../scripts/release.ts") };
}

describe("release publishing", () => {
	it.each([
		{ version: "3.2.1", tag: undefined },
		{ version: "3.2.1-rc.4", tag: "next" },
	])(
		"sends $version to npm with safe publish options",
		async ({ version, tag }) => {
			const { publish, tarball, run } = packedRelease({ version });
			await run();
			expect(publish).toHaveBeenCalledOnce();
			const [[command, args]] = publish.mock.calls;
			expect(command).toBe("npm");
			expect(args[0]).toBe("publish");
			expect(args.at(-1)).toBe(tarball);
			expect(args).toContain("--ignore-scripts");
			expect(args[args.indexOf("--access") + 1]).toBe("public");
			const tagIndex = args.indexOf("--tag");
			expect(tagIndex < 0 ? undefined : args[tagIndex + 1]).toBe(tag);
		},
	);

	it.each([
		{ reason: "a changed tarball", changed: true },
		{ reason: "another package", name: "another-package" },
		{ reason: "another version", packedVersion: "3.2.2" },
	])("refuses $reason before attempting publication", async (options) => {
		const { publish, run } = packedRelease(options);
		await expect(run()).rejects.toThrow();
		expect(publish).not.toHaveBeenCalled();
	});

	it("accepts a failed publish when the registry already has the same bytes", async () => {
		await packedRelease({ publishStatus: 1, registry: "matching" }).run();
	});

	it.each(["different", "unavailable"] as const)(
		"rejects a failed publish when registry integrity is %s",
		async (registry) => {
			await expect(
				packedRelease({ publishStatus: 1, registry }).run(),
			).rejects.toThrow();
		},
	);
});
