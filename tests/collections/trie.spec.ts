import { expect, expectTypeOf, it } from "vitest";
import { Trie } from "../../src/collections/index.ts";

it("loads distinct words from iterable inputs", () => {
	const source = {
		words: ["__proto__", "constructor"],
		[Symbol.iterator]() {
			return this.words.values();
		},
	};
	for (const [words, expected] of [
		[undefined, []],
		[null, []],
		[[], []],
		["", []],
		["😀a😀", ["😀", "a"]],
		[new Set(["b", "a"]), ["b", "a"]],
		[["b", "", "a", "b"].values(), ["", "b", "a"]],
		[source, source.words],
	] as const) {
		const trie = new Trie(words);
		expect([...trie]).toEqual(expected);
		expect(trie.size).toBe(expected.length);
	}
});

it("rejects malformed sources and non-string words without changing existing contents", () => {
	const typeError = expect.objectContaining({ constructor: TypeError });
	const record = { 0: "cat", length: 1 };
	const nonIterables = [
		false,
		0,
		record,
		Object.create(null),
		Promise.resolve("cat"),
	];
	const badIterables = [Array(1), new Uint8Array([97]), new Map([["a", "b"]])];
	for (const source of [...nonIterables, ...badIterables]) {
		expect(() => new Trie(source as never)).toThrow(typeError);
	}
	const trie = new Trie(["", "cat"]);
	const numbers = [1, -0, NaN, Infinity, 1n];
	const primitives = [undefined, null, false, Symbol(), ...numbers];
	const lengthLike = { length: 3, charCodeAt: () => 99 };
	const objects = [
		["cat"],
		Object("cat"),
		lengthLike,
		() => "cat",
		new Date(0),
		/cat/,
		...nonIterables,
		...badIterables,
		new ArrayBuffer(4),
		new Set(["cat"]),
	];
	for (const value of [...primitives, ...objects] as never[]) {
		expect(() => new Trie(["cat", value])).toThrow(typeError);
		expect(() => trie.add(value)).toThrow(typeError);
		expect(() => trie.withPrefix(value)).toThrow(typeError);
		expect(trie.has(value)).toBe(false);
		expect(trie.delete(value)).toBe(false);
	}
	expect([...trie]).toEqual(["", "cat"]);
	expect(trie.size).toBe(2);
	expect(() => new Trie().forEach(null as never)).toThrow(typeError);
});

it("distinguishes exact membership from UTF-16 prefix matches", () => {
	const ascii = ["cart", "cat", "car", "dog"];
	const surrogates = ["😀a", "\ud83dx", "😁b", "\ude00"];
	const trie = new Trie([...ascii, ...surrogates]);
	for (const [prefix, present, words] of [
		["car", true, ["car", "cart"]],
		["ca", false, ["car", "cart", "cat"]],
		["do", false, ["dog"]],
		["carb", false, []],
		["carts", false, []],
		["\ud83d", false, ["😀a", "\ud83dx", "😁b"]],
		["😀", false, ["😀a"]],
		["\ude00", true, ["\ude00"]],
	] as const) {
		expect(trie.has(prefix)).toBe(present);
		expect([...trie.withPrefix(prefix)]).toEqual(words);
	}
});

it("keeps surviving branch order and appends rebuilt branches", () => {
	const trie = new Trie(["abc", "abd", "ax", "z"]);
	expect(trie.has("")).toBe(false);
	expect(trie.add("").add("ab").add("abc")).toBe(trie);
	expect(trie.has("")).toBe(true);
	expect(trie.size).toBe(6);
	expect([...trie.withPrefix("")]).toEqual(["", "ab", "abc", "abd", "ax", "z"]);
	for (const [word, remaining] of [
		["ab", ["", "abc", "abd", "ax", "z"]],
		["abc", ["", "abd", "ax", "z"]],
		["", ["abd", "ax", "z"]],
	] as const) {
		expect(trie.delete(word)).toBe(true);
		expect(trie.delete(word)).toBe(false);
		expect([...trie]).toEqual(remaining);
		expect(trie.size).toBe(remaining.length);
	}
	for (const absent of ["abe", "abdd", "q"])
		expect(trie.delete(absent)).toBe(false);
	expect([...trie.add("abe")]).toEqual(["abd", "abe", "ax", "z"]);
	trie.delete("abd");
	trie.delete("abe");
	expect([...trie.add("abc")]).toEqual(["ax", "abc", "z"]);
});

