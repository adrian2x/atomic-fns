import {
	dateTime,
	mapEntries,
	mapSize,
	nativeTag,
	readWrapper,
	regexpFlags,
	regexpSource,
	setSize,
	setValues,
	typedArrayElementCount,
	typedArrayName,
} from "../internal/intrinsics.ts";
import { enumerableKeys, ERROR_LOCATION_KEYS } from "../internal/keys.ts";
import {
	bytesOf,
	type ContentKind,
	contentKindOf,
	isFloatView,
} from "../internal/kind.ts";
import { hasArrayIndex, walkArrayIndices } from "../internal/sparse.ts";
import { hashString } from "./hashString.ts";

/** Number of levels below the root that a hash reads; deeper structure counts only by its kind. */
const UNFOLD_DEPTH = 8;

/** Maximum number of distinct children to cache, one row per object. */
const MAX_MEMO_ENTRIES = 2 ** 24;

/** Seeds that separate hashes of one kind from those of another. */
const Tag = {
	Undefined: 4097,
	Null: 4098,
	True: 4099,
	False: 4100,
	NaN: 4101,
	Number: 4102,
	BigInt: 4103,
	String: 4104,
	Symbol: 4105,
	Plain: 4106,
	Array: 4107,
	Map: 4108,
	Set: 4109,
	Date: 4110,
	RegExp: 4111,
	Buffer: 4112,
	View: 4113,
	Boxed: 4114,
	Error: 4115,
	Arguments: 4116,
	NoCause: 4117,
	Other: 4118,
	Function: 4119,
} as const;

function mix(state: number, value: number): number {
	const h = Math.imul(state ^ value, 0x5bd1e995);
	return h ^ (h >>> 15);
}

function finish(state: number): number {
	let h = state ^ (state >>> 16);
	h = Math.imul(h, 0x85ebca6b);
	h ^= h >>> 13;
	h = Math.imul(h, 0xc2b2ae35);
	return (h ^ (h >>> 16)) >>> 0;
}

function addUnordered(sum: number, hash: number): number {
	return (sum + hash) | 0;
}

const ids = new WeakMap<WeakKey, number>();
let nextId = 1;

function identityOf(value: WeakKey): number {
	let id = ids.get(value);
	if (id === undefined) ids.set(value, (id = nextId++));
	return id;
}

/**
 * A registered symbol by its key; any other symbol by weak identity.
 */
function symbolHash(value: symbol): number {
	const key = Symbol.keyFor(value);
	if (key !== undefined) return mix(Tag.Symbol, hashString(key));
	return mix(Tag.Symbol, identityOf(value));
}

/** By SameValueZero: `0` and `-0` share a hash, as do all NaNs. */
function numberHash(value: number): number {
	if (value !== value) return Tag.NaN;
	return mix(Tag.Number, hashString(String(value)));
}

/** Hash of a value compared by SameValueZero: a primitive by value, an object by identity. */
function memberHash(value: unknown): number {
	switch (typeof value) {
		case "undefined":
			return Tag.Undefined;
		case "boolean":
			return value ? Tag.True : Tag.False;
		case "number":
			return numberHash(value);
		case "bigint":
			return mix(Tag.BigInt, hashString(value.toString(16)));
		case "string":
			return mix(Tag.String, hashString(value));
		case "symbol":
			return symbolHash(value);
		default:
			return value === null ? Tag.Null : identityOf(value as object);
	}
}

function bytesHash(bytes: Uint8Array): number {
	let state = bytes.length;
	for (const byte of bytes) state = mix(state, byte);
	return state;
}

/** What an object hashes to once a hash runs out of levels to read. */
const CONTENT_TAGS: Record<ContentKind, number> = {
	arguments: Tag.Arguments,
	array: Tag.Array,
	boxed: Tag.Boxed,
	buffer: Tag.Buffer,
	date: Tag.Date,
	error: Tag.Error,
	map: Tag.Map,
	other: Tag.Other,
	plain: Tag.Plain,
	regexp: Tag.RegExp,
	set: Tag.Set,
	view: Tag.View,
};

/** For a single `hash` call: hashes of shared objects, by how many levels were left below them. */
class Unfolding {
	readonly #memo = new Map<object, (number | undefined)[]>();

