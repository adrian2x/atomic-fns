# atomic-fns design

atomic-fns is a single package that fills the gaps left by the platform, so apps can drop lodash and similar grab-bags. It has no runtime dependencies and is published as `atomic-fns` on npm and `@atomic-stack/atomic-fns` on JSR.

Every export is available from both the root (`import { Decimal, keys, Heap } from 'atomic-fns'`) and its area subpath, with tree-shaking preserving the per-function cost.

| Subpath | What it includes |
|---|---|
| `atomic-fns/collections` | iteration over every collection shape, sorted maps and sets, trees, heap, deque, LRU cache, trie, frozen set and bisect |
| `atomic-fns/date` | immutable ISO date-time with literal years and 1-based months |
| `atomic-fns/decimal` | exact decimal arithmetic modeled on the TC39 Decimal draft, plus `Currency` |
| `atomic-fns/object`, `atomic-fns/array`, `atomic-fns/function`, `atomic-fns/async`, `atomic-fns/string`, `atomic-fns/number`, `atomic-fns/random`, `atomic-fns/hash`, `atomic-fns/encoding`, `atomic-fns/is` | object paths, deep equality and cloning, array set operations, function wrappers, async helpers, string case conversion, number helpers, hashing, encoding and type checks |

For security fixes, 2.2 requires Node `>=26.15.0`, Deno 2.9.9 or later, or Bun 1.4.5 or later. Node 24 support ends with this change. Browser pages and workers need Baseline Newly available features through December 15, 2026. Browsers require cross-origin isolation to expose the `SharedArrayBuffer` global and to share memory between a page and its workers. `cloneDeep` can copy a local shared WebAssembly buffer without isolation. Published types support TypeScript 6.0 and later.

## Rules

1. **The platform first.** Use a native operation directly when it matches the helper's contract across all supported runtimes. Otherwise, use one portable implementation that preserves the supported inputs and results. The library uses no `node:*` imports.
2. **Lodash names and intent, platform semantics.** A helper that replaces a lodash function keeps its name and purpose. Its parameters and edge cases follow the platform and the objects it operates on, rather than lodash's quirks: callbacks receive `(value, key, collection)` as in `Map.prototype.forEach`, equality uses SameValueZero as in `Map`, `Set` and `includes`, ordering follows `toSorted`, and errors are native. 100% lodash compatibility is not a goal. Lodash's iteratee shorthands (`'name'`, `{ active: true }`, `['a', 1]`) are not supported; every callback is a function.
3. **No protocol.** There are no symbols, no `Comparable`, `Equatable` or `Rank` interfaces, no operator functions (`compare`, `eq`, `add`, ...), and no duck-typed method dispatch. Code never calls a method it did not define on a value it receives. Two helpers call methods by contract because that is what the caller asks for: `stableStringify` calls a value's own or inherited `toJSON` with its key, as `JSON.stringify` does, and `memoize` calls its `resolver` and the `has`, `get` and `set` methods of its replaceable `cache`.
4. **Ordering is a parameter.** Sorted structures and `bisect` take a comparator `(a, b) => number`, and key helpers (`sortBy`, `orderBy`, `minBy`, `maxBy`) take key functions. The default comparator orders primitives only: numbers (NaN throws), bigints (compared exactly with numbers) and strings (by UTF-16 code units, as `<` does). In key helpers, `null` and `undefined` keys sort last. Anything else throws a `TypeError` asking for a comparator. Sorted structures treat `compare(a, b) === 0` as the same key.
5. **Equality.** Membership checks, `uniq*`, `difference*` and the collections use SameValueZero. `isEqual` from `atomic-fns/object` compares structure, while `isEqualWith` and `uniqWith` take an equality function.
6. **Value types are modeled on Temporal.** `Decimal` and `Currency` have `static compare(a, b)` for use with sorts and collections, along with the instance methods `compare`, `equals`, `lessThan`, `lessThanOrEqual`, `greaterThan`, `greaterThanOrEqual`, `toString`, `toJSON` and `toLocaleString`. Their `valueOf` throws `TypeError` so `<` and `+` cannot silently coerce them. They have no `clone`, `hash` or `Symbol.toPrimitive`.
7. **Native errors.** `TypeError` is thrown for a value of the wrong type, and `RangeError` for a value out of range or in conflict (a bad index, a currency mismatch, division by zero, a depth limit). A helper that stands in for a native decoder throws what the native API throws: `fromBase64` and `fromHex` throw `SyntaxError` for malformed text, as `Uint8Array.fromBase64` and `Uint8Array.fromHex` do. There are no custom error classes.
8. **Hostile input.** Path reads treat `__proto__`, `constructor` and `prototype` segments as missing unless they are own data properties of a non-function object. `set` and `unset` refuse these segments unless they are own data properties of a plain object or array, and also refuse inherited intermediate steps. `set` writes a terminal `constructor` or `prototype` as an own data property, refusing existing own accessors and non-writable properties. `merge` defines these keys as own data properties and refuses to replace an own `constructor` function with an object. `defaultsDeep` fills `constructor` and `prototype` as own data properties, skips `__proto__` unless the target has a null prototype, and never descends into inherited values. Deep walks (`isEqual`, `isMatch`, `matches`, `merge`, `defaultsDeep`, `omit`, `flattenObject`, `stableStringify`) handle cycles and throw a `RangeError` past 1000 levels of nesting instead of overflowing the stack. `flattenObject` and `stableStringify` throw `TypeError` on a cycle, as `JSON.stringify` does. `cloneDeep` preserves cycles and shared references. The runtime's call stack limits its nesting depth. `hash` reads at most 8 levels below the root and counts deeper structure only by its kind, so it never throws on deep input. Helpers bound allocations based on untrusted lengths.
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
- `iteratorIncludes(iterator, value, skippedElements?)` searches a direct iterator by SameValueZero and closes it on a match, as the proposed `Iterator.prototype.includes` does.

