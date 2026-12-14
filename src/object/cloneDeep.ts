import {
	arrayBufferMaxByteLength,
	arrayBufferResizable,
	isSharedBuffer,
	mapEntries,
	nativeTag,
	regexpFlags,
	regexpSource,
	setValues,
	SharedBuffer,
	sharedArrayBufferGrowable,
	sharedArrayBufferMaxByteLength,
	typedArrayName,
	viewBuffer,
	viewByteLength,
	viewByteOffset,
} from "../internal/intrinsics.ts";
import { isEnumerable } from "../internal/keys.ts";
import { bytesOf, kindOf, unbox } from "../internal/kind.ts";
import {
	growArray,
	isCanonicalArrayIndex,
	walkArrayIndices,
} from "../internal/sparse.ts";
import { enterDepth, exitDepth, guardDepth } from "../internal/walk.ts";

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
	["Float32Array", Float32Array],
	["Float64Array", Float64Array],
	["BigInt64Array", BigInt64Array],
	["BigUint64Array", BigUint64Array],
]);
if (typeof Float16Array === "function") {
	VIEW_CONSTRUCTORS.set("Float16Array", Float16Array);
}

/** Which own enumerable keys {@link copyKeys} copies besides symbols. */
type StringKeys = "all" | "non-index" | "none";

function defineValue(out: object, key: PropertyKey, value: unknown): void {
	const proto: unknown = Object.getPrototypeOf(out);
	// Only an ordinary prototype chain lets `in` rule out setters without running proxy traps.
	if (
		(proto === null ||
			proto === Object.prototype ||
			proto === Array.prototype) &&
		!(key in out)
	) {
		(out as Record<PropertyKey, unknown>)[key] = value;
		return;
	}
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
	strings: StringKeys,
): void {
	const record = src as Record<PropertyKey, unknown>;
	if (strings !== "none") {
		for (const key of Object.keys(src)) {
			if (strings === "non-index" && isCanonicalArrayIndex(key)) continue;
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
	strings: StringKeys,
): T {
	copies.set(src, out);
	copyKeys(src, out, copies, strings);
	return out;
}

function cloneBuffer(src: ArrayBufferLike, copies: Copies): ArrayBufferLike {
	const buffers = (copies.buffers ??= new Map());
	const known = buffers.get(src);
	if (known !== undefined) return known;
	const bytes = bytesOf(src);
	const length = bytes.length;
	let out: ArrayBuffer | SharedArrayBuffer;
	if (SharedBuffer !== undefined && isSharedBuffer(src)) {
		out = new SharedBuffer(
			length,
			sharedArrayBufferGrowable?.(src)
				? { maxByteLength: sharedArrayBufferMaxByteLength?.(src) }
				: undefined,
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
	const tag = nativeTag(src);
	return tag === "[object ArrayBuffer]" || tag === "[object SharedArrayBuffer]"
		? finish(src, out, copies, "all")
		: out;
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

function cloneValue(value: unknown, copies: Copies): unknown {
	if (value === null || typeof value !== "object") return value;
	const known = copies.get(value);
	if (known !== undefined) return known;
	const src = value;
	enterDepth();
	try {
		switch (kindOf(src)) {
			case "plain":
				return finish(
					src,
					Object.create(Object.getPrototypeOf(src) as object | null),
					copies,
					"all",
				);
			case "array": {
				const list = src as unknown[];
				const out = withPrototype([] as unknown[], src);
				copies.set(src, out);
				const length = list.length;
				walkArrayIndices(list, (event) => {
					if (event.kind === "index")
						defineValue(
							out,
							event.index,
							cloneValue(list[event.index], copies),
						);
				});
				if (out.length < length)
					growArray(out, length, Object.keys(out).length);
				copyKeys(src, out, copies, "non-index");
				return out;
			}
			case "map": {
				const out = withPrototype(new Map<unknown, unknown>(), src);
				copies.set(src, out);
				for (const [key, value] of mapEntries.call(src) as MapIterator<
					[unknown, unknown]
				>) {
					mapSet.call(out, key, cloneValue(value, copies));
				}
				copyKeys(src, out, copies, "all");
				return out;
			}
			case "set": {
				const out = withPrototype(new Set<unknown>(), src);
				copies.set(src, out);
				for (const value of setValues.call(src) as SetIterator<unknown>) {
					setAdd.call(out, cloneValue(value, copies));
				}
				copyKeys(src, out, copies, "all");
				return out;
			}
			case "date":
				return finish(
					src,
					withPrototype(new Date(dateTime.call(src)), src),
					copies,
					"all",
				);
			case "regexp": {
				const re = src as RegExp;
				const out = withPrototype(
					new RegExp(regexpSource(re), regexpFlags(re)),
					src,
				);
				copies.set(src, out);
				out.lastIndex = cloneValue(re.lastIndex, copies) as number;
				return finish(src, out, copies, "all");
			}
			case "buffer":
				return cloneBuffer(src as ArrayBuffer | SharedArrayBuffer, copies);
			case "view":
				return cloneView(src as ArrayBufferView, copies);
			case "boxed": {
				const primitive = unbox(src);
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
	} finally {
		exitDepth();
	}
}

/**
 * Returns a deep copy of `value`. Plain objects, arrays, `Map`, `Set`, `Date`, `RegExp`, typed
 * arrays, `DataView`, `ArrayBuffer`, `SharedArrayBuffer`, and boxed primitives are copied with
 * their prototype (so subclasses stay subclasses) and their own enumerable symbol keys. All of
 * these except typed arrays, `DataView`, and `String` wrappers also keep their own enumerable
 * string keys. Arrays copy own enumerable indices and keep other positions as holes. `Map` keys
 * keep their identity, while values are copied. Subclass copies receive only the prototype: the constructor does not run, so the copy has
 * none of its private fields. A resizable or growable buffer remains so, and a detached buffer
 * copies as an empty buffer. Views are fixed-length snapshots of their readable offsets and
 * lengths, including views that originally tracked buffer growth. View lengths are bounded by the
 * copied buffer length. Views with inaccessible offsets, or offsets past the copied buffer,
 * copy as empty views at offset zero.
 *
 * Other objects, including ordinary class instances, functions, errors and promises, are kept
 * by reference to preserve their identity and any private state. Objects are copied once, so shared
 * references and cycles stay shared and cyclic, and views over the same buffer share a
 * single copied buffer.
 * @param value The value to copy.
 * @returns The copy.
 * @throws {RangeError} if nesting exceeds 1000 levels.
 * @throws {TypeError} for a typed array kind with no constructor in this runtime.
 * @example
 * ```ts
 * const src = { when: new Date(0), tags: new Set(["a"]), list: [{ id: 1 }] };
 * const copy = cloneDeep(src);
 * copy.list[0] === src.list[0]; // false
 * copy.when.getTime(); // 0
 * ```
 */
export function cloneDeep<T>(value: T): T {
	return guardDepth(() => cloneValue(value, new Map())) as T;
}
