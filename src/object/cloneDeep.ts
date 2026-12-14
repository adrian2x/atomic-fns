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
	ArrayIndexCursor,
	growArray,
	isCanonicalArrayIndex,
} from "../internal/sparse.ts";
import { enterDepth, exitDepth, guardDepth } from "../internal/walk.ts";

interface Copies extends Map<object, unknown> {
	/** Buffer copies made for views, keyed by source buffer, so views over one buffer share one copy. */
	buffers?: Map<ArrayBufferLike, ArrayBufferLike>;
	pendingViews?: Set<object>;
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

/** Which own enumerable keys {@link copyKeys} copies besides symbols. */
type StringKeys = "all" | "non-index" | "none";

type CloneFrame<Result = unknown> = Generator<unknown, Result, unknown>;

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

function* copyKeys(
	src: object,
	out: object,
	strings: StringKeys,
): CloneFrame<void> {
	const record = src as Record<PropertyKey, unknown>;
	if (strings !== "none") {
		for (const key of Object.keys(src)) {
			if (strings === "non-index" && isCanonicalArrayIndex(key)) continue;
			defineValue(out, key, yield record[key]);
		}
	}
	for (const sym of Object.getOwnPropertySymbols(src)) {
		if (!isEnumerable(src, sym)) continue;
		defineValue(out, sym, yield record[sym]);
	}
}

function withPrototype<T extends object>(out: T, src: object): T {
	const proto = Object.getPrototypeOf(src) as object | null;
	if (Object.getPrototypeOf(out) !== proto) Object.setPrototypeOf(out, proto);
	return out;
}

function* finish<T extends object>(
	src: object,
	out: T,
	copies: Copies,
	strings: StringKeys,
): CloneFrame<T> {
	copies.set(src, out);
	yield* copyKeys(src, out, strings);
	return out;
}

function* cloneBuffer(
	src: ArrayBufferLike,
	copies: Copies,
	view?: ArrayBufferView,
): CloneFrame<ArrayBufferLike> {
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
	if (tag !== "[object ArrayBuffer]" && tag !== "[object SharedArrayBuffer]")
		return out;
	if (view === undefined) return yield* finish(src, out, copies, "all");

	// A back edge can reach the view before its dimensions are sampled.
	const pendingViews = (copies.pendingViews ??= new Set());
	pendingViews.add(view);
	try {
		return yield* finish(src, out, copies, "all");
	} finally {
		pendingViews.delete(view);
	}
}

function* cloneView(src: ArrayBufferView, copies: Copies): CloneFrame {
	const name = typedArrayName(src);
	const buffer = yield* cloneBuffer(viewBuffer(src), copies, src);
	// A back edge allocates the view, but its own children belong at the original depth.
	const known = copies.get(src);
	if (known !== undefined) {
		yield* copyKeys(src, known as object, "none");
		return known;
	}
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
	withPrototype(out, src);
	copies.set(src, out);
	if (!copies.pendingViews?.has(src)) yield* copyKeys(src, out, "none");
	return out;
}

function* cloneObject(src: object, copies: Copies): CloneFrame {
	const countDepth = !copies.pendingViews?.has(src);
	if (countDepth) enterDepth();
	try {
		switch (kindOf(src)) {
			case "plain":
				return yield* finish(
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
				const indices = new ArrayIndexCursor(list, list.length);
				for (
					let i = indices.nextOwnIndex();
					i !== undefined;
					i = indices.nextOwnIndex()
				) {
					defineValue(out, i, yield list[i]);
				}
				if (out.length < length)
					growArray(out, length, Object.keys(out).length);
				yield* copyKeys(src, out, "non-index");
				return out;
			}
			case "map": {
				const out = withPrototype(new Map<unknown, unknown>(), src);
				copies.set(src, out);
				for (const [key, value] of mapEntries.call(src) as MapIterator<
					[unknown, unknown]
				>) {
					mapSet.call(out, key, yield value);
				}
				yield* copyKeys(src, out, "all");
				return out;
			}
			case "set": {
				const out = withPrototype(new Set<unknown>(), src);
				copies.set(src, out);
				for (const value of setValues.call(src) as SetIterator<unknown>) {
					setAdd.call(out, yield value);
				}
				yield* copyKeys(src, out, "all");
				return out;
			}
			case "date":
				return yield* finish(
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
				out.lastIndex = (yield re.lastIndex) as number;
				yield* copyKeys(src, out, "all");
				return out;
			}
			case "buffer":
				return yield* cloneBuffer(src as ArrayBufferLike, copies);
			case "view":
				return yield* cloneView(src as ArrayBufferView, copies);
			case "boxed": {
				const primitive = unbox(src);
				const out = withPrototype(Object(primitive) as object, src);
				// A String wrapper lists one index key per character; only its symbol keys are copied.
				return yield* finish(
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
		if (countDepth) exitDepth();
	}
}

function cloneValue(value: unknown): unknown {
	const copies: Copies = new Map();
	const frames: CloneFrame[] = [];
	try {
		while (true) {
			if (value !== null && typeof value === "object") {
				const known = copies.get(value);
				if (known === undefined) {
					frames.push(cloneObject(value, copies));
					value = undefined;
				} else {
					value = known;
				}
			}
			while (frames.length > 0) {
				const step = frames[frames.length - 1].next(value);
				value = step.value;
				if (!step.done) break;
				frames.pop();
			}
			if (frames.length === 0) return value;
		}
	} catch (error) {
		while (frames.length > 0) {
			try {
				frames.pop()?.throw(error);
			} catch {
				// Resuming a suspended frame closes its iterators and propagates the error.
			}
		}
		throw error;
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
	return guardDepth(() => cloneValue(value)) as T;
}
