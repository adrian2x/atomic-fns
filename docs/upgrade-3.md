# Upgrade from atomic-fns 2.x to 3.0

## Runtimes and imports

Use Node 26.15.0+, Deno 2.9.9+ or Bun 1.4.5+. Move Node 24 and earlier Node 26 deployments to the new floor. Upgrade TypeScript 6 consumers to TypeScript 7 and use current library declarations, such as `ESNext` if you set `lib` explicitly. Browser pages and dedicated workers target December 2026 Baseline Newly Available features, including `Float16Array` and native Uint8Array byte codecs. Keep 2.x on older targets. Transpiling the ES2024 output does not provide missing runtime APIs.

| In 2.x | Write in 3.0 |
| --- | --- |
| `fromHex(hex)` | `Uint8Array.fromHex(hex)` |
| `fromBase64(text, options)` | `Uint8Array.fromBase64(text, { alphabet: options?.alphabet ?? "base64" })` |
| `import type { FromBase64Options } from "atomic-fns/encoding"` | Let the native call infer the options or use `type DecodeOptions = Parameters<typeof Uint8Array.fromBase64>[1]` |
| `isNil(value)` | `value === null \|\| value === undefined` |

Remove these imports from the root and area subpaths. For string input, the old decoder read only `alphabet`. If you accept unknown input, check that it is a string before reading the options. Passing an entire options object to the native decoder can also enable `lastChunkHandling`, which changes which inputs it accepts. For a plain Base64 string, use `Uint8Array.fromBase64(text)`.

Evaluate the argument to `isNil` once. Use `value == null` if you also want the old behavior for `document.all`.

Keep `toHex`, `toBase64` and `ToBase64Options` for encoding strings, buffers and views. The encoders and byte encoding in UUID and digest now use native codecs.

## Sparse arrays and deep walks

- **Indexed presence.** Hidden or inherited indices could affect equality, hashing and `FrozenSet` in 2.x. Define intended elements as own enumerable indices before calling these APIs. This applies to arrays and, for equality and hash, `arguments`. Recompute affected stored hashes. A hole still equals `undefined` at the same index, and `FrozenSet` still contributes one `undefined` from holes. Built-in array iterators from other realms now get the same initial-length traversal as local ones. For ordinary iterator reads, including inherited indices, pass `Array.from(input)` or supply a custom iterator to `FrozenSet`. Structural walks can snapshot remaining own enumerable keys after gaps, then recheck presence and read live values. Keep inputs stable when comparing or hashing. Ordinary iteration and JSON keep their usual indexed reads.
- **Depth and errors.** Remove workarounds for premature native stack exhaustion in deep clone, merge, defaulting, match, equality, omission and JSON serialization. The library still enforces a shared limit of 1,000 levels, including reentrant walks from getters and callbacks. If you matched a stack overflow message to detect the limit, handle depth separately from caller errors and bound or flatten the data before walking it. Exceptions from your code propagate unchanged even when their message resembles a stack overflow. `hash` still stops expanding after eight levels. `flattenObject` and `stableStringify` still reject active cycles.
- **Storage.** If you used to clone or compare a transferred buffer or a `DataView` past its bounds as empty data, move the operation before transferring or shrinking the buffer. A required read of inaccessible storage throws `TypeError`. Attached empty storage is valid, including an attached typed array reporting zero-length geometry after a shrink. Identity equality and a customizer's explicit decision still short-circuit. Hashing stays tolerant. Cloned views retain readable geometry as fixed-length snapshots within the copied storage. Bounds are captured before backing-buffer metadata is visited.
- **Equality customizers.** Replace reads of callback `this` with a closure or bind your method before passing it. `isEqualWith` calls the original function with three arguments and no receiver. Typed-array element comparisons now call it with numeric indices. Handle those keys or return `undefined` to defer to the default comparison. Raw buffers and `DataView` bytes remain opaque to element customization. When a callback shrinks a typed array past an element still needed, comparison returns false. Detaching it before a required read throws.
- **Foreign prototypes.** Keep native instances' prototype chains intact or restore the native representation before passing them to a helper. An otherwise unrecognized tagged value whose direct prototype has no parent can follow the record path. In 2.x, fallback slot probes could recognize a foreign Map stripped to that shape despite a misleading tag. Recover its entries with `new Map(Map.prototype.entries.call(value))` if you know it still has real Map slots. Ordinary foreign records and native subclasses with recognizable chains still work.

