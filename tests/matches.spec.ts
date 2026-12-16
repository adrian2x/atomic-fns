import { runInNewContext } from "node:vm";
import { expect, expectTypeOf, it } from "vitest";
import { isMatch, matches } from "../src/object/index.ts";

function check(
	rows: [label: string, target: unknown, source: unknown, expected: boolean][],
) {
	for (const [label, target, source, expected] of rows) {
		expect(isMatch(target, source), label).toBe(expected);
		expect(matches(source)(target), `predicate - ${label}`).toBe(expected);
	}
}

const callable = Object.assign(() => 0, { enabled: true });

it("isMatch and matches require the source's own enumerable keys", () => {
	const role = Symbol("role");
	const hidden = Object.defineProperty({ id: 1 }, "secret", { value: 2 });
	const inherited = Object.create({ a: 1, b: undefined });
	const record = Object.assign(Object.create(null), { id: 1 });
	check([
		["nested subset", { a: 1, b: { c: 2, d: 3 } }, { b: { c: 2 } }, true],
		["nested mismatch", { a: { b: 2 } }, { a: { b: 1 } }, false],
		["hidden field", { id: 1 }, hidden, true],
		["null prototype", { id: 1, name: "a" }, record, true],
		["inherited target", inherited, { a: 1, b: undefined }, true],
		["symbol", { [role]: "admin", id: 1 }, { [role]: "admin" }, true],
		["symbol value", { [role]: "user" }, { [role]: "admin" }, false],
		[
			"getter",
			{
				get id() {
					return 1;
				},
			},
			{ id: 1 },
			true,
		],
		[
			"source getter",
			{ id: 2 },
			{
				get id() {
					return 1;
				},
			},
			false,
		],
		["absent", {}, { a: undefined }, false],
		["defined", { a: 1 }, { a: undefined }, false],
		["present", { a: undefined }, { a: undefined }, true],
		["missing object", {}, { a: {} }, false],
		["nested null", { a: null }, { a: {} }, false],
		["empty object on array", { x: [] }, { x: {} }, true],
		["nested array", { x: [1] }, { x: { 0: 1 } }, true],
		["nested function", { x: callable }, { x: { enabled: true } }, true],
		["top-level boxing", "abc", { length: 3 }, true],
		["nested primitive", { s: "abc" }, { s: { length: 3 } }, false],
		["empty source", null, {}, true],
		["null target", null, { a: 1 }, false],
		["undefined target", undefined, {}, true],
	]);
});

it("isMatch and matches use distinct array elements in any order and skip holes", () => {
	const wide = { x: 1, y: 2 };
	const narrow = { x: 1 };
	const gap = new Array<number>(2);
	gap[1] = 1;
	check([
		["tags", { tags: ["a", "b", "c"] }, { tags: ["c", "a"] }, true],
		["function target", { x: callable }, { x: [] }, false],
		["not an array", { 0: 1, length: 1 }, [1], false],
		["empty array", [1], [], true],
		["duplicate values", [1, 2], [1, 1], false],
		["value counts", [NaN, 1, -0, 1], [1, 1, NaN, 0], true],
		["target hole", gap, [undefined, 1], false],
		["source hole", [1], gap, true],
		["explicit undefined", [undefined, 1], [undefined, 1], true],
		["mixed elements", [1, wide], [narrow], true],
		["function candidate", [callable], [{ enabled: true }], true],
		["null candidate", [null], [{}], false],
		["two empty shapes", [{}, {}], [{}, {}], true],
		["too few objects", [{}], [{}, {}], false],
		["reassign first match", [wide, narrow], [narrow, wide], true],
		["reverse order", [narrow, wide], [wide, narrow], true],
		["no candidate reuse", [wide, narrow], [wide, wide], false],
	]);
});

it("isMatch and matches require equality for other source values", () => {
	class Item {
		id = 1;
	}
	const item = new Item();
	const fn = () => 1;
	const symbol = Symbol("id");
	const foreign = runInNewContext("({ record: { id: 1 }, date: new Date(1) })");
	check([
		["primitive", 5, 5, true],
		["NaN", NaN, NaN, true],
		["signed zero", -0, 0, true],
		["infinity", Infinity, -Infinity, false],
		["bigint", 1, 1n, false],
		["boolean", 0, false, false],
		["text", "𝄞", "", false],
		["nullish", null, undefined, false],
		["symbol", symbol, Symbol("id"), false],
		["same instance", item, item, true],
		["distinct instances", new Item(), item, false],
		["function", fn, () => 1, false],
		["iterators", [1].values(), [1].values(), false],
		["promises", Promise.resolve(1), Promise.resolve(1), false],
		["foreign subset", { id: 1, name: "a" }, foreign.record, true],
		["foreign date", { d: new Date(1) }, { d: foreign.date }, true],
		["date mismatch", { d: new Date(0) }, { d: new Date(1) }, false],
		["regexp", /x/g, /x/i, false],
		["error", new Error("x"), new Error("y"), false],
		["Map values", new Map([[1, { x: 1 }]]), new Map([[1, { x: 1 }]]), true],
		["exact Map", new Map([[1, 2]]), new Map(), false],
		["exact Set", new Set([1, 2]), new Set([1]), false],
		["typed array", new Uint8Array([1]), new Uint8Array([2]), false],
		["buffer", new ArrayBuffer(1), new ArrayBuffer(1), true],
		[
			"view",
			new DataView(new ArrayBuffer(1)),
			new DataView(new ArrayBuffer(2)),
			false,
		],
	]);
});

