import { Buffer } from "node:buffer";
import { runInNewContext } from "node:vm";
import { describe, expect, expectTypeOf, it } from "vitest";
import { type DigestAlgorithm, digest } from "../src/hash/digest.ts";

type Input = string | ArrayBuffer | SharedArrayBuffer | ArrayBufferView;

describe("digest", () => {
	it("accepts each SHA algorithm and returns a promise of text", () => {
		expectTypeOf<DigestAlgorithm>().toEqualTypeOf<
			"SHA-1" | "SHA-256" | "SHA-384" | "SHA-512"
		>();
		expectTypeOf(digest).toEqualTypeOf<
			(algorithm: DigestAlgorithm, data: Input) => Promise<string>
		>();
	});

	it.each<[DigestAlgorithm, string]>([
		["SHA-1", "a9993e364706816aba3e25717850c26c9cd0d89d"],
		[
			"SHA-256",
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
		],
		[
			"SHA-384",
			"cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7",
		],
		[
			"SHA-512",
			"ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
		],
	])(
		"returns the lowercase %s hex digest of abc",
		async (algorithm, expected) => {
			await expect(digest(algorithm, "abc")).resolves.toBe(expected);
		},
	);

	const empty =
		"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
	const replacement =
		"83d544ccc223c057d2bf80d3f2a32982c32c3c0db8e2674820da5064783fb097";

	it.each([
		["", empty],
		["😀", "f0443a342c5ef54783a111b51ba56c938e474c32324d90c3a60c9c8e3a37e2d9"],
		["\ud800", replacement],
		["\udfff", replacement],
	])("hashes %j as UTF-8", async (text, expected) => {
		await expect(digest("SHA-256", text)).resolves.toBe(expected);
	});

	const padded = new TextEncoder().encode("--abcd--");
	const shared = new Uint8Array(new SharedArrayBuffer(padded.length));
	shared.set(padded);

	it.each<[string, Input]>([
		["Uint8Array", padded.subarray(2, 6)],
		["Uint16Array", new Uint16Array(padded.buffer, 2, 2)],
		["DataView", new DataView(padded.buffer, 2, 4)],
		["ArrayBuffer", padded.buffer.slice(2, 6)],
		["SharedArrayBuffer", shared.buffer.slice(2, 6)],
		["shared view", shared.subarray(2, 6)],
		["Buffer", Buffer.from(padded).subarray(2, 6)],
		[
			"foreign buffer",
			runInNewContext("new Uint8Array([97,98,99,100]).buffer"),
		],
		[
			"foreign view",
			runInNewContext("new Uint8Array([0,97,98,99,100,0]).subarray(1,5)"),
		],
	])("hashes only the bytes of a %s", async (_, data) => {
		await expect(digest("SHA-256", data)).resolves.toBe(
			"88d4266fd4e6338d13b845fcf289579d209c897823b9217da3e161936f031589",
		);
	});

	it("snapshots an offset shared DataView before returning the promise", async () => {
		const view = new DataView(shared.buffer.slice(0), 2, 4);
		const result = digest("SHA-256", view);
		view.setUint32(0, 0);
		await expect(result).resolves.toBe(
			"88d4266fd4e6338d13b845fcf289579d209c897823b9217da3e161936f031589",
		);
	});

	it("hashes binary data without decoding it as UTF-8", async () => {
		await expect(digest("SHA-256", new Uint8Array([255]))).resolves.toBe(
			"a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89",
		);
	});

	it("hashes an empty view without including adjacent bytes", async () => {
		await expect(digest("SHA-256", padded.subarray(2, 2))).resolves.toBe(empty);
	});

	it("hashes the bytes of a shared DataView with an own constructor property", async () => {
		const view = new DataView(shared.buffer, 2, 4);
		Object.defineProperty(view, "constructor", { value: Uint8Array });
		await expect(digest("SHA-256", view)).resolves.toBe(
			"88d4266fd4e6338d13b845fcf289579d209c897823b9217da3e161936f031589",
		);
	});

	it("hashes the bytes of a null-prototype Uint8Array", async () => {
		const view = Object.setPrototypeOf(new Uint8Array([1]), null) as Uint8Array;
		await expect(digest("SHA-256", view)).resolves.toBe(
			"4bf5122f344554c53bde2ebb8cd2b7e3d1600ad631c385a5d7cce23c7785459a",
		);
	});

	const withOwn = <T extends object>(view: T, key: string, value: unknown) =>
		Object.defineProperty(view, key, { value });
	const lyingPrototype = {
		buffer: new ArrayBuffer(8),
		byteOffset: 0,
		byteLength: 8,
	};

	it.each<[string, () => Input]>([
		[
			"null-prototype DataView",
			() => Object.setPrototypeOf(new DataView(padded.buffer, 2, 4), null),
		],
		[
			"DataView with a lying prototype",
			() =>
				Object.setPrototypeOf(
					new DataView(padded.buffer, 2, 4),
					lyingPrototype,
				),
		],
		[
			"DataView with an own byteOffset",
			() => withOwn(new DataView(padded.buffer, 2, 4), "byteOffset", 0),
		],
		[
			"DataView with an own byteLength",
			() => withOwn(new DataView(padded.buffer, 2, 4), "byteLength", 8),
		],
		[
			"Uint16Array with an own buffer",
			() =>
				withOwn(
					new Uint16Array(padded.buffer, 2, 2),
					"buffer",
					new ArrayBuffer(8),
				),
		],
		[
			"shared Uint8Array with an own unshared buffer",
			() => withOwn(shared.subarray(2, 6), "buffer", new ArrayBuffer(8)),
		],
	])("hashes the bytes of a %s", async (_, view) => {
		await expect(digest("SHA-256", view())).resolves.toBe(
			"88d4266fd4e6338d13b845fcf289579d209c897823b9217da3e161936f031589",
		);
	});

	it.each<[string, (buffer: ArrayBuffer) => Input]>([
		["ArrayBuffer", (buffer) => buffer],
		["DataView", (buffer) => new DataView(buffer)],
	])("rejects a detached %s with TypeError", async (_, wrap) => {
		const buffer = new ArrayBuffer(4);
		const data = wrap(buffer);
		structuredClone(buffer, { transfer: [buffer] });
		await expect(digest("SHA-256", data)).rejects.toThrow(TypeError);
	});

	it.each([
		{ data: 1 },
		{ data: null },
		{ data: [97] },
		{ data: { 0: 97, length: 1 } },
	])("rejects $data with TypeError", async ({ data }) => {
		await expect(digest("SHA-256", data as never)).rejects.toThrow(TypeError);
	});
});
