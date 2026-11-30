import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PACKAGE_NAME = "atomic-fns";

const {
	TAG,
	RELEASE_PRERELEASE,
	GITHUB_OUTPUT,
	VERSION,
	RUNNER_TEMP,
	TARBALL,
	EXPECTED_SHA256,
} = process.env;

function required(name: string, value: string | undefined): string {
	if (!value) throw new Error(`${name} is not set`);
	return value;
}

switch (process.argv[2]) {
	case "tag": {
		const tag = required("TAG", TAG);
		const match = /^v([0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?)$/.exec(tag);
		if (!match) throw new Error(`release tag '${tag}' is not v<version>`);
		const version = match[1];
		const manifest = JSON.parse(readFileSync("package.json", "utf8"));
		if (manifest.version !== version) {
			throw new Error(
				`tag version ${version} does not match package.json version ${manifest.version}`,
			);
		}
		if (manifest.name !== PACKAGE_NAME) {
			throw new Error(
				`package.json is named ${manifest.name}, expected ${PACKAGE_NAME}`,
			);
		}
		const prerelease = version.includes("-");
		if (RELEASE_PRERELEASE !== String(prerelease)) {
			throw new Error(
				`version ${version} has prerelease=${prerelease}, but the GitHub release has prerelease=${RELEASE_PRERELEASE}`,
			);
		}
		appendFileSync(
			required("GITHUB_OUTPUT", GITHUB_OUTPUT),
			`version=${version}\n`,
		);
		break;
	}
	case "publish": {
		const version = required("VERSION", VERSION);
		const tarball = join(
			required("RUNNER_TEMP", RUNNER_TEMP),
			"package",
			required("TARBALL", TARBALL),
		);
		const bytes = readFileSync(tarball);
		const sha256 = createHash("sha256").update(bytes).digest("hex");
		const tarballIntegrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
		if (sha256 !== required("EXPECTED_SHA256", EXPECTED_SHA256))
			throw new Error("tarball checksum mismatch");
		const manifest = JSON.parse(
			execFileSync("tar", ["-xOzf", tarball, "package/package.json"], {
				encoding: "utf8",
			}),
		);
		if (manifest.name !== PACKAGE_NAME || manifest.version !== version) {
			throw new Error(
				`tarball holds ${manifest.name}@${manifest.version}, expected ${PACKAGE_NAME}@${version}`,
			);
		}
		// Leaving the stable tag implicit lets npm refuse versions lower than latest.
		const tagArgs = version.includes("-") ? ["--tag", "next"] : [];
		const published = spawnSync(
			"npm",
			[
				"publish",
				"--ignore-scripts",
				"--access",
				"public",
				...tagArgs,
				tarball,
			],
			{ stdio: "inherit" },
		);
		if (published.error) throw published.error;
		if (published.status !== 0) {
			const integrity = execFileSync(
				"npm",
				[
					"view",
					`${PACKAGE_NAME}@${version}`,
					"dist.integrity",
					"--registry=https://registry.npmjs.org",
					"--prefer-online",
				],
				{ encoding: "utf8" },
			).trim();
			if (integrity !== tarballIntegrity) {
				throw new Error(
					"published version integrity does not match the packed tarball",
				);
			}
			console.log(
				`${PACKAGE_NAME}@${version} is already published with matching integrity`,
			);
		}
		break;
	}
	default:
		throw new Error("expected tag or publish");
}
