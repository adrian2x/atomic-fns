import { describe, expect, it, vi } from "vitest";
import { cachedDigits, type Pow10Module } from "./pow10-cache.ts";

async function freshDecimalAndCache() {
	vi.resetModules();
	const [{ Decimal }, pow10] = await Promise.all([
		import("../../src/decimal/index.ts"),
		import("../../src/decimal/internal/pow10.ts"),
	]);
	return { Decimal, cache: pow10 as Pow10Module };
}

describe("the power-of-ten cache behind Decimal", () => {
	it("is empty right after import", async () => {
		const { Decimal, cache } = await freshDecimalAndCache();
		expect(cache.linearCache).toEqual([1n]);
		expect(cache.blockCache).toEqual([1n]);
		expect(cache.squareCache).toEqual([]);
		expect(new Decimal("10.50").toString()).toBe("10.5");
	});

	it("stays under 27,000 cached digits after a 500-digit division", async () => {
		const { Decimal, cache } = await freshDecimalAndCache();
		const initialDigits = cachedDigits(cache);
		const q = new Decimal(1).divide(3, { precision: 500 });

		expect(q.toPlainString()).toBe(`0.${"3".repeat(500)}`);
		const digits = cachedDigits(cache);
		expect(digits).toBeGreaterThan(initialDigits);
		expect(digits).toBeLessThan(27_000);
	});

	it("stays under 37,000 digits after arithmetic at the digit and exponent bounds", async () => {
		const { Decimal, cache } = await freshDecimalAndCache();
		const initialDigits = cachedDigits(cache);
		expect(new Decimal("1e-9999").add(1).toPlainString()).toBe(
			`1.${"0".repeat(9998)}1`,
		);
		const q = new Decimal("1e9998").divide("9".repeat(9999), {
			precision: 10_000,
		});
		expect(q.toPlainString()).toBe(`0.1${"0".repeat(9998)}1`);
		const digits = cachedDigits(cache);
		expect(digits).toBeGreaterThan(initialDigits);
		expect(digits).toBeLessThan(37_000);
	});
});