### `atomic-fns/object`

- `get(obj, path, defaultValue?)`, `set(obj, path, value)`, `has(obj, path)` and `unset(obj, path)` use lodash argument order. A path is a dotted string with `[0]` and `['key']` segments, or an array of keys. `set` creates plain objects, or arrays for integer segments.
- `pick(obj, paths)`, `omit(obj, paths)`, `pickBy(obj, predicate)`, `omitBy(obj, predicate)`.
- `merge(target, ...sources)` (deep merge that mutates and returns `target`; plain objects and arrays merge, while other values replace), `defaults(obj, ...sources)` (fills keys that are `undefined`) and `defaultsDeep`.
- `cloneDeep(value)` preserves prototypes. It copies only own enumerable string keys on plain objects and only indices on arrays. Indexed reads include inherited and non-enumerable values. Missing positions become own `undefined` elements. When array length exceeds 1,048,576, it copies only own indices, so holes can remain. `Map`, `Set`, `Date`, `RegExp`, typed arrays, buffers, `DataView` and boxed primitives keep own enumerable symbol keys. `Map` keys retain their identity. Typed arrays and `DataView` instances are fixed-length snapshots, including over resizable or growable buffers. `cloneDeep` preserves the view's offset and length when readable and within the copied buffer's bounds. Other class instances, functions, errors and promises are kept by reference. `structuredClone` can copy ordinary class data as a plain object and supports standard Error objects.
- `isEqual(a, b)`: compares the types above by content (SameValueZero at the leaves, `Map` and `Set` by key membership then value). Other class instances compare by identity, so `isEqual(new Decimal('1'), new Decimal('2'))` is false. `isEqualWith(a, b, customizer)` lets callers compare their own types (return `undefined` to fall through).
- `isMatch(obj, source)`, `matches(source)`: check that `obj` has every path in `source` with an `isEqual` value; arrays in `source` match as subsets, as in lodash.
- `isPlainObject`, `flattenObject(obj, { delimiter })`, `invert`, `mapKeys`, `mapValues`.

### `atomic-fns/array`

- `chunk`, `zip`, `range(start?, stop, step?)` (Python bounds; returns an array), `remove(array, predicate)` (mutates the array and returns the removed elements), `dropWhile`, `takeWhile`.
- `iteratorChunks(iterator, width)` and `iteratorZip(iterables, { mode, padding })` are the lazy counterparts of the eager `chunk` and `zip`. They match the proposed `Iterator.prototype.chunks` and `Iterator.zip`, return chainable iterators, and close open sources when returned early.
- `uniqBy`, `uniqWith`, `difference`, `differenceBy`, `differenceWith`, `intersection`, `intersectionBy`, `union`, `unionBy`, `xor`, `xorBy`: preserve order of first appearance with duplicates removed, using SameValueZero unless a key or equality function is given.

