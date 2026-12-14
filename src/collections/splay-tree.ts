import { assertFunction } from "../function/shared.ts";
import { type Comparator, defaultCompare } from "../internal/compare.ts";
import { requireIterable } from "./internal/iterable.ts";

/** The child links of a node, or of the header that collects the left and right trees in a splay. */
interface Links<K, V> {
	left?: Node<K, V>;
	right?: Node<K, V>;
}

class Node<K, V> {
	key: K;
	value: V;
	left?: Node<K, V>;
	right?: Node<K, V>;

	constructor(key: K, value: V) {
		this.key = key;
		this.value = value;
	}
}

function positiveZero<K>(key: K): K {
	return key === 0 ? (0 as K) : key;
}

/**
 * An ordered map backed by a splay tree, a self-adjusting binary search tree that moves what you
 * read to the root so recently used keys are quick to reach again. Insertion, lookup and removal
 * take O(log n) amortized time. It has `Map`'s method names, iterates in key order, and treats
 * keys that the comparator considers equal as the same key, keeping the first key and latest
 * value. It treats `-0` as `+0` for storage and all comparisons. `get` and `has` splay with
 * probability 0.5 (a randomized splay tree). `firstKey`, `lastKey`, `lower`, `higher` and iterator
 * re-seeks always splay. With the default comparator, keys are numbers, bigints or strings: `NaN` throws
 * `RangeError`, and `null`, `undefined` and other values throw `TypeError`. Pass a comparator to
 * order them. The comparator is called without a receiver. Returning anything other than a finite
 * number from the comparator throws `TypeError`. A comparator may read the tree's size, but cannot
 * traverse or modify the same tree. Such reentry throws `TypeError`. If the comparator throws, every
 * entry is preserved.
 *
 * Iterators capture a structural version; splaying bumps it. A stale iterator re-seeks by splaying
 * the successor of its last yielded key (O(log n) amortized).
 *
 * @see {@link https://en.wikipedia.org/wiki/Splay_tree Splay tree}
 * @see {@link https://web.archive.org/web/20220930173835/http://www14.in.tum.de/personen/albers/papers/ipl02.pdf Randomized Splay Trees}
 * @example
 * ```ts
 * const tree = new SplayTree([
 * 	[3, "c"],
 * 	[1, "a"],
 * ]);
 * tree.set(2, "b");
 * [...tree.keys()]; // [1, 2, 3]
 * tree.lower(2); // [1, "a"]
 * ```
 */
export class SplayTree<K, V = unknown> {
	#root?: Node<K, V>;
	readonly #compareFn: Comparator<K>;
	#size = 0;
	#version = 0;
	#comparing = false;

	/**
	 * Create a tree holding `entries`, inserted in order.
	 * @param entries Initial `[key, value]` pairs. `null` means none, as for `Map`.
	 * @param compareFn Key comparator. Defaults to the primitive order (numbers, bigints and strings).
	 * @throws {TypeError} when `entries` is not iterable, holds something that is not an entry or
	 * `compareFn` is neither nullish nor a function.
	 */
	constructor(
		entries?: Iterable<readonly [K, V]> | null,
		compareFn?: ((a: K, b: K) => number) | null,
	) {
		this.#compareFn = compareFn ?? defaultCompare;
		if (typeof this.#compareFn !== "function") {
			throw new TypeError("comparator must be a function");
		}
		if (entries == null) return;
		for (const entry of requireIterable<readonly [K, V]>(entries)) {
			if (Object(entry) !== entry)
				throw new TypeError("entries must be [key, value] pairs");
			this.set(entry[0], entry[1]);
		}
	}

	/** The number of entries. */
	get size(): number {
		return this.#size;
	}

	/** `'SplayTree'`, for `Object.prototype.toString`. */
	get [Symbol.toStringTag](): string {
		return "SplayTree";
	}

	/** The value for `key`, or `undefined`. May splay the key to the root. */
	get(key: K): V | undefined {
		return this.#lookup(key)?.value;
	}

	/** Whether `key` is present. May splay the key to the root. */
	has(key: K): boolean {
		return this.#lookup(key) !== undefined;
	}

