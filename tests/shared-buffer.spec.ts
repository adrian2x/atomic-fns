import { afterEach, describe, expect, test, vi } from "vitest";

const NativeSharedArrayBuffer = SharedArrayBuffer;
const tagOf = (value: unknown) => Object.prototype.toString.call(value);

// The intrinsics bind at module load, so each test loads a fresh copy against its stubbed globals.
async function loadCloneDeep() {
	vi.resetModules();
	return (await import("../src/object/cloneDeep.ts")).cloneDeep;
}

afterEach(() => {
	vi.unstubAllGlobals();
	// Specs share this worker (isolate: false), so drop the copies bound to stubbed globals.
	vi.resetModules();
});

describe("cloneDeep shared buffers", () => {
	test("copies a SharedArrayBuffer without WebAssembly, as under node --jitless", async () => {
		vi.stubGlobal("WebAssembly", undefined);
		const cloneDeep = await loadCloneDeep();
		const buffer = new NativeSharedArrayBuffer(8);
		const copy = cloneDeep(buffer);

		expect(copy).not.toBe(buffer);
		expect(copy).toBeInstanceOf(NativeSharedArrayBuffer);
	});

	test("copies shared WebAssembly memory when a page hides the global", async () => {
		const { buffer } = new WebAssembly.Memory({
			initial: 0,
			maximum: 0,
			shared: true,
		});
		vi.stubGlobal("SharedArrayBuffer", undefined);
		const cloneDeep = await loadCloneDeep();
		const copy = cloneDeep(buffer);

		expect(copy).not.toBe(buffer);
		expect(tagOf(copy)).toBe("[object SharedArrayBuffer]");
	});

	test("does not throw when neither source exists", async () => {
		vi.stubGlobal("SharedArrayBuffer", undefined);
		vi.stubGlobal("WebAssembly", undefined);
		const cloneDeep = await loadCloneDeep();

		expect(() => cloneDeep(new NativeSharedArrayBuffer(8))).not.toThrow();
	});

	test("copies a subclass that hides its tag on a fresh load", async () => {
		const cloneDeep = await loadCloneDeep();
		class Hidden extends NativeSharedArrayBuffer {}
		Object.defineProperty(Hidden.prototype, Symbol.toStringTag, {
			get: () => "Hidden",
		});
		const buffer = new Hidden(8);
		const copy = cloneDeep(buffer);

		expect(copy).not.toBe(buffer);
		expect(copy).toBeInstanceOf(Hidden);
		expect(copy.byteLength).toBe(8);
	});
});
