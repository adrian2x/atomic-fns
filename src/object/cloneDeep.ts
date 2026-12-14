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

type CopyMode = "all" | "array" | "map" | "set" | "regexp" | "symbols";
type CloneSteps = Generator<object, void, unknown>;

interface CloneFrame {
	readonly parent: CloneFrame | undefined;
	readonly out: object;
	readonly steps: CloneSteps | undefined;
	readonly resumeView: (() => CloneFrame) | undefined;
}

interface PendingView {
	readonly src: ArrayBufferView;
	readonly name: string | undefined;
}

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

function isObject(value: unknown): value is object {
	return value !== null && typeof value === "object";
}

// Each suspension keeps the current read or iterator open until its child is copied.
function* copyContents(
	src: object,
	out: object,
	copies: Copies,
	mode: CopyMode,
): CloneSteps {
	switch (mode) {
		case "array": {
			const list = src as unknown[];
			const array = out as unknown[];
			const length = list.length;
			const indices = new ArrayIndexCursor(list, list.length);
			for (
				let index = indices.nextOwnIndex();
				index !== undefined;
				index = indices.nextOwnIndex()
			) {
				const value = list[index];
				defineValue(array, index, isObject(value) ? yield value : value);
			}
			if (array.length < length)
				growArray(array, length, Object.keys(array).length);
			break;
		}
		case "map":
			for (const [key, value] of mapEntries.call(src) as MapIterator<
				[unknown, unknown]
			>) {
				mapSet.call(
					out as Map<unknown, unknown>,
					key,
					isObject(value) ? yield value : value,
				);
			}
			break;
		case "set":
			for (const value of setValues.call(src) as SetIterator<unknown>) {
				setAdd.call(out as Set<unknown>, isObject(value) ? yield value : value);
			}
			break;
		case "regexp": {
			const lastIndex: unknown = (src as RegExp).lastIndex;
			(out as RegExp).lastIndex = (
				isObject(lastIndex) ? yield lastIndex : lastIndex
			) as number;
			copies.set(src, out);
			break;
		}
	}

	const record = src as Record<PropertyKey, unknown>;
	if (mode !== "symbols") {
		for (const key of Object.keys(src)) {
			if (mode === "array" && isCanonicalArrayIndex(key)) continue;
			const value = record[key];
			defineValue(out, key, isObject(value) ? yield value : value);
		}
	}
	for (const sym of Object.getOwnPropertySymbols(src)) {
		if (!isEnumerable(src, sym)) continue;
		const value = record[sym];
		defineValue(out, sym, isObject(value) ? yield value : value);
	}
}

// Keep internal continuations private even if a getter patches the generator prototype.
const stepsPrototype = Object.getPrototypeOf(
	copyContents.prototype,
) as CloneSteps;
const advanceSteps: (
	steps: CloneSteps,
	value: unknown,
) => IteratorResult<object, void> = Function.prototype.call.bind(
	stepsPrototype.next,
);
const throwIntoSteps: (steps: CloneSteps, error: unknown) => unknown =
	Function.prototype.call.bind(stepsPrototype.throw);

function withPrototype<T extends object>(out: T, src: object): T {
	const proto = Object.getPrototypeOf(src) as object | null;
	if (Object.getPrototypeOf(out) !== proto) Object.setPrototypeOf(out, proto);
	return out;
}

function registerFrame(
	src: object,
	out: object,
	copies: Copies,
	parent: CloneFrame | undefined,
	mode: CopyMode = "all",
	resumeView?: () => CloneFrame,
): CloneFrame {
	copies.set(src, out);
	return {
		parent,
		out,
		steps: copyContents(src, out, copies, mode),
		resumeView,
	};
}

function completedFrame(
	out: object,
	parent: CloneFrame | undefined,
): CloneFrame {
	return { parent, out, steps: undefined, resumeView: undefined };
}

function copyBufferBytes(src: ArrayBufferLike): ArrayBufferLike {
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
	return withPrototype(out, src);
}

