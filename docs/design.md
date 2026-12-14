# atomic-fns design

atomic-fns is a single package that fills the gaps left by the platform, so apps can drop lodash and similar grab-bags. It has no runtime dependencies and is published as `atomic-fns` on npm and `@atomic-stack/atomic-fns` on JSR.

Every export is available from both the root (`import { Decimal, keys, Heap } from 'atomic-fns'`) and its area subpath, with tree-shaking preserving the per-function cost.

| Subpath | What it includes |
|---|---|
| `atomic-fns/collections` | iteration over every collection shape, sorted maps and sets, trees, heap, deque, LRU cache, trie, frozen set and bisect |
| `atomic-fns/decimal` | exact decimal arithmetic modeled on the TC39 Decimal draft, plus `Currency` |
| `atomic-fns/object`, `atomic-fns/array`, `atomic-fns/function`, `atomic-fns/async`, `atomic-fns/string`, `atomic-fns/number`, `atomic-fns/random`, `atomic-fns/id`, `atomic-fns/hash`, `atomic-fns/is` | object paths, deep equality and cloning, array set operations, function wrappers, async helpers, string case conversion, number helpers, IDs, hashing and type checks |

Supported runtimes are Node 26.15.0 or later, Deno 2.9.9 or later, Bun 1.4.5 or later, and browser pages and workers with December 2026 Baseline Newly Available features. Published types require TypeScript 7 or later.

## Rules

1. **The platform first.** An equivalent API on any supported target can replace a wrapper. Availability can vary by runtime, version or browser context, so migration guidance identifies where an API is available and gives portable alternatives where deployment differs. Package code uses portable primitives and avoids runtime-specific imports.
2. **Lodash names and intent, platform semantics.** A helper that replaces a lodash function keeps its name and purpose. Its parameters and edge cases follow the platform and the objects it operates on, rather than lodash's quirks: callbacks receive `(value, key, collection)` as in `Map.prototype.forEach`, equality uses SameValueZero as in `Map`, `Set` and `includes`, ordering follows `toSorted`, and errors are native. 100% lodash compatibility is not a goal. Lodash's iteratee shorthands (`'name'`, `{ active: true }`, `['a', 1]`) are not supported; every callback is a function.
3. **No protocol.** There are no symbols, no `Comparable`, `Equatable` or `Rank` interfaces, no operator functions (`compare`, `eq`, `add`, ...), and no duck-typed method dispatch. Code never calls a method it did not define on a value it receives. Two helpers call methods by contract because that is what the caller asks for: `stableStringify` calls a value's own or inherited `toJSON` with its key, as `JSON.stringify` does, and `memoize` calls its `resolver` and the `has`, `get` and `set` methods of its replaceable `cache`.
4. **Ordering is a parameter.** Sorted structures and `bisect` take a comparator `(a, b) => number`, and key helpers (`sortBy`, `orderBy`, `minBy`, `maxBy`) take key functions. The default comparator orders primitives only: numbers (NaN throws), bigints (compared exactly with numbers) and strings (by UTF-16 code units, as `<` does). In key helpers, `null` and `undefined` keys sort last. Anything else throws a `TypeError` asking for a comparator. Sorted structures treat `compare(a, b) === 0` as the same key.
5. **Equality.** Membership checks, `uniq*`, `difference*` and the collections use SameValueZero. `isEqual` from `atomic-fns/object` compares structure, while `isEqualWith` and `uniqWith` take an equality function.
6. **Value types are modeled on Temporal.** `Decimal` and `Currency` have `static compare(a, b)` for use with sorts and collections, along with the instance methods `compare`, `equals`, `lessThan`, `lessThanOrEqual`, `greaterThan`, `greaterThanOrEqual`, `toString`, `toJSON` and `toLocaleString`. Their `valueOf` throws `TypeError` so `<` and `+` cannot silently coerce them. They have no `clone`, `hash` or `Symbol.toPrimitive`.
7. **Native errors.** `TypeError` is thrown for a value of the wrong type, and `RangeError` for a value out of range or in conflict (a bad index, a currency mismatch, division by zero, a depth limit). There are no custom error classes.
8. **Hostile input.** Path reads treat `__proto__`, `constructor` and `prototype` segments as missing unless they are own data properties of a non-function object. `set` and `unset` refuse these segments unless they are own data properties of a plain object or array, and also refuse inherited intermediate steps. `set` writes a terminal `constructor` or `prototype` as an own data property, refusing existing own accessors and non-writable properties. `merge` defines these keys as own data properties and refuses to replace an own `constructor` function with an object. `defaultsDeep` fills `constructor` and `prototype` as own data properties, skips `__proto__` unless the target has a null prototype, and never descends into inherited values. Deep walks (`isEqual`, `isMatch`, `matches`, `cloneDeep`, `merge`, `defaultsDeep`, `omit`, `flattenObject`, `stableStringify`) handle cycles and throw a `RangeError` past 1000 levels of nesting instead of overflowing the stack; `flattenObject` and `stableStringify` throw `TypeError` on a cycle, as `JSON.stringify` does. `hash` reads at most 8 levels below the root and counts deeper structure only by its kind, so it never throws on deep input. Nothing allocates from an attacker-chosen length.
9. **Small public surface.** Export what users call. Internals stay in `src/internal/` and are not exported. Every public export has JSDoc with an example. `npm run docs:lint` checks rendered example coverage for each entry point.