	#child(value: unknown, levels: number): number {
		if (levels === 0 && typeof value === "function") return Tag.Function;
		if (typeof value !== "object" || value === null) return memberHash(value);
		let byLevel = this.#memo.get(value);
		const known = byLevel?.[levels];
		if (known !== undefined) return known;
		const hashed = this.object(value, levels);
		if (byLevel === undefined && this.#memo.size < MAX_MEMO_ENTRIES) {
			this.#memo.set(value, (byLevel = []));
		}
		if (byLevel !== undefined) byLevel[levels] = hashed;
		return hashed;
	}

	object(value: object, levels: number): number {
		const tag = nativeTag(value);
		const kind = contentKindOf(value, tag);
		if (levels === 0) return CONTENT_TAGS[kind];
		const below = levels - 1;
		switch (kind) {
			case "other":
				return identityOf(value);
			case "set": {
				let sum = 0;
				for (const v of setValues.call(value))
					sum = addUnordered(sum, finish(memberHash(v)));
				return mix(mix(Tag.Set, setSize(value)), sum);
			}
			case "date":
				return mix(Tag.Date, numberHash(dateTime(value)));
			case "regexp":
				return mix(
					mix(Tag.RegExp, hashString(regexpSource(value))),
					hashString(regexpFlags(value as RegExp)),
				);
			case "buffer":
				return mix(Tag.Buffer, bytesHash(bytesOf(value as ArrayBuffer)));
			case "view":
				return this.#view(value as ArrayBufferView);
			case "boxed":
				return mix(Tag.Boxed, memberHash(readWrapper(value, tag)));
			case "plain":
				return this.#record(value, below);
			case "array":
				return this.#array(value as unknown[], below, Tag.Array);
			case "arguments":
				return this.#array(value as unknown as unknown[], below, Tag.Arguments);
			case "map": {
				let sum = 0;
				for (const [k, v] of mapEntries.call(value)) {
					sum = addUnordered(
						sum,
						finish(mix(memberHash(k), this.#child(v, below))),
					);
				}
				return mix(mix(Tag.Map, mapSize(value)), sum);
			}
			case "error":
				return this.#error(value as Error, below);
		}
	}

	/**
	 * Name, message, an own `cause` and own enumerable properties, matching how `isEqual` compares
	 * errors.
	 */
	#error(value: Error, below: number): number {
		const cause = Object.hasOwn(value, "cause")
			? this.#child(value.cause, below)
			: Tag.NoCause;
		let state = mix(Tag.Error, this.#child(value.name, below));
		state = mix(mix(state, this.#child(value.message, below)), cause);
		return mix(state, this.#record(value, below, ERROR_LOCATION_KEYS));
	}

	#record(
		value: object,
		below: number,
		ignored?: ReadonlySet<PropertyKey>,
	): number {
		const record = value as Record<PropertyKey, unknown>;
		let sum = 0;
		let count = 0;
		for (const key of enumerableKeys(value)) {
			if (ignored?.has(key)) continue;
			sum = addUnordered(
				sum,
				finish(mix(memberHash(key), this.#child(record[key], below))),
			);
			count++;
		}
		return mix(mix(Tag.Plain, count), sum);
	}

	/** `undefined` and holes add nothing, since `isEqual` treats a hole as equal to `undefined`. */
	#array(value: unknown[], below: number, tag: number): number {
		let sum = 0;
		// An arguments object has a writable length, which `isEqual` compares with `===`.
		const length: unknown = value.length;
		walkArrayIndices(
			value,
			(ev) => {
				if (ev.kind !== "index") return;
				const item = value[ev.index];
				if (item !== undefined)
					sum = addUnordered(
						sum,
						finish(mix(ev.index, this.#child(item, below))),
					);
			},
			hasArrayIndex,
		);
		const lengthHash = typeof length === "number" ? length : memberHash(length);
		return mix(mix(tag, lengthHash), sum);
	}

	#view(value: ArrayBufferView): number {
		const tag = mix(Tag.View, hashString(typedArrayName(value) ?? "DataView"));
		if (!isFloatView(value)) return mix(tag, bytesHash(bytesOf(value)));
		const length = typedArrayElementCount(value);
		let state = mix(tag, length);
		for (let i = 0; i < length; i++) state = mix(state, numberHash(value[i]));
		return state;
	}
}

/**
 * Structural hash, consistent with `isEqual`: whenever `isEqual(a, b)` is true, `hash(a)` equals
 * `hash(b)`, so values can be bucketed before they are compared. It reads the kinds `isEqual`
 * compares by content (plain objects, arrays, `Map`, `Set`, Dates, RegExps, buffers, typed arrays,
 * boxed primitives, errors and `arguments`), ignoring key order. Each array counts inherited and
 * non-enumerable indices until its walk switches to own enumerable keys to skip long gaps.
 * Holes hash like `undefined`. Class instances, functions,
 * unregistered symbols and `Map` keys or `Set` members that are objects hash by identity, which
 * holds only for the life of the process. Not cryptographic, and not resistant to keys crafted to
 * collide.
 *
 * It reads at most 8 levels below the root; deeper structure counts only by its kind. As a result,
 * cyclic values that `isEqual` considers equal produce the same hash, and unlike the other deep
 * walks, `hash` never throws on deep input.
 * @param value Any value.
 * @returns An unsigned 32-bit integer.
 * @example
 * ```ts
 * hash({ a: [1, 2], b: "x" }) === hash({ b: "x", a: [1, 2] }); // true
 * hash(new Map([[1, NaN]])) === hash(new Map([[1, NaN]])); // true
 * hash(0) === hash(-0); // true
 * ```
 */
export function hash(value: unknown): number {
	if (typeof value !== "object" || value === null)
		return finish(memberHash(value));
	return finish(new Unfolding().object(value, UNFOLD_DEPTH));
}
