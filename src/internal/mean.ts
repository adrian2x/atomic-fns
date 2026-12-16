const floatBits = new DataView(new ArrayBuffer(8));
const implicitBit = 1n << 52n;

/** Converts a finite double to an exact integer count of 2**-1074 units. */
export function exactUnits(value: number): bigint {
	// Finite doubles are exact integer multiples of 2**-1074.
	floatBits.setFloat64(0, value);
	const bits = floatBits.getBigUint64(0);
	const exponent = (bits >> 52n) & 0x7ffn;
	const fraction = bits & (implicitBit - 1n);
	const units =
		exponent === 0n ? fraction : (implicitBit + fraction) << (exponent - 1n);
	return value < 0 ? -units : units;
}

/**
 * Rounds `total / count` units of 2**-1074 to the nearest double, ties to even; a zero quotient
 * returns `+0` and a quotient that rounds past the largest double becomes an infinity of its sign.
 */
export function roundUnits(total: bigint, count: bigint): number {
	if (total === 0n) return 0;
	const negative = total < 0n;
	const magnitude = negative ? -total : total;
	// Round to 53 significant bits, or to whole units for a subnormal result.
	const bits = (magnitude / count).toString(2).length;
	const shift = Math.max(0, bits - 53);
	const divisor = count << BigInt(shift);
	let significand = magnitude / divisor;
	const twiceRemainder = (magnitude % divisor) * 2n;
	if (
		twiceRemainder > divisor ||
		(twiceRemainder === divisor && significand % 2n === 1n)
	)
		significand++;

	const result = Number(significand) * 2 ** (shift - 1074);
	return negative ? -result : result;
}

/** A single-pass arithmetic mean that rounds after division. */
export class Mean {
	#total = 0n;
	#count = 0n;
	#nonFinite = 0;

	add(value: number): void {
		this.#count++;
		if (!Number.isFinite(value)) {
			this.#nonFinite += value;
			return;
		}
		if (value === 0 || this.#nonFinite !== 0) return;
		this.#total += exactUnits(value);
	}

	value(): number {
		if (this.#count === 0n) return NaN;
		if (this.#nonFinite !== 0) return this.#nonFinite;
		return roundUnits(this.#total, this.#count);
	}
}