## Helpers

### `atomic-fns/collections` - iteration over every shape

These helpers work on plain objects, arrays, strings, `Map`, `Set`, any other iterable, and `null`/`undefined` (treated as empty). Results are arrays unless noted otherwise. Each shape follows one rule:

| Shape | Key | Value | Order |
|---|---|---|---|
| plain object or other non-iterable object | own enumerable string key | its value | `Object.keys` order |
| array or typed array | index (number) | element | index order, skipping holes |
| string | code point index (number) | code point (string) | code point order |
| `Map` | map key | map value | insertion order |
| `Set` | the value (as in `Set.prototype.keys`) | the value | insertion order |
| other iterable | position (number) | element | iteration order |

Callbacks receive `(value, key, collection)`.

- `keys`, `values`, `entries`, `size`, `isEmpty` and `includes(collection, value)` (uses SameValueZero against values; for strings, checks substrings as `String.prototype.includes` does).
- `forEach`, `forEachRight`, `map`, `flatMap`, `filter`, `reject`, `find`, `findLast`, `some`, `every`, `reduce`, `reduceRight`.
- `groupBy`, `countBy`, `keyBy`, `partition` (`[pass, fail]`), `sortBy`, `orderBy` (`'asc' | 'desc'` per key), `minBy`, `maxBy`, `sumBy`, `meanBy`.
- `sample`, `sampleSize` and `shuffle` (live in `atomic-fns/random` and accept any shape the same way).
- `forEach` and `forEachRight` visit every entry, as native `forEach` does; use `some`, `every` or `for...of` to stop early.

### `atomic-fns/object`

- `get(obj, path, defaultValue?)`, `set(obj, path, value)`, `has(obj, path)` and `unset(obj, path)` use lodash argument order. A path is a dotted string with `[0]` and `['key']` segments, or an array of keys. `set` creates plain objects, or arrays for integer segments.
- `pick(obj, paths)`, `omit(obj, paths)`, `pickBy(obj, predicate)`, `omitBy(obj, predicate)`.
- `merge(target, ...sources)` (deep merge that mutates and returns `target`; plain objects and arrays merge, while other values replace), `defaults(obj, ...sources)` (fills keys that are `undefined`) and `defaultsDeep`.
- `cloneDeep(value)`: copies plain objects, arrays, `Map`, `Set`, `Date`, `RegExp`, typed arrays, buffers, `DataView` and boxed primitives, preserving their prototypes, own enumerable symbol keys and Map key identity. Typed arrays and `DataView` instances are fixed-length snapshots, including over resizable or growable buffers. It preserves the view's offset and length when readable and within the copied buffer's bounds. Other class instances, functions and errors are kept by reference. `structuredClone` can copy ordinary class data as a plain object and supports standard Error objects.
- `isEqual(a, b)`: compares the types above by content (SameValueZero at the leaves, `Map` and `Set` by key membership then value). Other class instances compare by identity, so `isEqual(new Decimal('1'), new Decimal('2'))` is false. `isEqualWith(a, b, customizer)` lets callers compare their own types (return `undefined` to fall through).
- `isMatch(obj, source)`, `matches(source)`: check that `obj` has every path in `source` with an `isEqual` value; arrays in `source` match as subsets, as in lodash.
- `isPlainObject`, `flattenObject(obj, { delimiter })`, `invert`, `mapKeys`, `mapValues`.

### `atomic-fns/array`

- `chunk`, `zip`, `range(start?, stop, step?)` (Python bounds; returns an array), `remove(array, predicate)` (mutates the array and returns the removed elements), `dropWhile`, `takeWhile`.
- `uniqBy`, `uniqWith`, `difference`, `differenceBy`, `differenceWith`, `intersection`, `intersectionBy`, `union`, `unionBy`, `xor`, `xorBy`: preserve order of first appearance with duplicates removed, using SameValueZero unless a key or equality function is given.

