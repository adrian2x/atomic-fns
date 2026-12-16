import {
	arrayBufferMaxByteLength,
	arrayBufferResizable,
	isSharedBuffer,
	mapEntries,
	nativeTag,
	readWrapper,
	regexpFlags,
	regexpSource,
	setValues,
	sharedBufferIntrinsics,
	typedArrayName,
	viewBuffer,
	viewByteLength,
	viewByteOffset,
} from "../internal/intrinsics.ts";
import { isEnumerable } from "../internal/keys.ts";
import { bytesOf } from "../internal/kind.ts";
import { isObjectPrototype } from "../internal/objectPrototype.ts";
import {
	growArray,
	hasArrayIndex,
	walkArrayIndices,
} from "../internal/sparse.ts";

interface Copies extends Map<object, unknown> {
	/** Buffer copies made for views, keyed by source buffer, so views over one buffer share one copy. */
	buffers?: Map<ArrayBufferLike, ArrayBufferLike>;
}

const dateTime = Date.prototype.getTime;
const mapSet = Map.prototype.set;
const setAdd = Set.prototype.add;

interface TypedArrayConstructor {
	new (
		buffer: ArrayBufferLike,
		offset: number,
		length: number,
	): ArrayBufferView;
	readonly BYTES_PER_ELEMENT: number;
}

/** This realm's typed array constructors by `[[TypedArrayName]]`. */
const VIEW_CONSTRUCTORS = new Map<string, TypedArrayConstructor>([
	["Int8Array", Int8Array],
	["Uint8Array", Uint8Array],
	["Uint8ClampedArray", Uint8ClampedArray],
	["Int16Array", Int16Array],
	["Uint16Array", Uint16Array],
	["Int32Array", Int32Array],
	["Uint32Array", Uint32Array],
	["Float16Array", Float16Array],
	["Float32Array", Float32Array],
	["Float64Array", Float64Array],
	["BigInt64Array", BigInt64Array],
	["BigUint64Array", BigUint64Array],
]);

function defineValue(out: object, key: PropertyKey, value: unknown): void {
	Object.defineProperty(out, key, {
		value,
		enumerable: true,
		writable: true,
		configurable: true,
	});
}

function copyKeys(
	src: object,
	out: object,
	copies: Copies,
	strings: "all" | "none" = "all",
): void {
	const record = src as Record<PropertyKey, unknown>;
	if (strings === "all") {
		for (const key of Object.keys(src)) {
			defineValue(out, key, cloneValue(record[key], copies));
		}
	}
	for (const sym of Object.getOwnPropertySymbols(src)) {
		if (!isEnumerable(src, sym)) continue;
		defineValue(out, sym, cloneValue(record[sym], copies));
	}
}

function withPrototype<T extends object>(out: T, src: object): T {
	const proto = Object.getPrototypeOf(src) as object | null;
	if (Object.getPrototypeOf(out) !== proto) Object.setPrototypeOf(out, proto);
	return out;
}

function finish<T extends object>(
	src: object,
	out: T,
	copies: Copies,
	strings: "all" | "none" = "all",
): T {
	copies.set(src, out);
	copyKeys(src, out, copies, strings);
	return out;
}

// Only the root can defer creating the map until the first object-valued property.
function rootCopies(src: object, out: object): Copies {
	return new Map<object, unknown>().set(src, out);
}

function cloneRecordKeys(
	src: Record<string, unknown>,
	proto: object | null,
	copies?: Copies,
): object {
	if (proto !== null && !isObjectPrototype(proto)) return src;
	// Install any prototype after writing so even __proto__ becomes own data.
	const out = Object.create(null) as Record<string, unknown>;
	copies?.set(src, out);
	const keys = Object.keys(src);
	for (let i = 0; i < keys.length; i++) {
		const key = keys[i];
		let value = src[key];
		if (typeof value === "object" && value !== null) {
			copies ??= rootCopies(src, out);
			value = cloneObject(value, copies);
		}
		out[key] = value;
	}
	if (proto !== null) Object.setPrototypeOf(out, proto);
	return out;
}

/**
 * Most slots a copy reserves up front. A sparse input can have a huge length and few
 * elements, so a longer copy grows only as it fills.
 */
const PREALLOCATE_MAX_LENGTH = 1024;