Deleted because a single native call does the job: `uniq` (`[...new Set(xs)]`), `compact`, `without` (`filter`), `flatten` (`flat`), `insert` (`toSpliced`), `times` (`Array.from({ length })`), `unzip` (`zip(...rows)`), `sort`/`sorted` (`toSorted`), and lazy `map`, `filter`, `take`, `drop` and `flatMap` (Iterator helpers).

### `atomic-fns/function`

`debounce` (`leading`, `trailing`, `maxWait`) and `throttle` (`leading`, `trailing`), both supporting `cancel`, `flush` and `pending` and an optional fourth `AbortSignal` argument that disables the wrapper for good on abort; `memoize` (`resolver`, plus a replaceable `cache` with the `Map` interface); and `once`, `curry`, `flow` and `compose`.

### `atomic-fns/async`

`sleep(ms, { signal })`, `timeout(promise, ms, { signal })` (rejects with a `DOMException` named `TimeoutError`, as `AbortSignal.timeout` does) and `retry(fn, { retries, minDelay, maxDelay, factor, jitter, signal, shouldRetry })`.

When cancelled, `retry` rejects with the abort reason after an in-flight attempt or retry decision settles, and checks the signal before `shouldRetry` and the retry limit. Negative `minDelay` and `maxDelay` count as 0. Jitter scales the backoff by a factor from 0.5 up to 1, with floating-point rounding able to reach 1.

### `atomic-fns/string`

`words` (Unicode-aware, splits `fooBar` and `HTTPServer`), `camelCase`, `kebabCase`, `snakeCase`, `pascalCase`, `startCase`, `capitalize`, `deburr`, `slugify` and `truncate(str, { length, omission })` (never splits a grapheme). Each helper converts its text argument as lodash's `toString` does: `null` and `undefined` become `''`, and any other value goes through `String`.

### `atomic-fns/number`

`clamp`, `inRange`, `round(n, digits?)`, `floor(n, digits?)`, `ceil(n, digits?)` (exact decimal rounding of the printed value, not `toFixed`), `sum`, `sumPrecise` (exact total rounded once, as ES2026 `Math.sumPrecise`), `mean` and `formatBytes(n, { locale, binary })`.

### `atomic-fns/random`

`random(min?, max?, { float })`, `randomInt(min, max)`, `sample`, `sampleSize` and `shuffle`. These helpers use `Math.random` unless given `{ random }`.

The random source returns numbers in `[0, 1)`. `randomInt` uses rejection sampling over an inclusive range of safe integers. After 64 rejected candidates it throws a `RangeError` instead of returning a biased value; `random` in integer mode, `sample`, `sampleSize` and `shuffle` share this sampler.

### `atomic-fns/hash`

`hashString(str)` (FNV-1a 32-bit), `hash(value)` (structural and consistent with `isEqual`: `isEqual(a, b)` implies `hash(a) === hash(b)`), `stableStringify(value)` (sorted keys; throws `TypeError` on cycles and bigints, as `JSON.stringify` does) and `digest(algorithm, data)` (hex string over `crypto.subtle`; throws `TypeError` when `crypto.subtle` is missing).

In browser pages and workers, `digest()` requires a secure context. Array equality and hashing use the same indexed values. A hole equals `undefined` at the same index.

### `atomic-fns/encoding`

The encoders accept buffers, views and UTF-8 strings, and Base64 supports the base64url alphabet. The decoders return bytes and throw SyntaxError for malformed text.

### `atomic-fns/is`

`isArrayLike` and `isPlainObject` (also exported from `atomic-fns/object`). Plain `typeof` and `instanceof` checks are not re-exported.

## `atomic-fns/date`

`DateTime` represents an immutable ISO date-time with literal years and 1-based months. Bare `DateTime.parse` inputs, `-00:00` and unflagged `new DateTime(fields)` values stay floating, while `Z`, `+00:00`, nonzero numeric offsets and `{ utc: true }` select UTC, with nonzero offsets normalized to UTC. `getUTC*`, `getTime` and `toUTCString` throw `TypeError` on floating instances.

