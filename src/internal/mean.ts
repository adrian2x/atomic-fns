const floatBits = new DataView(new ArrayBuffer(8));
const implicitBit = 1n << 52n;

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

		// Finite doubles are exact integer multiples of 2**-1074.
		floatBits.setFloat64(0, value);
		const bits = floatBits.getBigUint64(0);
		const exponent = (bits >> 52n) & 0x7ffn;
		const fraction = bits & (implicitBit - 1n);
		const units =
			exponent === 0n ? fraction : (implicitBit + fraction) << (exponent - 1n);
		this.#total += value < 0 ? -units : units;
	}

	value(): number {
		if (this.#count === 0n) return NaN;
		if (this.#nonFinite !== 0) return this.#nonFinite;
		if (this.#total === 0n) return 0;

		const negative = this.#total < 0n;
		const magnitude = negative ? -this.#total : this.#total;
		// Round to 53 significant bits, or to whole units for a subnormal result.
		const bits = (magnitude / this.#count).toString(2).length;
		const shift = Math.max(0, bits - 53);
		const divisor = this.#count << BigInt(shift);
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
}
