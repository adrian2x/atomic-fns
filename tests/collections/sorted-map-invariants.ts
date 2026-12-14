import { SortedMap } from "../../src/collections/sorted-map.ts";

type TreeNode<K, V> =
	| { kind: "leaf"; keys: K[]; values: V[] | undefined }
	| { kind: "branch"; children: TreeNode<K, V>[]; maxKeys: K[]; total: number };

type TreeInspection<K, V> = {
	root: TreeNode<K, V>;
	size: number;
	keyOnly: boolean;
	compare: (a: K, b: K) => number;
	capacity: number;
	minFill: number;
};

// Vitest injects this accessor into the class that creates the actual tree.
const { inspectTree } = SortedMap as typeof SortedMap & {
	inspectTree<K, V>(map: SortedMap<K, V>): TreeInspection<K, V>;
};

export function checkSortedMap<K, V>(map: SortedMap<K, V>): void {
	const { root, size, keyOnly, compare, capacity, minFill } = inspectTree(map);
	const fail = (name: string): never => {
		throw new Error(`SortedMap invariant violated: ${name}`);
	};
	const depths = new Set<number>();
	let previousLeaf: K[] | undefined;
	const walk = (
		node: TreeNode<K, V>,
		depth: number,
		isRoot: boolean,
	): number => {
		const count =
			node.kind === "leaf" ? node.keys.length : node.children.length;
		if (count > capacity || (!isRoot && count < minFill)) fail("fill");
		if (node.kind === "leaf") {
			const leafArraysMismatch = keyOnly
				? node.values !== undefined
				: node.keys.length !== node.values?.length;
			if (leafArraysMismatch) fail("leaf-arrays");
			depths.add(depth);
			if (
				previousLeaf !== undefined &&
				!(compare(previousLeaf[previousLeaf.length - 1], node.keys[0]) < 0)
			)
				fail("order across leaves");
			previousLeaf = node.keys;
			for (let i = 1; i < node.keys.length; i++) {
				if (!(compare(node.keys[i - 1], node.keys[i]) < 0)) fail("order");
			}
			return node.keys.length;
		}
		if (isRoot && count < 2) fail("fill");
		if (node.maxKeys.length !== node.children.length) fail("separators");
		let sum = 0;
		for (let i = 0; i < node.children.length; i++) {
			const child = node.children[i];
			sum += walk(child, depth + 1, false);
			const keys = child.kind === "leaf" ? child.keys : child.maxKeys;
			if (!Object.is(node.maxKeys[i], keys[keys.length - 1]))
				fail("separators");
		}
		if (node.total !== sum) fail("totals");
		return sum;
	};
	const rootCount = walk(root, 0, true);
	if (rootCount !== size) fail("totals");
	if (depths.size > 1) fail("depth");
	let height = 0;
	for (let node = root; node.kind === "branch"; node = node.children[0])
		height++;
	if (height !== (depths.values().next().value ?? 0)) fail("depth");
	if ((size === 0) !== (root.kind === "leaf" && root.keys.length === 0)) {
		fail("empty");
	}
}