`with` and signed `add` preserve mode and clamp inherited month-end days once. `DateTime.fromDate` copies valid `Date` instants into UTC, throws `RangeError` for an invalid `Date` and `TypeError` for a non-`Date`. `toDate` keeps UTC timestamps and uses native local construction for floating values, including clock gaps and repeats, unless `{ utc: true }` is passed. Explicit UTC conversion outside `Date`'s range throws `RangeError`. Local conversion of floating values near the time clip can return an invalid `Date`. `DateTime.compare` orders all seven fields then floating before UTC, `equals` checks fields and mode, `valueOf` throws `TypeError`, and `toJSON` and `toISOString` emit full ISO text.

## `atomic-fns/decimal`

`Decimal` uses the draft's method names: `add`, `subtract`, `multiply`, `divide(other, { precision, roundingMode })`, `remainder`, `negate`, `abs`, `sqrt`, `round(digits, roundingMode)`, `compare`, `equals`, the relational methods, `static compare`, `toString`, `toFixed`, `toPlainString`, `toJSON`, `toLocaleString`, `toNumber`, `toBigInt` and a `valueOf` that throws. Rounding modes are `ceil`, `floor`, `expand`, `trunc`, `halfCeil`, `halfFloor`, `halfExpand`, `halfTrunc` and `halfEven`. Arguments may be a `Decimal`, a string, a bigint or a finite number. Numbers are read through their shortest round-trip string (what `String(n)` prints), not their exact binary value, so `0.1` is exactly `0.1` and `2 ** 60` reads as `1152921504606847000`; pass a bigint or a string for an exact large integer. Values are bounded at 10,000 digits.

`Currency` holds an amount (`Decimal`) and an ISO 4217 code, as in the Stage 2 Amount proposal, instead of extending `Decimal`. Arithmetic and comparisons with another currency throw `RangeError`, while `equals` returns `false`. `format(locale?, options?)` uses `Intl.NumberFormat`.

## `atomic-fns/collections` - data structures

This subpath also includes `SortedMap` (backed by a copy-on-write B+ tree with range queries, `at`, `rank` and O(1) `clone`), `SortedSet`, `SplayTree`, `Heap`, `Deque`, `LRUCache`, `Trie` and `FrozenSet`, along with `bisect`, `bisectLeft`, `bisectRight`, `insort`, `insortLeft` and `binarySearch`. Each sorted structure takes an optional comparator (defaulting to rule 4). `Heap`, `Deque` and `FrozenSet` use SameValueZero for membership. These structures follow native `Map`/`Set` method names where the concept matches (`get`, `set`, `has`, `delete`, `clear`, `size`, `keys`, `values`, `entries`, `forEach`, `[Symbol.iterator]`). `Deque` is indexed like an array, so it follows Array's method names instead (`push`, `pop`, `shift`, `unshift`, `at`, `set(index, value)`, `includes`), with `keys` returning indices and no `has` or `delete`. The shared base classes are internal.

`SortedMap` read-only range queries take O(log n + k). `removeRange` takes O(log n) by dropping whole subtrees. `updateRange` takes O(k log n) for `k` entries in a nonempty range. `FrozenSet` uses indexed presence before switching to own enumerable keys across long stretches of holes, adding `undefined` at the first hole. It honors custom iterators.

## Repository

- One package: the root `package.json` defines the npm name and exports, and the root `deno.json` defines the JSR name and exports. `src/<area>/` holds each subpath, `src/index.ts` exports everything from the root, and `tests/` mirrors `src/`.
- One Biome config, one `tsconfig.json` with `tsconfig.build.json` for the build, and one Vitest config for unit and tooling specs.
- The build targets ES2024. CI checks Node 26.15.0 and the latest Node 26 release and tests packed consumers on TypeScript 6.0.3 and 7.0.2. Required smoke tests cover both Node releases, Deno 2.9.9, Bun 1.4.5 and the latest Deno and Bun releases. Chromium, Firefox and WebKit run the tests in pages and dedicated workers with and without cross-origin isolation.
- A GitHub release tagged `v<version>` publishes the package to npm with trusted publishing and to JSR.
- `atomic-fns` 1.x lives on the `1.x` branch.