## Defaults, keys and omission

- **Default slots.** Replace configurable-but-read-only default slots with writable properties. `defaults` and `defaultsDeep` throw when a fill would assign to a non-writable own data property. An own symbol setter can now run in `merge`, `defaults` and `defaultsDeep`. Define an own data property up front if you relied on the helper replacing that setter. A missing symbol becomes an own data property without invoking an inherited setter. Getter-only targets can be skipped without reading the getter. Evaluate the getter explicitly if you need its side effect. Deep defaults still visit a readable getter-backed child when the source can be traversed. Special path names keep the own-data policy.
- **Cycles and missing values.** With a cyclic source, leave a target child absent if you want it to link to the current outer target. A defined, mergeable child is filled in place and missing back edges point to the nearest corresponding destination. A source key explicitly set to `undefined` now creates an own slot when a destination slot is missing. Remove that source key if you need `Object.hasOwn(target, key)` to remain false.
- **Key snapshots.** Define enumerable source keys before the call. Merge and defaults snapshot source keys before reading their values. Clone snapshots property keys after copying array indices or native Map and Set entries. Each property snapshot takes strings and symbols from one enumeration, with strings first. A string getter that adds a symbol after the snapshot can no longer add it to the copy. Values are read when visited. Clone rechecks extra-key membership and skips entries deleted or made non-enumerable before their turn. `DataView` now copies its own enumerable metadata, including string keys. Make metadata non-enumerable to leave it out. Typed arrays and boxed strings retain their exclusion of string extras. For merge and deep defaults, array proxies must report a valid array length. The captured length is used for both sparse validation and growth. A fresh nested target avoids growing an existing array by assigning its `length` first. The sparse size guard applies even to a fresh target. Split oversized sparse inputs or represent their entries as records.
- **Omission and deletion.** In 2.x, `omit` kept enumerable symbols on arrays but dropped named string properties. Include those names or their paths in the omission list to keep excluding them. Use `omit(rows, [["a.b"]])` for a literal name containing a dot. Enumerable metadata is copied as own data properties. Array length and existing holes remain, and omitted indices leave holes. `unset(obj, "text[0]")` and `unset(obj, "text.length")` now return false when `text` is a string. Check the boolean and replace the whole string with an edited copy if you need to change it. Deleting a missing property still succeeds.

```ts
import { defaultsDeep, omit } from "atomic-fns/object";

const source: { child?: object } = {};
source.child = source;
const target = { child: {} };
defaultsDeep(target, source); // child is filled in place and links to itself

const label = Symbol("label");
const rows = Object.assign(["first", "second"], { title: "Draft", [label]: 1 });
omit(rows, [0, "title", label]); // keeps length 2, with a hole at 0
```

## Paths and input validation