function openBuffer(
	src: ArrayBufferLike,
	copies: Copies,
	parent: CloneFrame | undefined,
	view?: PendingView,
): CloneFrame {
	const buffers = (copies.buffers ??= new Map());
	const known = buffers.get(src);
	if (known !== undefined) {
		return view === undefined
			? completedFrame(known, parent)
			: openView(view, known, copies, parent);
	}
	const out = copyBufferBytes(src);
	buffers.set(src, out);
	// An untagged buffer is a record when reached directly, so only a tagged one shares this copy.
	const tag = nativeTag(src);
	if (tag === "[object ArrayBuffer]" || tag === "[object SharedArrayBuffer]") {
		return registerFrame(
			src,
			out,
			copies,
			parent,
			"all",
			view === undefined
				? undefined
				: () => openView(view, out, copies, parent),
		);
	}
	return view === undefined
		? completedFrame(out, parent)
		: openView(view, out, copies, parent);
}

function openView(
	{ src, name }: PendingView,
	buffer: ArrayBufferLike,
	copies: Copies,
	parent: CloneFrame | undefined,
): CloneFrame {
	// The buffer's own keys can lead back to this view, in which case it has already been copied.
	const known = copies.get(src) as object | undefined;
	if (known !== undefined) return completedFrame(known, parent);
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
	return registerFrame(src, withPrototype(out, src), copies, parent, "symbols");
}

function openFrame(
	src: object,
	copies: Copies,
	parent?: CloneFrame,
): CloneFrame {
	enterDepth();
	try {
		switch (kindOf(src)) {
			case "plain":
				return registerFrame(
					src,
					Object.create(Object.getPrototypeOf(src) as object | null),
					copies,
					parent,
				);
			case "array":
				return registerFrame(
					src,
					withPrototype([], src),
					copies,
					parent,
					"array",
				);
			case "map":
				return registerFrame(
					src,
					withPrototype(new Map(), src),
					copies,
					parent,
					"map",
				);
			case "set":
				return registerFrame(
					src,
					withPrototype(new Set(), src),
					copies,
					parent,
					"set",
				);
			case "date":
				return registerFrame(
					src,
					withPrototype(new Date(dateTime.call(src)), src),
					copies,
					parent,
				);
			case "regexp": {
				const re = src as RegExp;
				const out = withPrototype(
					new RegExp(regexpSource(re), regexpFlags(re)),
					src,
				);
				return registerFrame(src, out, copies, parent, "regexp");
			}
			case "buffer":
				return openBuffer(src as ArrayBufferLike, copies, parent);
			case "view": {
				const view = src as ArrayBufferView;
				const name = typedArrayName(view);
				return openBuffer(viewBuffer(view), copies, parent, {
					src: view,
					name,
				});
			}
			case "boxed": {
				const primitive = unbox(src);
				const out = withPrototype(Object(primitive) as object, src);
				// A String wrapper lists one index key per character; only its symbol keys are copied.
				return registerFrame(
					src,
					out,
					copies,
					parent,
					typeof primitive === "string" ? "symbols" : "all",
				);
			}
			default:
				return completedFrame(src, parent);
		}
	} catch (error) {
		exitDepth();
		throw error;
	}
}

function cloneValue(value: unknown, copies: Copies): unknown {
	if (!isObject(value)) return value;
	const known = copies.get(value);
	if (known !== undefined) return known;
	let frame = openFrame(value, copies);
	let result: unknown;
	try {
		for (;;) {
			const step =
				frame.steps === undefined
					? undefined
					: advanceSteps(frame.steps, result);
			if (step !== undefined && !step.done) {
				result = copies.get(step.value);
				if (result === undefined) frame = openFrame(step.value, copies, frame);
				continue;
			}
			if (frame.resumeView !== undefined) {
				// Backing metadata runs at the view's depth, then view creation resumes.
				frame = frame.resumeView();
				continue;
			}
			result = frame.out;
			exitDepth();
			if (frame.parent === undefined) return result;
			frame = frame.parent;
		}
	} catch (error) {
		for (
			let pending: CloneFrame | undefined = frame;
			pending !== undefined;
			pending = pending.parent
		) {
			if (pending.steps !== undefined) {
				try {
					throwIntoSteps(pending.steps, error);
				} catch {
					// An abrupt child copy closes any enclosing iterator with the original error.
				}
			}
			exitDepth();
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
	return guardDepth(() => cloneValue(value, new Map())) as T;
}