function cloneArray(src: unknown[], copies?: Copies): unknown[] {
	const length = src.length;
	const out = new Array<unknown>(Math.min(length, PREALLOCATE_MAX_LENGTH));
	copies?.set(src, out);
	let i = 0;
	for (; i < length; i++) {
		let value = src[i];
		if (value === undefined && !hasArrayIndex(src, i)) break;
		if (typeof value === "object" && value !== null) {
			copies ??= rootCopies(src, out);
			value = cloneObject(value, copies);
		}
		out[i] = value;
	}
	if (i < length) {
		// Release the reserved slots so memory stays proportional to the elements copied.
		out.length = i;
		let elements = i;
		walkArrayIndices(
			src,
			(event) => {
				if (event.kind !== "index") return;
				let value = src[event.index];
				if (typeof value === "object" && value !== null) {
					copies ??= rootCopies(src, out);
					value = cloneObject(value, copies);
				}
				out[event.index] = value;
				elements++;
			},
			{ start: i, present: hasArrayIndex },
		);
		growArray(out, length, elements);
	}
	// Fill the array before installing a subclass prototype that might have setters.
	const proto = Object.getPrototypeOf(src) as object | null;
	if (proto !== Array.prototype) Object.setPrototypeOf(out, proto);
	return out;
}

function cloneBuffer(
	src: ArrayBufferLike,
	copies: Copies,
	verifiedTag?: string,
): ArrayBufferLike {
	const buffers = (copies.buffers ??= new Map());
	const known = buffers.get(src);
	if (known !== undefined) return known;
	const tag = verifiedTag ?? nativeTag(src);
	const shared = tag === "[object SharedArrayBuffer]";
	const tagged = shared || tag === "[object ArrayBuffer]";
	const bytes = bytesOf(src);
	const length = bytes.length;
	let out: ArrayBuffer | SharedArrayBuffer;
	if (shared || (!tagged && isSharedBuffer(src))) {
		const { SharedBuffer, growable, maxByteLength } = sharedBufferIntrinsics();
		out = new SharedBuffer(
			length,
			growable(src) ? { maxByteLength: maxByteLength(src) } : undefined,
		);
	} else {
		out = new ArrayBuffer(
			length,
			arrayBufferResizable(src)
				? { maxByteLength: arrayBufferMaxByteLength(src) }
				: undefined,
		);
	}
	// Shared memory can grow between allocation and copying.
	new Uint8Array(out).set(bytes.subarray(0, length));
	withPrototype(out, src);
	buffers.set(src, out);
	// An untagged buffer is a record when reached directly, so only a tagged one shares this copy.
	return tagged ? finish(src, out, copies) : out;
}

function cloneView(src: ArrayBufferView, copies: Copies): unknown {
	const name = typedArrayName(src);
	const buffer = cloneBuffer(viewBuffer(src), copies);
	// The buffer's own keys can lead back to this view, in which case it has already been copied.
	const known = copies.get(src);
	if (known !== undefined) return known;
	let offset = 0;
	let byteLength = 0;
	try {
		const byteOffset = viewByteOffset(src);
		const available = new Uint8Array(buffer).byteLength - byteOffset;
		if (available >= 0) {
			byteLength = Math.min(viewByteLength(src), available);
			offset = byteOffset;
		}
	} catch {
		// Detached or out-of-bounds DataViews have no readable offset or length.
	}
	let out: ArrayBufferView;
	if (name === undefined) {
		out = new DataView(buffer, offset, byteLength);
	} else {
		const ctor = VIEW_CONSTRUCTORS.get(name);
		if (ctor === undefined) throw new TypeError(`cannot copy a ${name}`);
		out = new ctor(
			buffer,
			offset,
			Math.floor(byteLength / ctor.BYTES_PER_ELEMENT),
		);
	}
	return finish(src, withPrototype(out, src), copies, "none");
}

function cloneValue(value: unknown, copies?: Copies): unknown {
	return typeof value === "object" && value !== null
		? cloneObject(value, copies)
		: value;
}