Deleted because a single native call does the job: `uniq` (`[...new Set(xs)]`), `compact`, `without` (`filter`), `flatten` (`flat`), `insert` (`toSpliced`), `times` (`Array.from({ length })`), `unzip` (`zip(...rows)`), `sort`/`sorted` (`toSorted`), and lazy iteration (Iterator helpers).

### `atomic-fns/function`

`debounce` (`leading`, `trailing`, `maxWait`) and `throttle` (`leading`, `trailing`), both supporting `cancel`, `flush` and `pending`; `memoize` (`resolver`, plus a replaceable `cache` with the `Map` interface); and `once`, `curry`, `flow` and `compose`.

### `atomic-fns/async`

`sleep(ms, { signal })`, `timeout(promise, ms, { signal })` (rejects with a `DOMException` named `TimeoutError`, as `AbortSignal.timeout` does) and `retry(fn, { retries, minDelay, maxDelay, factor, jitter, signal, shouldRetry })`.

When cancelled, `retry` rejects with the abort reason after an in-flight attempt or retry decision settles. Jitter scales the backoff by a factor from 0.5 up to 1, with floating-point rounding able to reach 1.

### `atomic-fns/string`

`words` (Unicode-aware, splits `fooBar` and `HTTPServer`), `camelCase`, `kebabCase`, `snakeCase`, `pascalCase`, `startCase`, `capitalize`, `deburr`, `slugify` and `truncate(str, { length, omission })` (never splits a grapheme). Each helper converts its text argument as lodash's `toString` does: `null` and `undefined` become `''`, and any other value goes through `String`.

### `atomic-fns/number`

`clamp`, `inRange`, `round(n, digits?)`, `floor(n, digits?)`, `ceil(n, digits?)` (exact decimal rounding of the printed value, not `toFixed`), `sum`, `mean` and `formatBytes(n, { locale, binary })`.

### `atomic-fns/random`

`random(min?, max?, { float })`, `randomInt(min, max)`, `sample`, `sampleSize` and `shuffle`. These helpers use `Math.random` unless given `{ random }`.

The random source returns numbers in `[0, 1)`. `randomInt` uses rejection sampling over an inclusive range of safe integers. After 64 rejected draws it returns the upper bound, introducing bias toward that bound even with a uniform source.

### `atomic-fns/id`

`uniqueId()`, `uuid()` (v4, using `crypto.randomUUID` when available or `crypto.getRandomValues` in insecure contexts), `uuidv7()` (RFC 9562) and `nanoid(size?, alphabet?)`. The UUID helpers throw `TypeError` when the required Web Crypto API is missing.

`uuidv7` preserves creation order within one module instance, including through clock rollback. Sequence exhaustion advances the timestamp by a millisecond. A timestamp above the unsigned 48-bit limit throws `RangeError` before updating the ordering state.

### `atomic-fns/hash`

`hashString(str)` (FNV-1a 32-bit), `hash(value)` (structural and consistent with `isEqual`: `isEqual(a, b)` implies `hash(a) === hash(b)`) and `stableStringify(value)` (sorted keys; throws `TypeError` on cycles and bigints, as `JSON.stringify` does).

Array equality and hashing use the same indexed values. A hole equals `undefined` at the same index.

### `atomic-fns/is`

`isArrayLike`, `isError`, `isNil` and `isPlainObject` (also exported from `atomic-fns/object`). `isError` uses `Error.isError` where available. Its object-tag fallback can accept a spoofed error tag and misses `DOMException`. Plain `typeof` and `instanceof` checks are not re-exported.

## Native bytes and cryptographic digests

Replace `atomic-fns/encoding` imports with the native `Uint8Array` codecs. Encode text as UTF-8
with `TextEncoder` and wrap a raw buffer with `new Uint8Array(buffer)`. For a typed array or
`DataView`, use `new Uint8Array(view.buffer, view.byteOffset, view.byteLength)` to read its byte window.
This assumes the view exposes its native buffer, offset and length. The 2.x helpers read the
intrinsic getters even when an own property hid one of them. For such views, obtain the byte
window from the original buffer and bounds before conversion.

```ts
const bytes = new TextEncoder().encode("hi");
bytes.toBase64(); // "aGk="
Uint8Array.fromBase64("aGk=").toHex(); // "6869"
Uint8Array.fromHex("00ff").toHex(); // "00ff"
const url = bytes.toBase64({ alphabet: "base64url", omitPadding: true });
new TextDecoder().decode(Uint8Array.fromBase64(url, { alphabet: "base64url" })); // "hi"
```

