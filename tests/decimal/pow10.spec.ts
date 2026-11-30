import { describe, expect, it, vi } from "vitest";
import { seededRandom } from "./helpers.ts";

type Pow10Module = typeof import("../../src/decimal/internal/pow10.ts");

/**
 * A fresh copy of the module, so each test starts with empty tables regardless of what ran before.
 */
async function freshPow10(): Promise<Pow10Module> {
	vi.resetModules();
	return import("../../src/decimal/internal/pow10.ts");
}

describe("powers of ten", () => {
	it("matches repeated powers and square powers", async () => {
		const m = await freshPow10();
		expect(m.pow10(300)).toBe(10n ** 300n);
		expect(m.pow10Squares()[13]).toBe(10n ** 8192n);
		expect(m.getPow10CachedDigits()).toBeLessThan(27_000);
	});

	it("match 10n ** k on boundaries and 100 seeded exponents", async () => {
		const m = await freshPow10();
		const next = seededRandom(0xdec1a1);
		for (const k of [
			0, 1, 63, 64, 65, 1023, 1024, 1025, 8191, 8192, 8193, 16_383, 16_384,
			16_385, 32_767,
		]) {
			expect(m.pow10(k)).toBe(10n ** BigInt(k));
		}
		for (let n = 0; n < 100; n++) {
			const k = next() % 32_768;
			expect(m.pow10(k)).toBe(10n ** BigInt(k));
		}
		expect(m.getPow10CachedDigits()).toBeLessThan(44_000);
	});
});
