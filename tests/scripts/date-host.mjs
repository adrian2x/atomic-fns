import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (process.argv[2] === "--runtime") {
	// Fail if the host ignored TZ instead of exercising distinct local clocks.
	assert.equal(
		Intl.DateTimeFormat().resolvedOptions().timeZone,
		process.env.TZ,
	);
	const { DateTime: dateDateTime } = await import("atomic-fns/date");
	const { DateTime } = await import("atomic-fns");
	assert.equal(DateTime, dateDateTime);
	await import("./date-runtime.mjs");
	const floating = DateTime.parse("2024-01-31T09:30:15.123");
	const plain = Temporal.PlainDateTime.from(floating.toISOString());
	assert.equal(plain.toString(), "2024-01-31T09:30:15.123");
	assert.equal(
		DateTime.parse(plain.toString()).toISOString(),
		floating.toISOString(),
	);
	const utc = DateTime.parse("2024-01-31T09:30:15.123Z");
	const instant = utc.toDate().toTemporalInstant();
	assert.equal(instant.toString(), "2024-01-31T09:30:15.123Z");
	assert.equal(
		DateTime.parse(instant.toString()).toISOString(),
		utc.toISOString(),
	);
	const date = Temporal.PlainDate.from("2024-01-31");
	assert.equal(
		DateTime.parse(date.toString()).toISOString(),
		"2024-01-31T00:00:00.000",
	);
	const time = Temporal.PlainTime.from("09:30:15.123");
	const joined = date.toPlainDateTime(time);
	assert.equal(joined.toString(), "2024-01-31T09:30:15.123");
	assert.equal(
		DateTime.parse(joined.toString()).toISOString(),
		"2024-01-31T09:30:15.123",
	);
	const precise = Temporal.PlainDateTime.from("2024-01-31T09:30:15.1234");
	assert.throws(() => DateTime.parse(precise.toString()), RangeError);
	const hebrew = Temporal.PlainDateTime.from(
		"2024-01-31T09:30:15.123[u-ca=hebrew]",
	);
	assert.throws(() => DateTime.parse(hebrew.toString()), RangeError);
} else {
	const vitest = fileURLToPath(
		new URL("vitest.mjs", import.meta.resolve("vitest/package.json")),
	);
	for (const TZ of ["UTC", "America/New_York"]) {
		console.log(`DateTime in ${TZ}`);
		const options = {
			cwd: new URL("../../", import.meta.url),
			env: { ...process.env, TZ },
			stdio: "inherit",
		};
		execFileSync(
			process.execPath,
			[import.meta.filename, "--runtime"],
			options,
		);
		execFileSync(process.execPath, [vitest, "run", "tests/date/"], options);
	}
}