	/**
	 * Insert or replace `key`, splaying it to the root.
	 * @returns `this`
	 */
	set(key: K, value: V): this {
		key = positiveZero(key);
		if (!this.#root) {
			this.#assertOrderable(key);
			this.#root = new Node(key, value);
			this.#size = 1;
			this.#version++;
			return this;
		}
		this.splay(key);
		const c = this.#cmp(key, this.#root.key);
		if (c === 0) {
			this.#root.value = value;
			return this;
		}
		const node = new Node(key, value);
		if (c > 0) {
			node.left = this.#root;
			node.right = this.#root.right;
			this.#root.right = undefined;
		} else {
			node.right = this.#root;
			node.left = this.#root.left;
			this.#root.left = undefined;
		}
		this.#root = node;
		this.#size++;
		return this;
	}

	/**
	 * Remove `key`.
	 * @returns Whether it was present.
	 */
	delete(key: K): boolean {
		this.#assertNotComparing();
		if (!this.#root) {
			this.#validateDefaultProbe(key);
			return false;
		}
		this.splay(key);
		if (this.#cmp(key, this.#root.key) !== 0) return false;
		if (!this.#root.left) {
			this.#root = this.#root.right;
		} else {
			const max = this.#splayMax(this.#root.left);
			max.right = this.#root.right;
			this.#root = max;
		}
		this.#size--;
		return true;
	}

	/** Remove every entry. */
	clear(): void {
		this.#assertNotComparing();
		this.#root = undefined;
		this.#size = 0;
		this.#version++;
	}

	/** The smallest key, or `undefined` when empty. Splays it to the root. */
	firstKey(): K | undefined {
		this.#assertNotComparing();
		if (!this.#root) return undefined;
		let n = this.#root;
		while (n.left) n = n.left;
		const key = n.key;
		this.splay(key);
		return key;
	}

	/** The largest key, or `undefined` when empty. Splays it to the root. */
	lastKey(): K | undefined {
		this.#assertNotComparing();
		if (!this.#root) return undefined;
		let n = this.#root;
		while (n.right) n = n.right;
		const key = n.key;
		this.splay(key);
		return key;
	}

	/** The entry with the greatest key below `key`, or `undefined`. Splays it to the root. */
	lower(key: K): [K, V] | undefined {
		this.#assertNotComparing();
		if (!this.#root) {
			this.#validateDefaultProbe(key);
			return undefined;
		}
		this.splay(key);
		if (this.#cmp(this.#root.key, key) < 0)
			return [this.#root.key, this.#root.value];
		let n = this.#root.left;
		if (!n) return undefined;
		while (n.right) n = n.right;
		this.splay(n.key);
		return [n.key, n.value];
	}

	/** The entry with the least key above `key`, or `undefined`. Splays it to the root. */
	higher(key: K): [K, V] | undefined {
		this.#assertNotComparing();
		if (!this.#root) {
			this.#validateDefaultProbe(key);
			return undefined;
		}
		this.splay(key);
		if (this.#cmp(this.#root.key, key) > 0)
			return [this.#root.key, this.#root.value];
		let n = this.#root.right;
		if (!n) return undefined;
		while (n.left) n = n.left;
		this.splay(n.key);
		return [n.key, n.value];
	}

	/**
	 * Top-down splay of `key` (Sleator and Tarjan). Bumps the structural version so open
	 * iterators re-seek from their last key. A comparator that throws leaves every entry in place.
	 * @see {@link https://doi.org/10.1145%2F3828.3835 Self-Adjusting Binary Search Trees}
	 */
	splay(key: K): void {
		this.#assertNotComparing();
		if (!this.#root) {
			this.#validateDefaultProbe(key);
			return;
		}

		const header: Links<K, V> = {};
		let left: Links<K, V> = header;
		let right: Links<K, V> = header;

		let root = this.#root;

		try {
			for (;;) {
				const c = this.#cmp(key, root.key);
				if (c < 0) {
					if (!root.left) break;
					if (this.#cmp(key, root.left.key) < 0) {
						const pivot = root.left;
						root.left = pivot.right;
						pivot.right = root;
						root = pivot;
						if (!root.left) break;
					}
					right.left = root;
					right = root;
					root = root.left;
				} else if (c > 0) {
					if (!root.right) break;
					if (this.#cmp(key, root.right.key) > 0) {
						const pivot = root.right;
						root.right = pivot.left;
						pivot.left = root;
						root = pivot;
						if (!root.right) break;
					}
					left.right = root;
					left = root;
					root = root.right;
				} else {
					break;
				}
			}
		} finally {
			left.right = root.left;
			right.left = root.right;
			root.left = header.right;
			root.right = header.left;
			this.#root = root;
			this.#version++;
		}
	}

	/** The keys, in order. */
	keys(): IteratorObject<K> {
		return this.#inorder().map((n) => n.key);
	}

	/** The values, in key order. */
	values(): IteratorObject<V> {
		return this.#inorder().map((n) => n.value);
	}

	/** `[key, value]` pairs, in key order. */
	entries(): IteratorObject<[K, V]> {
		return this.#inorder().map((n) => [n.key, n.value]);
	}

	/** Call `callback(value, key, tree)` for each entry, in key order. */
	forEach(
		callback: (value: V, key: K, tree: this) => void,
		thisArg?: unknown,
	): void {
		assertFunction(callback, "callback");
		for (const [k, v] of this.entries())
			Reflect.apply(callback, thisArg, [v, k, this]);
	}

	/** Same as {@link entries}. */
	[Symbol.iterator](): IteratorObject<[K, V]> {
		return this.entries();
	}

	*#inorder(): Generator<Node<K, V>, void, undefined> {
		let version = this.#version;
		let lastYielded: Node<K, V> | undefined;
		const stack: Node<K, V>[] = [];
		let n: Node<K, V> | undefined = this.#root;

		// Splaying or mutating restructures the tree, so the stack is stale. Splay the successor of
		// the last yielded key to the root: a plain descent would pay O(height) at every step.
		const reseek = (): void => {
			stack.length = 0;
			if (lastYielded === undefined) {
				n = this.#root;
			} else {
				n = undefined;
				this.higher(lastYielded.key);
				const root = this.#root;
				if (root && this.#cmp(root.key, lastYielded.key) > 0) stack.push(root);
			}
			version = this.#version;
		};

		for (;;) {
			this.#assertNotComparing();
			if (version !== this.#version) reseek();
			while (n) {
				stack.push(n);
				n = n.left;
			}
			const current = stack.pop();
			if (current === undefined) return;
			lastYielded = current;
			n = current.right;
			yield current;
		}
	}

	/**
	 * Top-down splay of the largest key in the subtree at `root`, returning the new subtree root,
	 * which has no right child. It follows right links only and never calls the comparator, so it
	 * cannot throw while `delete` holds a detached subtree.
	 */
	#splayMax(root: Node<K, V>): Node<K, V> {
		const header: Links<K, V> = {};
		let left: Links<K, V> = header;
		while (root.right) {
			const pivot = root.right;
			root.right = pivot.left;
			pivot.left = root;
			root = pivot;
			if (!root.right) break;
			left.right = root;
			left = root;
			root = root.right;
		}
		left.right = root.left;
		root.left = header.right;
		return root;
	}

	#lookup(key: K): Node<K, V> | undefined {
		this.#assertNotComparing();
		if (!this.#root) {
			this.#validateDefaultProbe(key);
			return undefined;
		}
		if (Math.random() < 0.5) {
			this.splay(key);
			return this.#cmp(key, this.#root.key) === 0 ? this.#root : undefined;
		}
		return this.#find(key);
	}

	/** Throws when the comparator cannot order `key`, before the first node is stored. */
	#assertOrderable(key: K): void {
		this.#cmp(key, key);
	}

	#validateDefaultProbe(key: K): void {
		if (this.#compareFn === defaultCompare) this.#cmp(key, key);
	}

	#assertNotComparing(): void {
		if (this.#comparing)
			throw new TypeError("comparator cannot reenter the same SplayTree");
	}

	#cmp(a: K, b: K): number {
		this.#assertNotComparing();
		this.#comparing = true;
		let c: number;
		try {
			const compare = this.#compareFn;
			c = compare(positiveZero(a), positiveZero(b));
		} finally {
			this.#comparing = false;
		}
		if (typeof c !== "number" || !Number.isFinite(c)) {
			throw new TypeError("comparator must return a finite number");
		}
		return c;
	}

	#find(key: K): Node<K, V> | undefined {
		let n = this.#root;
		while (n) {
			const c = this.#cmp(key, n.key);
			if (c === 0) return n;
			n = c < 0 ? n.left : n.right;
		}
		return undefined;
	}
}
