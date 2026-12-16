import { Session } from "node:inspector";
import { describe, expect, it } from "vitest";
import { SortedMap } from "../../src/collections/index.ts";

// Mirrors NODE_CAPACITY and MIN_FILL in src/collections/sorted-map.ts.
const NODE_CAPACITY = 64;
const MIN_FILL = 32;

interface ShapeLeaf {
	kind: "leaf";
	keys: number[];
	values: string[] | undefined;
}

interface ShapeBranch {
	kind: "branch";
	children: ShapeNode[];
	maxKeys: number[];
	total: number;
}

type ShapeNode = ShapeLeaf | ShapeBranch;

const ROOT_HANDLE = "__atomicFnsSortedMapShapeRoot";
const MAP_HANDLE = "__atomicFnsSortedMapShapeMap";
const OBJECT_GROUP = "sorted-map-shape";

let session: Session | undefined;

/** Invoke a DevTools protocol method. A same-thread session answers before `post` returns. */
function post<T>(method: string, params: object): T {
	if (session === undefined) {
		session = new Session();
		session.connect();
	}
	let result: T | undefined;
	let failure: Error | null = null;
	session.post(method, params, (error, value) => {
		failure = error;
		result = value as T;
	});
	if (failure !== null) throw failure;
	if (result === undefined) throw new Error(`${method} did not answer`);
	return result;
}

/** Read the private `#root` of `map` through the inspector, so the library exposes no hook. */
function readRoot(map: SortedMap<number, string>): ShapeNode {
	const scope = globalThis as Record<string, unknown>;
	scope[MAP_HANDLE] = map;
	try {
		const { result: mapHandle } = post<{ result: { objectId: string } }>(
			"Runtime.evaluate",
			{ expression: `globalThis.${MAP_HANDLE}`, objectGroup: OBJECT_GROUP },
		);
		const { privateProperties = [] } = post<{
			privateProperties?: { name: string; value: { objectId: string } }[];
		}>("Runtime.getProperties", {
			objectId: mapHandle.objectId,
			ownProperties: true,
		});
		const root = privateProperties.find(({ name }) => name === "#root");
		if (root === undefined) throw new Error("SortedMap has no #root");
		post("Runtime.callFunctionOn", {
			objectId: root.value.objectId,
			functionDeclaration: `function () { globalThis.${ROOT_HANDLE} = this; }`,
		});
		return scope[ROOT_HANDLE] as ShapeNode;
	} finally {
		post("Runtime.releaseObjectGroup", { objectGroup: OBJECT_GROUP });
		delete scope[MAP_HANDLE];
		delete scope[ROOT_HANDLE];
	}
}

interface Shape {
	keys: number[];
	/** The keys of the first and last leaf under each branch, where removals leave lone children. */
	edgeLeaves: number[][];
}

function checkShape(map: SortedMap<number, string>): Shape {
	const root = readRoot(map);
	const keys: number[] = [];
	const leaves: number[][] = [];
	const edgeLeaves: number[][] = [];
	const leafDepths = new Set<number>();
	const violations: string[] = [];

	const visit = (node: ShapeNode, depth: number): number => {
		const items =
			node.kind === "leaf" ? node.keys.length : node.children.length;
		if (items > NODE_CAPACITY) violations.push(`${items} items over capacity`);
		if (node !== root && items < MIN_FILL)
			violations.push(`${items} items under minimum fill at depth ${depth}`);
		if (node.kind === "leaf") {
			leafDepths.add(depth);
			if (node.values?.length !== node.keys.length)
				violations.push("values out of step with keys");
			keys.push(...node.keys);
			leaves.push(node.keys);
			return node.keys.length;
		}
		if (node === root && items < 2)
			violations.push("root branch with one child");
		if (node.maxKeys.length !== items)
			violations.push("maxKeys out of step with children");
		const firstLeaf = leaves.length;
		let total = 0;
		for (let i = 0; i < items; i++) {
			total += visit(node.children[i], depth + 1);
			if (node.maxKeys[i] !== keys[keys.length - 1])
				violations.push(`stale separator at depth ${depth}`);
		}
		if (node.total !== total)
			violations.push(`total ${node.total} != ${total}`);
		edgeLeaves.push(leaves[firstLeaf], leaves[leaves.length - 1]);
		return total;
	};

	if (visit(root, 0) !== map.size) violations.push("tree total != size");
	if (leafDepths.size > 1) violations.push(`leaf depths ${[...leafDepths]}`);
	for (let i = 1; i < keys.length; i++)
		if (keys[i - 1] >= keys[i]) violations.push(`keys out of order at ${i}`);
	expect(violations).toEqual([]);
	return { keys, edgeLeaves };
}

function seeded(seed: number): (limit: number) => number {
	let state = seed >>> 0;
	return (limit) => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * limit);
	};
}

function randomMap(
	random: (limit: number) => number,
): SortedMap<number, string> {
	const style = random(3);
	if (style === 0) {
		const size = random(2) === 0 ? 4200 + random(6000) : random(2200);
		return new SortedMap(
			Array.from({ length: size }, (_, i) => [i * 2, `v${i * 2}`] as const),
		);
	}
	const map = new SortedMap<number, string>();
	const size = random(2600);
	for (let i = 0; i < size; i++) {
		const key = random(size * 3) * 2;
		map.set(key, `v${key}`);
	}
	if (style === 2) {
		for (let i = random(size); i > 0; i--) map.delete(random(size * 3) * 2);
	}
	return map;
}

describe("SortedMap tree shape", () => {
	it("removeRange matches updateRange removal and keeps the tree balanced", () => {
		const random = seeded(0x5eed17);
		for (let round = 0; round < 40; round++) {
			const fused = randomMap(random);
			const { keys: before, edgeLeaves } = checkShape(fused);
			const visited = fused.clone();
			const untouched = fused.clone();
			const span = (before.at(-1) ?? 0) + 4;
			const endpoint = () => {
				if (edgeLeaves.length === 0 || random(3) === 0) return random(span) - 2;
				const leaf = edgeLeaves[random(edgeLeaves.length)];
				return leaf[random(leaf.length)] + random(3) - 1;
			};
			let from = endpoint();
			let to = random(6) === 0 ? from : endpoint();
			if (to < from) [from, to] = [to, from];
			const options = { inclusiveEnd: random(2) === 0 };

			const removed = fused.removeRange(from, to, options);
			let updated = 0;
			visited.updateRange(
				from,
				to,
				() => {
					updated++;
					return { remove: true };
				},
				options,
			);

			const context = { round, from, to, options };
			expect({ ...context, removed }).toEqual({ ...context, removed: updated });
			const after = checkShape(fused).keys;
			expect(checkShape(visited).keys).toEqual(after);
			expect(checkShape(untouched).keys).toEqual(before);
			expect([...fused]).toEqual(after.map((key) => [key, `v${key}`]));
			expect(after).toEqual(
				before.filter((key) =>
					options.inclusiveEnd
						? key < from || key > to
						: key < from || key >= to,
				),
			);
		}
	});
});