it("isMatch and matches check each partner of a shared or cyclic shape", () => {
	const shape: Record<string, unknown> = { x: 1 };
	const value: Record<string, unknown> = { x: 1, y: 2 };
	const pattern = { a: shape, b: shape };
	const row = { a: value, b: value };
	check([
		["shared", row, pattern, true],
		["distinct copies", { a: value, b: { x: 1 } }, pattern, true],
		["different targets", { a: value, b: { x: 2 } }, pattern, false],
		["different sources", row, { a: shape, b: { x: 2 } }, false],
	]);
	shape.back = pattern;
	value.back = row;
	const source: unknown[] = [];
	const target: unknown[] = [];
	source[0] = source;
	target[0] = target;
	check([
		["shared cycle", row, pattern, true],
		["array root cycle", target, source, true],
	]);
});

it("isMatch and matches reject later candidates that refer back to a failed one", () => {
	function cycle(id: number) {
		const next: Record<string, unknown> = {};
		const row = { next, id };
		next.back = row;
		return row;
	}
	function nested(id: number) {
		const tail: Record<string, unknown> = {};
		const branch: Record<string, unknown> = { child: { tail } };
		tail.back = branch;
		const row = { branch, link: { tail }, id };
		branch.parent = row;
		return row;
	}
	const first = cycle(2);
	const bad = nested(2);
	const second = nested(1);
	second.link = bad.link;
	check([
		["direct", [first, { next: first.next, id: 1 }], [cycle(1)], false],
		["nested", [bad, second], [nested(1)], false],
	]);
});

it("matches filters by the captured source and rechecks cyclic targets", () => {
	const users = [
		{ name: "a", active: true },
		{ name: "b", active: false },
	];
	expect(users.filter(matches({ active: true }))).toEqual([users[0]]);
	const people = [
		{ name: "Alex", address: { city: "Oslo" } },
		{ name: "Sam", address: { city: "Bergen" } },
	];
	expect(people.filter(matches({ address: { city: "Oslo" } }))).toEqual([
		people[0],
	]);
	const source: Record<string, unknown> = {};
	const target: Record<string, unknown> = {};
	source.self = source;
	target.self = target;
	source.id = 1;
	target.id = 1;
	const predicate = matches(source);
	expect(predicate(target)).toBe(true);
	target.id = 2;
	expect(predicate(target)).toBe(false);
	expect(isMatch(target, source)).toBe(false);
	source.id = 2;
	expect(predicate(target)).toBe(true);
});

it("matches retries after a getter re-enters the predicate and throws", () => {
	const predicate = matches({ child: { active: true } });
	let fail = true;
	const target = {
		child: {
			get active() {
				const matched = predicate({ child: { active: true } });
				if (fail) {
					fail = false;
					throw new Error("getter failed");
				}
				return matched;
			},
		},
	};
	expect(() => predicate(target)).toThrow("getter failed");
	expect(predicate(target)).toBe(true);
});

it("isMatch stops past the nesting limit", () => {
	let shape: object = {};
	let value: object = {};
	for (let i = 1; i < 1000; i++) {
		shape = { a: shape };
		value = { a: value };
	}
	expect(isMatch(value, shape)).toBe(true);
	expect(() => isMatch({ a: value }, { a: shape })).toThrowError(
		new RangeError("nesting deeper than 1000 levels"),
	);
});

it("isMatch stops past the step limit instead of running on", () => {
	const neverPlaced = {};
	const rows = [neverPlaced, ...Array.from({ length: 8300 }, () => [])];
	const shapes = Array.from({ length: 8300 }, () => []);
	expect(() => isMatch(rows, shapes)).toThrowError(
		new RangeError("matching took more than 33554432 steps"),
	);
});

it("matches counts undefined source values toward the step limit", () => {
	const fillerCount = 8000;
	const blankRow = Object.fromEntries(
		Array.from({ length: 32 }, (_, i) => [`k${i}`, undefined]),
	);
	const neverPlaced = {};
	const rows = [
		neverPlaced,
		...Array.from({ length: fillerCount }, () => []),
		...Array.from({ length: 1024 }, () => ({ ...blankRow })),
	];
	const shapes = [
		...Array.from({ length: fillerCount }, () => []),
		...Array.from({ length: 64 }, () => ({ ...blankRow, missing: 1 })),
	];
	// Without the undefined fields this input takes 32689315 steps, under the 2 ** 25 limit.
	expect(() => matches(shapes)(rows)).toThrowError(
		new RangeError("matching took more than 33554432 steps"),
	);
});

it("keeps the direct and curried match signatures", () => {
	expectTypeOf(isMatch).toEqualTypeOf<
		(obj: unknown, source: unknown) => boolean
	>();
	expectTypeOf(matches).toEqualTypeOf<
		(source: unknown) => (obj: unknown) => boolean
	>();
});