it("traverses and deletes a long word", () => {
	const word = "a".repeat(100_000);
	const trie = new Trie([word]);
	expect(trie.has(word)).toBe(true);
	expect(trie.has(`${word}y`)).toBe(false);
	expect([...trie.withPrefix(word.slice(0, -1))]).toEqual([word]);
	expect(trie.delete(word)).toBe(true);
	expect(trie.size).toBe(0);
});

it("exposes Set-like traversal in child insertion order", () => {
	const trie = new Trie(["car", "z", "cab"]);
	const words = ["car", "cab", "z"];
	const entries = words.map((word) => [word, word]);
	expect([...trie.values()]).toEqual(words);
	expect([...trie.keys()]).toEqual(words);
	expect([...trie.entries()]).toEqual(entries);
	const context = {};
	const seen: string[][] = [];
	trie.forEach(function (this: unknown, value, key, owner) {
		expect(owner).toBe(trie);
		expect(this).toBe(context);
		seen.push([value, key]);
	}, context);
	expect(seen).toEqual(entries);
	expect(Object.prototype.toString.call(trie)).toBe("[object Trie]");
});

it("looks up the prefix when first read and continues through deletions", () => {
	const trie = new Trie(["abc", "abd", "ax"]);
	expect(trie.delete("ab")).toBe(false);
	const walk = trie.withPrefix("a");
	const missing = trie.withPrefix("z");
	trie.delete("abc");
	trie.add("abe").add("z");
	expect(walk.next().value).toBe("abd");
	trie.delete("abd");
	expect([...walk]).toEqual(["abe", "ax"]);
	expect([...missing]).toEqual(["z"]);

	const jobs = new Trie(["abc"]);
	const pending = jobs.withPrefix("ab");
	jobs.add("abd").add("abe");
	const seen: string[] = [];
	for (const job of pending) {
		seen.push(job);
		jobs.delete(job);
	}
	expect(seen).toEqual(["abc", "abd", "abe"]);
	expect(jobs.size).toBe(0);

	const replacement = jobs.add("abc").withPrefix("ab");
	jobs.delete("abc");
	jobs.add("abx");
	expect([...replacement]).toEqual(["abx"]);
});

it("clear empties the trie and ends started and unstarted iterators", () => {
	const trie = new Trie(["a", "b", ""]);
	const pending = [trie.values(), trie.keys(), trie.entries()];
	pending.push(trie[Symbol.iterator]());
	const started = trie.withPrefix("");
	expect(started.next().value).toBe("");
	trie.clear();
	expect(trie.size).toBe(0);
	expect([...trie]).toEqual([]);
	trie.add("a");
	for (const walk of [...pending, started]) expect(walk.next().done).toBe(true);
});

it("preserves iterator and subclass types", () => {
	class Commands extends Trie {
		readonly category = "commands";
	}
	type Callback = (word: string, key: string, trie: Commands) => void;
	type Input = [words?: Iterable<string> | null];
	type Words = IteratorObject<string>;
	type Entries = IteratorObject<[string, string]>;
	expectTypeOf(Trie).constructorParameters.toEqualTypeOf<Input>();
	expectTypeOf<Commands["add"]>().returns.toEqualTypeOf<Commands>();
	expectTypeOf<Commands["forEach"]>().parameter(0).toEqualTypeOf<Callback>();
	expectTypeOf<Trie["withPrefix"]>().returns.toEqualTypeOf<Words>();
	expectTypeOf<Trie["entries"]>().returns.toEqualTypeOf<Entries>();
	expectTypeOf<Trie>().toExtend<ReadonlySetLike<string>>();
});