Use `Parameters<Uint8Array["toBase64"]>[0]` and `Parameters<typeof Uint8Array.fromBase64>[1]`
for the native option types.

Replace the package's `digest` with `crypto.subtle.digest`, which requires a secure context in
browsers. Convert its result to a `Uint8Array` for hex output. For the algorithm type, use
`Parameters<SubtleCrypto["digest"]>[0]`.

```ts
const bytes = new TextEncoder().encode("hi");
const hex = new Uint8Array(
	await crypto.subtle.digest("SHA-256", bytes),
).toHex();
```

For shared memory, copy the intended byte window into an ordinary `Uint8Array` before hashing.
Here the three bytes starting at offset 1 contain the UTF-8 text `abc`.

```ts
const buffer = new SharedArrayBuffer(5);
const sharedBytes = new Uint8Array(buffer, 1, 3);
sharedBytes.set([97, 98, 99]);
const bytes = new Uint8Array(sharedBytes);
const hex = new Uint8Array(
	await crypto.subtle.digest("SHA-256", bytes),
).toHex();
```

## `atomic-fns/decimal`

`Decimal` uses the draft's method names: `add`, `subtract`, `multiply`, `divide(other, { precision, roundingMode })`, `remainder`, `negate`, `abs`, `sqrt`, `round(digits, roundingMode)`, `compare`, `equals`, the relational methods, `static compare`, `toString`, `toFixed`, `toPlainString`, `toJSON`, `toLocaleString`, `toNumber`, `toBigInt` and a `valueOf` that throws. Rounding modes are `ceil`, `floor`, `expand`, `trunc`, `halfCeil`, `halfFloor`, `halfExpand`, `halfTrunc` and `halfEven`. Arguments may be a `Decimal`, a string, a bigint or a finite number. Numbers are read through their shortest round-trip string (what `String(n)` prints), not their exact binary value, so `0.1` is exactly `0.1` and `2 ** 60` reads as `1152921504606847000`; pass a bigint or a string for an exact large integer. Values are bounded at 10,000 digits.

`Currency` holds an amount (`Decimal`) and an ISO 4217 code, as in the Stage 2 Amount proposal, instead of extending `Decimal`. Arithmetic and comparisons with another currency throw `RangeError`, while `equals` returns `false`. `format(locale?, options?)` uses `Intl.NumberFormat`.

## `atomic-fns/collections` - data structures

This subpath also includes `SortedMap` (backed by a copy-on-write B+ tree with range queries, `at`, `rank` and O(1) `clone`), `SortedSet`, `SplayTree`, `Heap`, `Deque`, `LRUCache`, `Trie` and `FrozenSet`, along with `bisect`, `bisectLeft`, `bisectRight`, `insort`, `insortLeft` and `binarySearch`. Each sorted structure takes an optional comparator (defaulting to rule 4). `Heap`, `Deque` and `FrozenSet` use SameValueZero for membership. These structures follow native `Map`/`Set` method names where the concept matches (`get`, `set`, `has`, `delete`, `clear`, `size`, `keys`, `values`, `entries`, `forEach`, `[Symbol.iterator]`). `Deque` is indexed like an array, so it follows Array's method names instead (`push`, `pop`, `shift`, `unshift`, `at`, `set(index, value)`, `includes`), with `keys` returning indices and no `has` or `delete`. The shared base classes are internal.

`SortedMap` read-only range queries take O(log n + k). `updateRange` and `removeRange` take O(k log n) for `k` entries in a nonempty range. `FrozenSet` uses indexed presence before switching to own enumerable keys across long stretches of holes, adding `undefined` at the first hole. It honors custom iterators.

## Repository

- One package: the root `package.json` defines the npm name and exports, and the root `deno.json` defines the JSR name and exports. `src/<area>/` holds each subpath, `src/index.ts` exports everything from the root, and `tests/` mirrors `src/`.
- One Biome config, one `tsconfig.json` with `tsconfig.build.json` for the build, and one vitest config for `tests/**/*.spec.ts`.
- The build emits ES2024 and uses ESNext libraries for type checking. CI runs the full check on Node 26.15.0 and the latest Node 26 release. It checks packed declarations with TypeScript 7.0.2 in NodeNext and Bundler modes. Required smoke checks run on those Node releases, Deno 2.9.9 and latest, Bun 1.4.5 and latest, and Chromium, Firefox and WebKit pages and dedicated workers.
- A GitHub release tagged `v<version>` publishes the package to npm with trusted publishing and to JSR.
- `atomic-fns` 1.x lives on the `1.x` branch.
