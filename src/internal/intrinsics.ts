/** Access native slots across realms without reading properties from the receiver. */
export function intrinsicGetter<T>(prototype: object, key: PropertyKey) {
	const getter = Object.getOwnPropertyDescriptor(prototype, key)?.get;
	if (getter === undefined) throw new TypeError(`no getter for ${String(key)}`);
	return (value: unknown): T => Reflect.apply(getter, value, []) as T;
}

function hasSlot(read: (value: unknown) => unknown, value: unknown): boolean {
	if (value === null || typeof value !== "object") return false;
	try {
		read(value);
		return true;
	} catch {
		return false;
	}
}

export const arrayBufferByteLength = intrinsicGetter<number>(
	ArrayBuffer.prototype,
	"byteLength",
);
function getSharedArrayBufferConstructor():
	| typeof SharedArrayBuffer
	| undefined {
	if (typeof SharedArrayBuffer !== "undefined") return SharedArrayBuffer;
	// A browser can hide the global while still exposing shared WebAssembly memory.
	try {
		const memory = new WebAssembly.Memory({
			initial: 0,
			maximum: 0,
			shared: true,
		});
		return memory.buffer.constructor as typeof SharedArrayBuffer;
	} catch {
		return undefined;
	}
}

export const SharedBuffer = getSharedArrayBufferConstructor();
const sharedArrayBufferByteLength =
	SharedBuffer === undefined
		? undefined
		: intrinsicGetter<number>(SharedBuffer.prototype, "byteLength");

export function isArrayBuffer(value: unknown): value is ArrayBuffer {
	return hasSlot(arrayBufferByteLength, value);
}

export function isSharedArrayBuffer(
	value: unknown,
): value is SharedArrayBuffer {
	return (
		sharedArrayBufferByteLength !== undefined &&
		hasSlot(sharedArrayBufferByteLength, value)
	);
}

export const arrayBufferResizable = intrinsicGetter<boolean>(
	ArrayBuffer.prototype,
	"resizable",
);
export const arrayBufferMaxByteLength = intrinsicGetter<number>(
	ArrayBuffer.prototype,
	"maxByteLength",
);
export const sharedArrayBufferGrowable =
	SharedBuffer === undefined
		? undefined
		: intrinsicGetter<boolean>(SharedBuffer.prototype, "growable");
export const sharedArrayBufferMaxByteLength =
	SharedBuffer === undefined
		? undefined
		: intrinsicGetter<number>(SharedBuffer.prototype, "maxByteLength");

export const mapSize = intrinsicGetter<number>(Map.prototype, "size");
export const setSize = intrinsicGetter<number>(Set.prototype, "size");
export const mapEntries = Map.prototype.entries;
export const setValues = Set.prototype.values;

export function isMap(value: unknown): value is Map<unknown, unknown> {
	return hasSlot(mapSize, value);
}

export function isSet(value: unknown): value is Set<unknown> {
	return hasSlot(setSize, value);
}

export const regexpSource = intrinsicGetter<string>(RegExp.prototype, "source");
const regexpFlagsByName = [
	["d", "hasIndices"],
	["g", "global"],
	["i", "ignoreCase"],
	["m", "multiline"],
	["s", "dotAll"],
	["u", "unicode"],
	["v", "unicodeSets"],
	["y", "sticky"],
].map(
	([flag, name]) =>
		[flag, intrinsicGetter<boolean>(RegExp.prototype, name)] as const,
);

export function isRegExp(value: unknown): value is RegExp {
	return value !== RegExp.prototype && hasSlot(regexpSource, value);
}

export function regexpFlags(value: RegExp): string {
	let flags = "";
	for (const [flag, hasFlag] of regexpFlagsByName) {
		if (hasFlag(value)) flags += flag;
	}
	return flags;
}

const typedArrayPrototype = Object.getPrototypeOf(
	Uint8Array.prototype,
) as object;
export const typedArrayName = intrinsicGetter<string | undefined>(
	typedArrayPrototype,
	Symbol.toStringTag,
);
const elementCount = intrinsicGetter<number>(typedArrayPrototype, "length");
const typedArrayBuffer = intrinsicGetter<ArrayBufferLike>(
	typedArrayPrototype,
	"buffer",
);
const typedArrayOffset = intrinsicGetter<number>(
	typedArrayPrototype,
	"byteOffset",
);
const typedArrayByteLength = intrinsicGetter<number>(
	typedArrayPrototype,
	"byteLength",
);
const dataViewBuffer = intrinsicGetter<ArrayBufferLike>(
	DataView.prototype,
	"buffer",
);
const dataViewOffset = intrinsicGetter<number>(
	DataView.prototype,
	"byteOffset",
);
const dataViewByteLength = intrinsicGetter<number>(
	DataView.prototype,
	"byteLength",
);

/** A typed array's element count (0 when detached), or undefined for other objects. */
export function typedArrayLength(value: object): number | undefined {
	return typedArrayName(value) === undefined ? undefined : elementCount(value);
}

export function viewBuffer(value: ArrayBufferView): ArrayBufferLike {
	return typedArrayName(value) === undefined
		? dataViewBuffer(value)
		: typedArrayBuffer(value);
}

export function viewByteOffset(value: ArrayBufferView): number {
	return typedArrayName(value) === undefined
		? dataViewOffset(value)
		: typedArrayOffset(value);
}

export function viewByteLength(value: ArrayBufferView): number {
	return typedArrayName(value) === undefined
		? dataViewByteLength(value)
		: typedArrayByteLength(value);
}

/** The bytes a view covers, without copying. */
export function viewBytes(value: ArrayBufferView): Uint8Array {
	return new Uint8Array(
		viewBuffer(value),
		viewByteOffset(value),
		viewByteLength(value),
	);
}
