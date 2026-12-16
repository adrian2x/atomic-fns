/** Access native slots across realms without reading properties from the receiver. */
export function intrinsicGetter<T>(prototype: object, key: PropertyKey) {
	const getter = Object.getOwnPropertyDescriptor(prototype, key)?.get;
	if (getter === undefined) throw new TypeError(`no getter for ${String(key)}`);
	return (value: unknown): T => Reflect.apply(getter, value, []) as T;
}

export const arrayBufferByteLength = intrinsicGetter<number>(
	ArrayBuffer.prototype,
	"byteLength",
);
export const arrayBufferResizable = intrinsicGetter<boolean>(
	ArrayBuffer.prototype,
	"resizable",
);
export const arrayBufferMaxByteLength = intrinsicGetter<number>(
	ArrayBuffer.prototype,
	"maxByteLength",
);

function sharedBufferConstructor(): typeof SharedArrayBuffer | undefined {
	const global = globalThis.SharedArrayBuffer as
		| typeof SharedArrayBuffer
		| undefined;
	if (global !== undefined) return global;
	// Pages without cross-origin isolation hide the global but can still create shared WebAssembly memory.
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

function bindSharedBuffer() {
	const SharedBuffer = sharedBufferConstructor();
	if (SharedBuffer === undefined) return undefined;
	const { prototype } = SharedBuffer;
	return {
		SharedBuffer,
		byteLength: intrinsicGetter<number>(prototype, "byteLength"),
		growable: intrinsicGetter<boolean>(prototype, "growable"),
		maxByteLength: intrinsicGetter<number>(prototype, "maxByteLength"),
	};
}

const shared = bindSharedBuffer();

/** Callers reach this only after a value proved it holds a shared buffer slot. */
export function sharedBufferIntrinsics() {
	if (shared === undefined)
		throw new TypeError("SharedArrayBuffer is not available");
	return shared;
}

export const mapSize = intrinsicGetter<number>(Map.prototype, "size");
export const setSize = intrinsicGetter<number>(Set.prototype, "size");
export const mapEntries = Map.prototype.entries;
export const mapHas = Map.prototype.has;
export const mapGet = Map.prototype.get;
export const setValues = Set.prototype.values;
export const setHas = Set.prototype.has;

const getTime = Date.prototype.getTime;

export function dateTime(value: unknown): number {
	return Reflect.apply(getTime, value, []);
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

const numberValue = Number.prototype.valueOf;
const stringValue = String.prototype.valueOf;
const booleanValue = Boolean.prototype.valueOf;
const bigintValue = BigInt.prototype.valueOf;
const symbolValue = Symbol.prototype.valueOf;

export function readWrapper(value: object, tag: string | null): unknown {
	switch (tag) {
		case "[object Number]":
			return numberValue.call(value);
		case "[object String]":
			return stringValue.call(value);
		case "[object Boolean]":
			return booleanValue.call(value);
		case "[object BigInt]":
			return bigintValue.call(value);
		case "[object Symbol]":
			return symbolValue.call(value);
	}
	return undefined;
}

const slotTags = [
	"[object Date]",
	"[object Map]",
	"[object Set]",
	"[object ArrayBuffer]",
	"[object SharedArrayBuffer]",
	"[object RegExp]",
	"[object Number]",
	"[object String]",
	"[object Boolean]",
	"[object BigInt]",
	"[object Symbol]",
];

export function hasSlot(value: object, tag: string): boolean {
	try {
		switch (tag) {
			case "[object Date]":
				dateTime(value);
				break;
			case "[object Map]":
				mapSize(value);
				break;
			case "[object Set]":
				setSize(value);
				break;
			case "[object ArrayBuffer]":
				arrayBufferByteLength(value);
				break;
			case "[object SharedArrayBuffer]":
				if (shared === undefined) return false;
				shared.byteLength(value);
				break;
			case "[object RegExp]":
				return (
					value !== RegExp.prototype && regexpHasIndices(value) !== undefined
				);
			default:
				return readWrapper(value, tag) !== undefined;
		}
		return true;
	} catch {
		return false;
	}
}

const MAX_TAG_HOPS = 1000;

// Inspect data properties without invoking a user-defined tag getter.
function tagHint(value: object): string | undefined {
	let proto: object | null = Object.hasOwn(value, Symbol.toStringTag)
		? value
		: (Object.getPrototypeOf(value) as object | null);
	let seen: Set<object> | undefined;
	// A proxy can return a fresh prototype on every lookup, which the cycle check never catches.
	for (let hops = 0; proto !== null && hops < MAX_TAG_HOPS; hops++) {
		const descriptor = Object.getOwnPropertyDescriptor(
			proto,
			Symbol.toStringTag,
		);
		if (descriptor !== undefined) {
			const tag: unknown = descriptor.value;
			if (tag === "Map") return "[object Map]";
			if (tag === "Set") return "[object Set]";
			return typeof tag === "string" ? `[object ${tag}]` : undefined;
		}
		if (seen?.has(proto)) break;
		(seen ??= new Set()).add(proto);
		proto = Object.getPrototypeOf(proto) as object | null;
	}
	return undefined;
}

const nativePrototypes = new Map<object, string>([
	[Date.prototype, "[object Date]"],
	[Map.prototype, "[object Map]"],
	[Set.prototype, "[object Set]"],
	[ArrayBuffer.prototype, "[object ArrayBuffer]"],
	[RegExp.prototype, "[object RegExp]"],
	[Number.prototype, "[object Number]"],
	[String.prototype, "[object String]"],
	[Boolean.prototype, "[object Boolean]"],
	[BigInt.prototype, "[object BigInt]"],
	[Symbol.prototype, "[object Symbol]"],
]);
if (shared !== undefined)
	nativePrototypes.set(
		shared.SharedBuffer.prototype,
		"[object SharedArrayBuffer]",
	);

/**
 * The native kind a same-realm chain can hold: the first native prototype on it, or `null` when
 * it reaches `Object.prototype` or starts at `null` first. `undefined` means the chain is foreign
 * or could not be walked, so any kind is possible.
 */
function localKind(value: object): string | null | undefined {
	let proto = Object.getPrototypeOf(value) as object | null;
	if (proto === null) return null;
	for (let hops = 0; proto !== null && hops < MAX_TAG_HOPS; hops++) {
		if (proto === Object.prototype) return null;
		const tag = nativePrototypes.get(proto);
		if (tag !== undefined) return tag;
		proto = Object.getPrototypeOf(proto) as object | null;
	}
	return undefined;
}

function taggedKind(value: object): string | null {
	let hint;
	try {
		hint = tagHint(value);
	} catch {
		// A proxy can deny prototype or descriptor inspection.
	}
	if (hint !== undefined && slotTags.includes(hint) && hasSlot(value, hint))
		return hint;
	let local;
	try {
		local = localKind(value);
	} catch {
		// A proxy can deny prototype inspection.
	}
	// A same-realm object can only hold the slot its chain inherits, whatever its tag says.
	if (local !== undefined)
		return local !== null && local !== hint && hasSlot(value, local)
			? local
			: null;
	for (const tag of slotTags) {
		if (tag !== hint && hasSlot(value, tag)) return tag;
	}
	return null;
}

function untaggedObjectTag(value: object): string | undefined {
	let tagged: boolean;
	try {
		tagged = Symbol.toStringTag in value;
	} catch {
		// A proxy can deny tag inspection.
		return undefined;
	}
	return tagged ? undefined : Object.prototype.toString.call(value);
}

export function nativeTag(value: object): string | null {
	if (Array.isArray(value)) return "[object Array]";
	if (ArrayBuffer.isView(value)) return "[object View]";
	const tag = untaggedObjectTag(value);
	if (tag === undefined) return taggedKind(value);
	if (
		tag === "[object Object]" ||
		tag === "[object Arguments]" ||
		tag === "[object Error]"
	)
		return tag;
	// A proxy can supply a tag even when its has trap reports no such property.
	return hasSlot(value, tag) ? tag : null;
}

export function isArrayBuffer(value: object): value is ArrayBuffer {
	return nativeTag(value) === "[object ArrayBuffer]";
}

/** A view proves its backing store is one of the two buffer kinds, even without a tag. */
export function isSharedBuffer(
	value: ArrayBufferLike,
): value is SharedArrayBuffer {
	const tag = nativeTag(value);
	return (
		tag === "[object SharedArrayBuffer]" ||
		// The caller already knows this is a buffer, so any other tag gets the exact probe.
		(tag !== "[object ArrayBuffer]" &&
			hasSlot(value, "[object SharedArrayBuffer]"))
	);
}

export function isRegExp(value: unknown): value is RegExp {
	return (
		typeof value === "object" &&
		value !== null &&
		nativeTag(value) === "[object RegExp]"
	);
}

export function unbox(value: unknown, mode: "all" | "json" = "all"): unknown {
	if (
		value === null ||
		typeof value !== "object" ||
		Array.isArray(value) ||
		ArrayBuffer.isView(value)
	)
		return value;
	const tag = untaggedObjectTag(value) ?? taggedKind(value);
	if (
		tag === null ||
		tag === "[object Object]" ||
		(mode === "json" && tag === "[object Symbol]")
	)
		return value;
	try {
		return readWrapper(value, tag) ?? value;
	} catch {
		return value;
	}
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
	return !ArrayBuffer.isView(value) || typedArrayName(value) === undefined
		? undefined
		: typedArrayElementCount(value);
}

export function viewBuffer(value: ArrayBufferView): ArrayBufferLike {
	return !ArrayBuffer.isView(value) || typedArrayName(value) === undefined
		? dataViewBuffer(value)
		: typedArrayBuffer(value);
}

export function viewByteOffset(value: ArrayBufferView): number {
	return !ArrayBuffer.isView(value) || typedArrayName(value) === undefined
		? dataViewOffset(value)
		: typedArrayOffset(value);
}

export function viewByteLength(value: ArrayBufferView): number {
	return !ArrayBuffer.isView(value) || typedArrayName(value) === undefined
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
