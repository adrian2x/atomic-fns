import {
	arrayBufferMaxByteLength,
	arrayBufferResizable,
	isSharedArrayBuffer,
	SharedBuffer,
	sharedArrayBufferGrowable,
	sharedArrayBufferMaxByteLength,
	viewBuffer,
	viewByteLength,
	viewByteOffset,
} from "../internal/intrinsics.ts";
import { isEnumerable } from "../internal/keys.ts";
import {
	bytesOf,
	kindOf,
	typedArrayLength,
	typedArrayName,
	unbox,
} from "../internal/kind.ts";
import { isCanonicalArrayIndex, walkArray } from "../internal/sparse.ts";
import { enterDepth, exitDepth, guardDepth } from "../internal/walk.ts";

type Copies = Map<object, unknown>;

const dateTime = Date.prototype.getTime;
const mapEntries = Map.prototype.entries;
const mapSet = Map.prototype.set;
const setValues = Set.prototype.values;
const setAdd = Set.prototype.add;

type ViewConstructor = new (
	buffer: ArrayBufferLike,
	offset: number,
	length: number,
) => ArrayBufferView;

/** This realm's typed array constructors by `[[TypedArrayName]]`. */
const VIEW_CONSTRUCTORS = new Map<string, ViewConstructor>([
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

function cloneBuffer(
	src: ArrayBuffer | SharedArrayBuffer,
	copies: Copies,
): ArrayBufferLike {
	const known = copies.get(src);
	if (known !== undefined) return known as ArrayBufferLike;
	const bytes = bytesOf(src);
	const length = bytes.length;
	let out: ArrayBuffer | SharedArrayBuffer;
	if (SharedBuffer !== undefined && isSharedArrayBuffer(src)) {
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
	new Uint8Array(out).set(bytes.subarray(0, length));
	return finish(src, withPrototype(out, src), copies, "all");
}

function cloneView(src: ArrayBufferView, copies: Copies): unknown {
	const name = typedArrayName(src);
	const isDataView = name === undefined;
	const buffer = cloneBuffer(viewBuffer(src), copies);
	// The buffer's own keys can lead back to this view, in which case it has already been copied.
	const known = copies.get(src);
	if (known !== undefined) return known;
	let offset = 0;
	let length = 0;
	try {
		const byteOffset = viewByteOffset(src);
		length = isDataView ? viewByteLength(src) : (typedArrayLength(src) ?? 0);
		offset = byteOffset;
	} catch {
		// Detached or out-of-bounds DataViews have no readable offset or length.
	}
	const ctor = isDataView
		? (DataView as unknown as ViewConstructor)
		: VIEW_CONSTRUCTORS.get(name);
	if (ctor === undefined)
		throw new TypeError(`cannot copy a ${name ?? "view"}`);
	return finish(
		src,
		withPrototype(new ctor(buffer, offset, length), src),
		copies,
		"none",
	);
}

function cloneObject(src: object, copies: Copies): unknown {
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
			out.length = list.length;
			walkArray(list, (event) => {
				if (event.kind === "value")
					out[event.index] = cloneValue(event.value, copies);
			});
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
			const out = withPrototype(new RegExp(re.source, re.flags), src);
			out.lastIndex = re.lastIndex;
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
}

function cloneValue(value: unknown, copies: Copies): unknown {
	if (value === null || typeof value !== "object") return value;
	const known = copies.get(value);
	if (known !== undefined) return known;
	enterDepth();
	try {
		return cloneObject(value, copies);
	} finally {
		exitDepth();
	}
}

/**
 * Returns a deep copy of `value`. Plain objects, arrays, `Map`, `Set`, `Date`, `RegExp`, typed
 * arrays, `DataView`, `ArrayBuffer`, `SharedArrayBuffer`, and boxed primitives are copied with
 * their prototype (so subclasses stay subclasses) and their own enumerable symbol keys. All of
 * these except typed arrays, `DataView`, and `String` wrappers also keep their own enumerable
 * string keys, and arrays keep their holes. `Map` keys keep their identity, while values are
 * copied. Subclass copies receive only the prototype: the constructor does not run, so the copy has
 * none of its private fields. A resizable or growable buffer remains so, and a detached buffer
 * copies as an empty buffer.
 *
 * Class instances, functions, errors, promises, and all other objects are kept by reference:
 * `structuredClone` throws on them, and copying their fields would produce an object without its
 * private state and invariants. An object reached more than once is copied only once, so shared
 * references and cycles stay shared and cyclic in the copy, and views over the same buffer share a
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