- Replace a one-segment path such as `get(data, [id])` with `get(data, id)` when `id` is a number or symbol. All six helpers (`get`, `has`, `set`, `unset`, `pick`, `omit`) accept those literal keys. Numbers use `String`, including `-0` as `"0"` and `NaN` as `"NaN"`. String path syntax is unchanged. For `pick` and `omit`, write `[["a", id]]` for one path with multiple segments, since the outer array is a list of paths.
- If a path or path list supplies a custom iterator, materialize it first with `Array.from(path)`. For a list with custom inner iterators, materialize both levels. The helpers take each array's initial length once, read by index, and validate paths before accessing or mutating the target. An array proxy's length must be a number and an integer from 0 to 4,294,967,295. Wrong types throw `TypeError`. Invalid numbers throw `RangeError`. Merge and deep defaults use the same length validation.
- If you supplied `"3"` to `chunk` or to `truncate`'s `length`, validate and convert it at your input boundary. A nonnumber chunk size, including null or undefined, throws `TypeError`. A numeric size outside the allowed range throws `RangeError`. `truncate` rejects a non-nullish, nonnumeric length with `TypeError`. Omit the length or use undefined for the default. A null length still uses the default at runtime. Pass an options object because primitive bags are treated as omitted.
- With `flattenObject`, replace own enumerable `__proto__`, `constructor` or `prototype` accessors with own data properties before flattening, even when you use a custom delimiter. Read an accessor explicitly into a safe record only if you intend to run it.

```ts
import { get, pick } from "atomic-fns/object";

const id = Symbol("id");
const data = { [id]: 42, nested: { [id]: 23 } };
get(data, id); // 42
pick(data, [["nested", id]]); // { nested: { [id]: 23 } }
```

## TypeScript results and callbacks

- **Object projections.** Replace required `Pick` or `Omit` annotations on `pick` and `omit` results with inferred types, checks or explicit defaults. Even a declared property can be inherited or absent. Simple known keys stay narrow, but result entries are optional. An omitted flat key is excluded from the type only when all possible path tuples select it. For unresolved paths, check nested properties too. Picking within a string can produce an object projection of its indexed characters. With mutable tuples, an element can shift to a different index before the call, so handle the possible element union instead of assuming the declared slot type.
- **Object transforms.** Check for missing entries in `mapKeys`, `mapValues`, `invert`, `pickBy`, `omitBy` and any value typed as `PickedBy<T>`. These helpers read own enumerable string keys, so a hidden or inherited input field contributes no result. Output keys from `mapKeys` or `invert` can still be symbols. Type the callbacks of `mapKeys`, `mapValues`, `pickBy` and `omitBy` for stringified numeric keys such as `"0"`, plus any declared enumerable array labels. Array transform results are objects with index keys and any copied labels. For plain-object results, test `Object.hasOwn(result, key)` before indexing, even for a literal inherited name such as `"toString"`. Checking only for undefined can miss an inherited value.
- **Collection shapes.** `CollectionKey`, `CollectionValue` and `CollectionCallback` include both native and iterable paths for structural maps and sets. The unions also apply to native `Map` and `Set` arguments. A real Map still supplies its keys and values. A structural Map that falls back to iteration can supply numeric positions and entry tuples. A structural Set can supply numeric positions as well as native member keys. Narrow the unions in callbacks or pass the concrete iterator you want. `values(map)` follows the same shape dispatch and can still type as values or tuples. Use `Array.from(map.values())` or pass `map.values()` to a collection helper for values alone, or `map.entries()` for entries at numeric positions. If you widened a native Map to `Iterable`, pass its actual iterator to align the type with runtime dispatch.
- **Curry.** Replace `curry(add)(1)(2)` with `curry(add, 2)(1)(2)` for typed stages. Supply a literal arity from 0 to 32 that matches how many arguments the curried function should wait for. If `add` needs two arguments, `curry(add, 1)(1)` already invokes it and now has type `unknown`. Use `curry(add, 2)(1)(2)` for two stages or `curry(add, 1)(1, 2)` for one call. The default still uses `fn.length`, which stops at the first default and excludes rest parameters. Implicit, dynamic and out-of-range literal arities give `unknown` after a call. Narrow the result before using it or use an explicit wrapper. Declare any extra arguments instead of relying on unchecked surplus arguments. Bind a required receiver before currying, or supply it on the terminal call.

