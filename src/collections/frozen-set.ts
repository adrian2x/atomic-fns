import {
	forEachArrayElement,
	requireIteratorMethod,
	withIterator,
} from "./internal/iterable.ts";

/**
 * A `Set` whose contents cannot change after construction: `add`, `delete` and `clear` throw
 * `TypeError`. Membership uses SameValueZero, like any `Set`. All read methods and the ES2025 set
 * algebra (`union`, `intersection`, ...) are inherited; the set algebra methods return a plain,
 * mutable `Set`. `Set.prototype.add.call(frozen, x)`, `Set.prototype.delete.call(frozen, x)` and
 * `Set.prototype.clear.call(frozen)` still mutate it, as with any `Set` subclass. Because it is a
 * `Set`, a FrozenSet type-checks wherever a `Set` is expected, and code there that mutates it
 * throws.
 *
 * @example
 * ```ts
 * const primaries = new FrozenSet(["red", "green", "blue"]);
 * primaries.has("red"); // true
 * primaries.add("pink"); // throws TypeError
 * ```
 */
export class FrozenSet<T> extends Set<T> {
	/**
	 * Create a frozen set holding `iterable`'s values. With this realm's built-in array iterator, holes
	 * contribute `undefined`. Inherited and non-enumerable indices count until the walk switches
	 * to own enumerable keys to skip long gaps. Other iterables, including arrays using another
	 * realm's built-in iterator, are consumed in iterator order.
	 * @param iterable Initial values. `null` means none.
	 * @throws {TypeError} when `iterable` is not iterable.
	 */
	constructor(iterable?: Iterable<T> | null) {
		super();
		if (iterable == null) return;
		const method = requireIteratorMethod<T>(iterable);
		if (Array.isArray(iterable) && method === Array.prototype.values) {
			forEachArrayElement(iterable as T[], (x) => {
				super.add(x);
			});
			return;
		}
		for (const x of withIterator(iterable, method)) {
			super.add(x);
		}
	}

	/**
	 * Rejected: a FrozenSet cannot change.
	 * @throws {TypeError}
	 */
	override add(_value: T): this {
		throw new TypeError("FrozenSet is immutable");
	}

	/**
	 * Rejected: a FrozenSet cannot change.
	 * @throws {TypeError}
	 */
	override delete(_value: T): boolean {
		throw new TypeError("FrozenSet is immutable");
	}

	/**
	 * Rejected: a FrozenSet cannot change.
	 * @throws {TypeError}
	 */
	override clear(): void {
		throw new TypeError("FrozenSet is immutable");
	}

	/** `'FrozenSet'`, for `Object.prototype.toString`. */
	override get [Symbol.toStringTag](): string {
		return "FrozenSet";
	}
}
