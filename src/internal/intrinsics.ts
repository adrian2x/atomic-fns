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
export const mapHas = Map.prototype.has;
export const mapGet = Map.prototype.get;
export const setValues = Set.prototype.values;
export const setHas = Set.prototype.has;

export function isMap(value: unknown): value is Map<unknown, unknown> {
	return hasSlot(mapSize, value);
}

export function isSet(value: unknown): value is Set<unknown> {
	return hasSlot(setSize, value);
}

const getTime = Date.prototype.getTime;

export function dateTime(value: unknown): number {
	return Reflect.apply(getTime, value, []);
}

export function isDate(value: object): value is Date {
	return hasSlot(dateTime, value);
}

const jsonUnboxers = [
	Number.prototype.valueOf,
	String.prototype.valueOf,
	Boolean.prototype.valueOf,
	BigInt.prototype.valueOf,
];
const unboxers = [...jsonUnboxers, Symbol.prototype.valueOf];

/** Read the primitive slot of a wrapper, leaving other values unchanged. */
export function unbox(value: unknown, mode: "all" | "json" = "all"): unknown {
	if (value === null || typeof value !== "object") return value;
	for (const read of mode === "json" ? jsonUnboxers : unboxers) {
		try {
			return Reflect.apply(read, value, []);
		} catch {
			// A mismatched intrinsic rejects its receiver without consulting its properties.
		}
	}
	return value;
}

export const regexpSource = intrinsicGetter<string>(RegExp.prototype, "source");
const regexpHasIndices = intrinsicGetter<boolean>(
	RegExp.prototype,
	"hasIndices",
);
const regexpFlagsByName = [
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
	return value !== RegExp.prototype && hasSlot(regexpHasIndices, value);
}

export function regexpFlags(value: RegExp): string {
	let flags = regexpHasIndices(value) ? "d" : "";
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
export const typedArrayElementCount = intrinsicGetter<number>(
	typedArrayPrototype,
	"length",
);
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
	return typedArrayName(value) === undefined
		? undefined
		: typedArrayElementCount(value);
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
