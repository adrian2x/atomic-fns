/**
 * Order, counting and extremes over objects, arrays, strings, maps, sets and other iterables.
 * Sorted containers, trees, heaps, deques, caches, tries and binary search.
 * @module collections
 */
export {
	countBy,
	maxBy,
	minBy,
	orderBy,
	type SortKey,
	type SortOrder,
} from "./group.ts";
export type {
	Collection,
	CollectionCallback,
	CollectionKey,
	CollectionValue,
} from "./shape.ts";
export { binarySearch, bisectLeft, bisectRight } from "./bisect.ts";
export { Deque } from "./deque.ts";
export { FrozenSet } from "./frozen-set.ts";
export { Heap } from "./heap.ts";
export { LRUCache } from "./lru-cache.ts";
export { SortedMap } from "./sorted-map.ts";
export { SortedSet } from "./sorted-set.ts";
export { SplayTree } from "./splay-tree.ts";
export { Trie } from "./trie.ts";