function cloneObject(src: object, copies?: Copies): unknown {
	const known = copies?.get(src);
	if (known !== undefined) return known;
	const tag = nativeTag(src);
	if (tag === "[object Array]") return cloneArray(src as unknown[], copies);
	if (tag === null) return src;
	if (tag !== "[object Object]") {
		return cloneNative(src, tag, copies ?? new Map());
	}

	const proto = Object.getPrototypeOf(src) as object | null;
	const record = src as Record<string, unknown>;
	// Spread reads enumerable symbols, so rule them out before reading any values.
	if (
		proto !== Object.prototype ||
		Object.getOwnPropertySymbols(src).length !== 0
	) {
		return cloneRecordKeys(record, proto, copies);
	}
	const out = { ...record };
	copies?.set(src, out);
	for (const key in out) {
		if (!Object.hasOwn(out, key)) continue;
		const value = out[key];
		if (typeof value === "object" && value !== null) {
			copies ??= rootCopies(src, out);
			out[key] = cloneObject(value, copies);
		}
	}
	return out;
}

function cloneNative(src: object, tag: string, copies: Copies): unknown {
	switch (tag) {
		case "[object Map]": {
			const out = withPrototype(new Map<unknown, unknown>(), src);
			copies.set(src, out);
			for (const [key, value] of mapEntries.call(src) as MapIterator<
				[unknown, unknown]
			>) {
				mapSet.call(out, key, cloneValue(value, copies));
			}
			copyKeys(src, out, copies);
			return out;
		}
		case "[object Set]": {
			const out = withPrototype(new Set<unknown>(), src);
			copies.set(src, out);
			for (const value of setValues.call(src) as SetIterator<unknown>) {
				setAdd.call(out, cloneValue(value, copies));
			}
			copyKeys(src, out, copies);
			return out;
		}
		case "[object Date]":
			return finish(
				src,
				withPrototype(new Date(dateTime.call(src)), src),
				copies,
			);
		case "[object RegExp]": {
			const re = src as RegExp;
			const out = withPrototype(
				new RegExp(regexpSource(re), regexpFlags(re)),
				src,
			);
			copies.set(src, out);
			out.lastIndex = cloneValue(re.lastIndex, copies) as number;
			copyKeys(src, out, copies);
			return out;
		}
		case "[object ArrayBuffer]":
		case "[object SharedArrayBuffer]":
			return cloneBuffer(src as ArrayBufferLike, copies, tag);
		case "[object View]":
			return cloneView(src as ArrayBufferView, copies);
		case "[object Number]":
		case "[object String]":
		case "[object Boolean]":
		case "[object BigInt]":
		case "[object Symbol]": {
			const primitive = readWrapper(src, tag);
			const out = withPrototype(Object(primitive) as object, src);
			// A String wrapper lists one index key per character; only its symbol keys are copied.
			return finish(
				src,
				out,
				copies,
				typeof primitive === "string" ? "none" : "all",
			);
		}
		default:
			return src;
	}
}

/**
 * Returns a deep copy of `value` with its prototype. Plain objects copy only own enumerable
 * string keys. Arrays copy only indexed values, including inherited and non-enumerable ones,
 * and keep holes as holes. Once holes outnumber elements by 256, the rest of the array copies
 * only own enumerable indices.
 *
 * `Map`, `Set`, `Date`, `RegExp`, typed arrays, `DataView`, `ArrayBuffer`, `SharedArrayBuffer`
 * and boxed primitives keep own enumerable symbol keys. All of these except typed arrays,
 * `DataView` and `String` wrappers also keep own enumerable string keys. `Map` keys keep their
 * identity while values are copied. Subclass constructors do not run, so copies lack private
 * fields. A resizable or growable buffer remains so, and a detached buffer
 * copies as an empty buffer. Views are fixed-length snapshots of their readable offsets and
 * lengths, including views that originally tracked buffer growth. View lengths are bounded by the
 * copied buffer length. Views with inaccessible offsets, or offsets past the copied buffer,
 * copy as empty views at offset zero.
 *
 * Other objects, including ordinary class instances, functions, errors and promises, are kept
 * by reference to preserve their identity and any private state. Objects are copied once, so shared
 * references and cycles stay shared and cyclic, and views over the same buffer share a
 * single copied buffer. Nesting is limited by the runtime's call stack. Getter order is
 * unspecified, and getters that mutate the graph during copying are unsupported.
 * @param value The value to copy.
 * @returns The copy.
 * @throws {TypeError} for an unknown typed array kind.
 * @example
 * ```ts
 * const src = { when: new Date(0), tags: new Set(["a"]), list: [{ id: 1 }] };
 * const copy = cloneDeep(src);
 * copy.list[0] === src.list[0]; // false
 * copy.when.getTime(); // 0
 * ```
 */
export function cloneDeep<T>(value: T): T {
	return cloneValue(value) as T;
}