```ts
import { curry, map, mapValues, pick } from "atomic-fns";

const count = pick({ pending: 3 }, "pending").pending ?? 0;
const sizes = mapValues({ 0: "paid" }, (value, key) => key.length + value.length);
const counts = map(new Map([["pending", 3]]).values(), (value) => value * 2);
const add = (a: number, b: number) => a + b;
const total = curry(add, 2)(count)(4);
```

## Retry and timers

- Move synchronous setup catches for `retry` to `await retry(...)` inside `try` or attach `.catch(handler)`. Invalid options reject and throwing option getters preserve the original error. Valid work still starts immediately. A synchronous work failure reaches the retry decision on the next microtask, so a synchronous abort can win. Put dependent work after awaiting the result or inside `shouldRetry`.
- Omit numeric settings to use defaults. `retry(work, null)` uses defaults, but explicit null numeric fields are invalid. Pass a nonnegative safe integer or Infinity for `retries`, a finite `factor` of at least 1, and delays from 0 through 2,147,483,647 ms with `maxDelay >= minDelay`. Replace negative delays with zero if you previously relied on clamping. Wrong numeric types reject with `TypeError`, and invalid numeric values reject with `RangeError`. Cancellation still waits for in-flight work or a decision to settle.
- To disable a debounced or throttled function permanently, pass a native `AbortSignal` in its options instead of wiring abort to `cancel()`. Abort drops pending work and keeps the last completed result. Create a new wrapper to resume. Keep using `cancel()` if you want a reusable wrapper. Use ordinary native signals with their original prototypes.
- A trailing-only debounce with normalized `wait` and `maxWait` both zero keeps its first timer. Repeated calls update the pending arguments without postponing delivery past intervening timers. For ordering that depended on rescheduling in 2.x, put dependent work in the delivered callback. Leading calls and positive waits keep their timing.

```ts
import { retry } from "atomic-fns/async";
import { debounce } from "atomic-fns/function";

const controller = new AbortController();
const save = debounce((draft: string) => draft.trim(), 100, {
	signal: controller.signal,
});
save(" draft ");
controller.abort();
save.pending(); // false

await retry(() => "ready", { retries: 0 }).catch((error: unknown) => {
	console.error(error);
});
```

## Ordered collections and cache

- **Signed zero and receivers.** `SortedMap`, `SortedSet` and `SplayTree` compare and store either numeric zero as positive zero. To distinguish the signs, use distinct string labels or wrapper keys with a custom comparator that explicitly orders the two zeros. The policy for equivalent nonzero representatives stays the same. `SortedMap` replaces its representative, and `SortedSet` and `SplayTree` keep theirs. Bind comparators or close over state if they used a receiver. The structures and `Heap` now call them as plain functions.
- **Heap.** A custom numeric `NaN` comparator result is a tie. Return a definite sign to order those elements. The default comparator still rejects a NaN key.
- **Range deletion.** Override `SortedMap.removeRange` directly if you used overridden `delete` or `updateRange` to intercept it. Range removal finds both boundaries before editing the tree and drops entire subtrees where possible. If a comparator mutates the map during a comparison and returns, removal throws `TypeError` without applying its deletion. The live comparator writes remain. A comparator exception propagates, with no deletion applied. Keep comparators pure. For live callback-driven work, use `updateRange(from, to, () => ({ remove: true }))` or return an appropriate per-entry action. `updateRange` still visits live entries and rolls back transactional writes when its callback or a comparison in the transaction throws. The default range is half-open, `inclusiveEnd` includes the upper endpoint, and an extra `limit` is still ignored by the mutation methods.
- **Cache.** If a subclass used `entries()` to direct `LRUCache.forEach`, explicitly loop over `cache.entries()` instead. `forEach` captures the internal pairs before the first callback. Callback writes can affect the cache but do not change the captured pairs. Its `thisArg` still works and `peek` still reads without refreshing recency.

## Sampling, IDs and XOR

