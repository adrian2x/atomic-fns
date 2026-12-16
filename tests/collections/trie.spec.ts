import { describe, expect, it } from "vitest";
import { Trie } from "../../src/collections/index.ts";

describe("Trie", () => {
	it("constructs from iterables and validates input", () => {
		const words = ["cat", "can", "dog", "dark", "an"];
		const tree = new Trie(words);
		expect(tree.size).toBe(words.length);
		for (const word of words) expect(tree.has(word)).toBe(true);
		expect(tree.has("ca")).toBe(false);

		expect(new Trie(new Set(["a", "b"])).size).toBe(2);
		expect([...new Trie("aba")]).toEqual(["a", "b"]);

		const empty = new Trie();
		expect(empty.size).toBe(0);
		expect(empty.has("")).toBe(false);
		expect(Object.prototype.toString.call(empty)).toBe("[object Trie]");
		expect(new Trie(null).size).toBe(0);
		expect(new Trie(undefined).size).toBe(0);
		expect(new Trie("").size).toBe(0);

		for (const value of [0, false, 1, {}])
			expect(() => new Trie(value as never)).toThrow(
				new TypeError("expected an iterable"),
			);
		expect(() => new Trie(["a", 1] as never)).toThrow(
			new TypeError("Trie stores strings"),
		);
	});

	it("adds words, ignores duplicates and rejects non-strings", () => {
		const tree = new Trie();
		expect(tree.add("x")).toBe(tree);
		tree.add("x");
		expect(tree.size).toBe(1);
		expect(tree.has("x")).toBe(true);
		tree.add("");
		expect(tree.size).toBe(2);
		expect(tree.has("")).toBe(true);
		for (const value of [1, [], null, undefined, Symbol("s")])
			expect(() => tree.add(value as never)).toThrow(
				new TypeError("Trie stores strings"),
			);
		expect(tree.size).toBe(2);
		expect(tree.has("x")).toBe(true);

		const proto = new Trie(["__proto__", "constructor"]);
		expect(proto.size).toBe(2);
		expect(proto.has("__proto__")).toBe(true);
		expect(proto.has("constructor")).toBe(true);
		expect(proto.has("toString")).toBe(false);
	});

	it("has and delete of non-strings return false without changing the trie", () => {
		const tree = new Trie(["cat", "aaa"]);
		const lookalike = { length: 3, charCodeAt: () => 97 };
		for (const value of [["cat"], 1, undefined, null, lookalike]) {
			expect(tree.has(value as never)).toBe(false);
			expect(tree.delete(value as never)).toBe(false);
		}
		expect(tree.size).toBe(2);
	});

	it("deletes present words, returns false for absent ones and prunes branches", () => {
		const single = new Trie(["cat"]);
		for (const word of ["cab", "cats", "ca", "dog", ""])
			expect(single.delete(word)).toBe(false);
		expect(single.size).toBe(1);
		expect(single.has("cat")).toBe(true);
		expect(new Trie().delete("a")).toBe(false);

		const tree = new Trie(["cat", "can", "dog", "dark", "an"]);
		for (const word of ["cat", "can"]) {
			expect(tree.delete(word)).toBe(true);
			expect(tree.delete(word)).toBe(false);
			expect(tree.has(word)).toBe(false);
		}
		expect([...tree.withPrefix("c")]).toEqual([]);
		expect([...tree]).toEqual(["dog", "dark", "an"]);

		const emptyWord = new Trie();
		emptyWord.add("");
		expect(emptyWord.delete("")).toBe(true);
		expect(emptyWord.has("")).toBe(false);
		expect(emptyWord.size).toBe(0);
		expect(emptyWord.delete("")).toBe(false);
	});

	it("withPrefix yields matching words in prefix then child insertion order", () => {
		const tree = new Trie(["cat", "can", "dog", "dark", "dam", "an"]);
		expect([...tree.withPrefix("ca")]).toEqual(["cat", "can"]);
		expect([...tree.withPrefix("da")]).toEqual(["dark", "dam"]);
		expect([...tree.withPrefix("d")]).toEqual(["dog", "dark", "dam"]);
		expect([...tree.withPrefix("z")]).toEqual([]);

		const nested = new Trie(["b", "ba", "a", "bc", "bab", "bb"]);
		expect([...nested.withPrefix("")]).toEqual([
			"b",
			"ba",
			"bab",
			"bc",
			"bb",
			"a",
		]);
		expect(nested.withPrefix("b").take(2).toArray()).toEqual(["b", "ba"]);
	});

	it("withPrefix rejects non-strings", () => {
		const tree = new Trie(["a"]);
		for (const value of [undefined, null, ["a"], 1])
			expect(() => tree.withPrefix(value as never)).toThrow(
				new TypeError("prefix must be a string"),
			);
	});

	it("finds, splits and re-adds words inside compressed paths", () => {
		const words = [
			"romane",
			"romanus",
			"romulus",
			"rubens",
			"ruber",
			"rubicon",
			"rubicundus",
		];
		const tree = new Trie(words);
		expect([...tree]).toEqual(words);
		expect(tree.has("roman")).toBe(false);
		expect(tree.has("romanes")).toBe(false);
		expect([...tree.withPrefix("rom")]).toEqual([
			"romane",
			"romanus",
			"romulus",
		]);
		expect([...tree.withPrefix("rubic")]).toEqual(["rubicon", "rubicundus"]);
		expect([...tree.withPrefix("rubico")]).toEqual(["rubicon"]);
		expect([...tree.withPrefix("romx")]).toEqual([]);
		expect([...tree.withPrefix("romanes")]).toEqual([]);

		tree.add("roman");
		expect([...tree.withPrefix("roman")]).toEqual([
			"roman",
			"romane",
			"romanus",
		]);
		expect(tree.delete("roman")).toBe(true);
		expect(tree.has("roman")).toBe(false);
		expect([...tree.withPrefix("roman")]).toEqual(["romane", "romanus"]);
		expect(tree.delete("rom")).toBe(false);
		expect([...tree.withPrefix("rom")]).toEqual([
			"romane",
			"romanus",
			"romulus",
		]);
		expect(tree.delete("romane")).toBe(true);
		expect(tree.delete("romanus")).toBe(true);
		expect(tree.has("romulus")).toBe(true);
		expect(tree.size).toBe(5);

		const siblings = new Trie(["abcd", "abcx"]);
		expect(siblings.delete("abcx")).toBe(true);
		expect(siblings.add("abcy")).toBe(siblings);
		expect([...siblings]).toStrictEqual(["abcd", "abcy"]);
	});

	it("matches prefixes on UTF-16 code units, including unpaired surrogates", () => {
		const tree = new Trie(["😀a", "😀b", "\ud83dx", "\ude00"]);
		expect([...tree.withPrefix("\ud83d")]).toEqual(["😀a", "😀b", "\ud83dx"]);
		expect([...tree.withPrefix("😀")]).toEqual(["😀a", "😀b"]);
		expect(tree.delete("😀a")).toBe(true);
		expect(tree.has("😀b")).toBe(true);
		expect([...tree.withPrefix("\ude00")]).toEqual(["\ude00"]);
	});

	it("clear removes every word and allows reuse", () => {
		const tree = new Trie(["cat", "can", "dog", "dark", "an"]);
		tree.clear();
		expect(tree.size).toBe(0);
		expect([...tree.withPrefix("")]).toEqual([]);
		tree.add("x");
		expect([...tree]).toEqual(["x"]);
	});

	it("iteration survives deletes that merge paths", () => {
		const merged = new Trie(["abc", "abd", "abe"]);
		const visited: string[] = [];
		for (const word of merged) {
			visited.push(word);
			merged.delete(word);
		}
		expect(visited).toEqual(["abc", "abd", "abe"]);
		expect(merged.size).toBe(0);

		const later = new Trie(["abc", "abd", "ax"]);
		const seen: string[] = [];
		for (const word of later) {
			seen.push(word);
			if (word === "abc") later.delete("abc");
		}
		expect(seen).toEqual(["abc", "abd", "ax"]);
	});

	it("an unstarted withPrefix sees words added or deleted before it is read", () => {
		const scenarios: {
			start: string[];
			prefix: string;
			mutate: (tree: Trie) => void;
			expected: string[];
		}[] = [
			{
				start: ["abc"],
				prefix: "ab",
				mutate: (tree) => void tree.add("abd"),
				expected: ["abc", "abd"],
			},
			{
				start: ["abc", "abd"],
				prefix: "ab",
				mutate: (tree) => void tree.add("abe"),
				expected: ["abc", "abd", "abe"],
			},
			{
				start: ["abc"],
				prefix: "ab",
				mutate: (tree) => {
					tree.delete("abc");
					tree.add("abx");
				},
				expected: ["abx"],
			},
			{
				start: ["x"],
				prefix: "ab",
				mutate: (tree) => void tree.add("abc"),
				expected: ["abc"],
			},
		];
		for (const { start, prefix, mutate, expected } of scenarios) {
			const tree = new Trie(start);
			const walk = tree.withPrefix(prefix);
			mutate(tree);
			expect([...walk]).toEqual(expected);
		}
	});

	it("clear ends open iterators, started or not", () => {
		const cleared = new Trie(["a", "b", "c"]);
		const first: string[] = [];
		for (const word of cleared) {
			first.push(word);
			cleared.clear();
		}
		expect(first).toEqual(["a"]);

		const unstarted = new Trie(["a", "b"]);
		const words = unstarted.withPrefix("");
		const values = unstarted.values();
		unstarted.clear();
		unstarted.add("a");
		expect([...words]).toEqual([]);
		expect([...values]).toEqual([]);
	});

	it("iterates like a Set of words and calls forEach with thisArg", () => {
		const tree = new Trie(["b", "a"]);
		expect([...tree]).toEqual(["b", "a"]);
		expect([...tree.values()]).toEqual(["b", "a"]);
		expect([...tree.keys()]).toEqual(["b", "a"]);
		expect([...tree.entries()]).toEqual([
			["b", "b"],
			["a", "a"],
		]);
		const seen: unknown[] = [];
		tree.forEach(function (this: unknown, value, key, t) {
			seen.push([value, key, t === tree, this]);
		}, "ctx");
		expect(seen).toEqual([
			["b", "b", true, "ctx"],
			["a", "a", true, "ctx"],
		]);
		expect(() => tree.forEach(undefined as never)).toThrow(
			new TypeError("callback must be a function"),
		);
	});
});
