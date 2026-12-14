/**
 * Lazy power-of-ten caches for Decimal arithmetic and normalization.
 * Built on first use so importing decimal does not allocate large bigints.
 *
 * Bounded: linear powers below 64, blocks of 64 below 1024, and a squares table kept through
 * 10^16384 (15 entries) under Decimal's public bounds. Larger powers are built by binary
 * decomposition and never stored.
 */

const LINEAR_BITS = 6;
const LINEAR_MAX = 1 << LINEAR_BITS;
const BLOCK_MAX = 1024;

/** Cached `10^k` for k < LINEAR_MAX. Grows on demand. */
const POW10_TABLE: bigint[] = [1n];
const POW10_BLOCK_TABLE: bigint[] = [1n];

const POW10_SQUARE_TABLE: bigint[] = [];

/** First entry is `10n` (10^(2^0)); each subsequent entry squares the previous one. */
function ensureSquares(minLength: number): void {
	if (POW10_SQUARE_TABLE.length === 0 && minLength > 0) {
		POW10_SQUARE_TABLE.push(10n);
	}
	while (POW10_SQUARE_TABLE.length < minLength) {
		const last = POW10_SQUARE_TABLE[POW10_SQUARE_TABLE.length - 1];
		POW10_SQUARE_TABLE.push(last * last);
	}
}

function squareAt(bit: number): bigint {
	ensureSquares(bit + 1);
	return POW10_SQUARE_TABLE[bit];
}

/** Return `10^k` for a non-negative integer `k`. */
export function pow10(k: number): bigint {
	if (k < BLOCK_MAX) {
		const block = k >> LINEAR_BITS;
		const remainder = k & (LINEAR_MAX - 1);
		while (POW10_TABLE.length <= remainder) {
			const last = POW10_TABLE[POW10_TABLE.length - 1];
			POW10_TABLE.push(last * 10n);
		}
		if (block === 0) return POW10_TABLE[remainder];
		while (POW10_BLOCK_TABLE.length <= block) {
			const last = POW10_BLOCK_TABLE[POW10_BLOCK_TABLE.length - 1];
			POW10_BLOCK_TABLE.push(last * squareAt(LINEAR_BITS));
		}
		return POW10_BLOCK_TABLE[block] * POW10_TABLE[remainder];
	}
	// Binary decomposition: 10^k = product of 10^(2^i) for each set bit i of k.
	let result = 1n;
	let bit = 0;
	let remainingBits = k;
	while (remainingBits > 0) {
		if (remainingBits & 1) {
			result *= squareAt(bit);
		}
		remainingBits >>= 1;
		bit++;
	}
	return result;
}

/** Return the memoized `10^(2^k)` table, containing at least the powers through 10^8192. */
export function pow10Squares(): readonly bigint[] {
	// Stripping up to 10000 trailing zeros (Decimal's digit bound) needs squares through 2^13 = 8192.
	ensureSquares(14);
	return POW10_SQUARE_TABLE;
}
