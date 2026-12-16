import { afterEach, describe, expect, test, vi } from "vitest";

type Intrinsics = typeof import("../src/internal/intrinsics.ts");

const NativeSharedArrayBuffer = SharedArrayBuffer;

// A query makes each import evaluate the module again against the globals stubbed at that moment.
async function loadIntrinsics(query: string): Promise<Intrinsics> {
	const specifier = `../src/internal/intrinsics.ts?${query}`;
	return (await import(/* @vite-ignore */ specifier)) as Intrinsics;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("shared buffer intrinsics", () => {
	test("bind the global constructor without WebAssembly, as under node --jitless", async () => {
		vi.stubGlobal("WebAssembly", undefined);
		const { nativeTag, isSharedBuffer, sharedBufferIntrinsics } =
			await loadIntrinsics("jitless");
		const buffer = new NativeSharedArrayBuffer(8);

		expect(nativeTag(buffer)).toBe("[object SharedArrayBuffer]");
		expect(isSharedBuffer(buffer)).toBe(true);
		expect(sharedBufferIntrinsics().SharedBuffer).toBe(NativeSharedArrayBuffer);
	});

	test("bind shared WebAssembly memory when a page hides the global", async () => {
		const memory = new WebAssembly.Memory({
			initial: 0,
			maximum: 0,
			shared: true,
		});
		vi.stubGlobal("SharedArrayBuffer", undefined);
		const { nativeTag, isSharedBuffer, sharedBufferIntrinsics } =
			await loadIntrinsics("hidden-global");

		expect(nativeTag(memory.buffer)).toBe("[object SharedArrayBuffer]");
		expect(isSharedBuffer(memory.buffer)).toBe(true);
		expect(sharedBufferIntrinsics().SharedBuffer).toBe(
			memory.buffer.constructor,
		);
	});

	test("report no shared slot when neither source exists", async () => {
		vi.stubGlobal("SharedArrayBuffer", undefined);
		vi.stubGlobal("WebAssembly", undefined);
		const { hasSlot, nativeTag, isSharedBuffer } =
			await loadIntrinsics("no-source");
		const buffer = new NativeSharedArrayBuffer(8);

		expect(hasSlot(buffer, "[object SharedArrayBuffer]")).toBe(false);
		expect(nativeTag(buffer)).toBeNull();
		expect(isSharedBuffer(buffer)).toBe(false);
		expect(nativeTag(new ArrayBuffer(8))).toBe("[object ArrayBuffer]");
	});

	test("recognize a subclass that hides its tag before any shared buffer was seen", async () => {
		const { nativeTag } = await loadIntrinsics("subclass");
		class Hidden extends NativeSharedArrayBuffer {}
		Object.defineProperty(Hidden.prototype, Symbol.toStringTag, {
			get: () => "Hidden",
		});

		expect(nativeTag(new Hidden(8))).toBe("[object SharedArrayBuffer]");
	});
});