- **Rejection sampling.** Replace degenerate RNG test doubles that relied on getting the upper endpoint after repeated rejections. An integer or index draw throws `RangeError` after 64 consecutive rejected candidates. Candidate 64 can still succeed, and a candidate can take multiple source calls. For deterministic fixtures, supply accepted draws. For uniform results, supply independent uniform draws in `[0, 1)` with at least 32 bits of precision.
- **Arrays and typed arrays.** Partial `sampleSize` draws positions before reading their values. If an index is missing during selection or before its value is read, it collects present values and draws again if needed. This can reread earlier getters and consume more draws. Full samples still collect first and a zero request reads no values. Pass `values(input)` first if you need the collection helper's own-enumerable snapshot before the first draw.
- **Finite streams.** In 2.x, strings and generic iterables were collected before drawing. `sample` now retains one value and makes an index draw for each value after the first. For positive `n`, `sampleSize(input, n)` retains up to `n` values, draws an index for each value after the first `n` before advancing the iterator, then shuffles the retained values with one index draw per position except the last. This uses less retained memory for small samples at the cost of more draws on long streams. Keep the stream stable during RNG calls and update seeded expectations, or use `sampleSize(Array.from(input), n, options)` to collect first and use indexed sampling. Records and recognized native maps and sets still collect values before drawing, and `shuffle` still materializes its input.
- **Nano ID.** Update mocked byte streams and exact ID fixtures. Power-of-two alphabet sizes use one byte per character and mask it to the alphabet. Other sizes reject bytes at or above the largest multiple of the alphabet size at most 256, then take the remainder. For `nanoid(8, "abc")`, byte 255 is rejected and byte 254 selects `"c"`. The default 21-character ID requests 21 bytes. Size and alphabet validation are unchanged.
- **XOR.** Replace `xor(arrayLike, other)` or `xorBy(arrayLike, other, keyOf)` with the corresponding call using `Array.from(arrayLike)` for noniterable array-like inputs. Each iterable is consumed once per argument position. A value still appears only if it occurs in exactly one input, with repeats within that input counted once. First representatives and order are preserved. Recreate one-shot iterators if you intend to pass the same sequence in multiple input positions.

## Decimal, text and JSON

- **Decimal settings.** Replace null `precision` and `roundingMode` fields with omission where you relied on defaults in `divide` or `sqrt`. Use an object for these options. Pass numeric precision or digits and a supported mode string. Wrong types throw `TypeError`. Invalid numbers or an unknown mode string throw `RangeError`. Precision is read and validated before the mode getter. Decimal `round` and `toFixed` validate digits before mode too. Currency uses the corresponding Decimal validation on division and resolves default minor-unit digits before validating the rounding mode.
- **Decimal results.** Replace operand identity tests with `.equals()` and copy any annotations explicitly. Arithmetic and rounding paths that previously reused a Decimal or Currency operand now return independent results. `new Decimal("-0.004").toFixed(2)` now returns `"-0.00"`. For an unsigned display, round first with `.round(2, "halfExpand").toFixed(2)` or pass your chosen rounding mode to `round`. Exact and arithmetic zero stay canonical.
- **Words and case.** Update token tests and regenerate stored keys that use word-based case converters if your data includes isolated emoji skin-tone modifiers. For instance, `words("a🏽🏾b")` keeps the modifier run between `"a"` and `"b"`. Complete modified emoji keep their modifiers.
- **Stable JSON.** If you used `stableStringify` to expand a heavily shared graph into a tree, encode shared nodes once and reference them by ID. The per-call repeated expansion budget is 250,000 units. Each repeat costs one per started group of 16 keys or array slots, at least one, and going over the budget throws `RangeError`. An array proxy length is converted once per visit using JSON's length conversion rules. Return a stable numeric length instead of relying on repeated coercions. Sorted keys, `toJSON` hooks, raw JSON and JSON's usual array reads and omission rules still apply.
