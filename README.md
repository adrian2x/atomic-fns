# `atomic-fns`

[![npm version](https://img.shields.io/npm/v/atomic-fns)](https://www.npmjs.com/package/atomic-fns)
[![JSR version](https://jsr.io/badges/@atomic-stack/atomic-fns)](https://jsr.io/@atomic-stack/atomic-fns)

`atomic-fns` is a utility library for collections, objects, exact decimals and jobs that take more
than one native call. It has no runtime dependencies. The helpers use familiar lodash names with
JavaScript's own rules for callbacks, equality and errors. Type and range checks throw native
`TypeError` and `RangeError`, with no custom error classes.

## Install and import

```sh
npm install atomic-fns
```

For JSR, use `deno add --unscoped jsr:@atomic-stack/atomic-fns` to install the same import name.

```ts
import { groupBy } from "atomic-fns";
import { SortedMap } from "atomic-fns/collections";
import { Decimal } from "atomic-fns/decimal";
```

Every export is available from both the root and its area subpath. The [API
design](https://github.com/adrian2x/atomic-fns/blob/main/docs/design.md) covers the full API and its
rules.

For security fixes, 2.2 raises the runtime minimums to Node `>=26.15.0`,
Deno 2.9.9 or later and Bun 1.4.5 or later. This ends support for Node 24. Browser pages and workers
need Baseline Newly available features through December 15, 2026. Browsers require cross-origin
isolation to expose the `SharedArrayBuffer` global and to share memory between a page and its workers.
`cloneDeep` can copy a local shared WebAssembly buffer without isolation.
In browsers, `digest()` requires a secure context.

The package uses no Node APIs. Published types support TypeScript 6.0 and later. The `1.x` line lives on the
[`1.x` branch](https://github.com/adrian2x/atomic-fns/tree/1.x).

## Collections and objects

### Iterate, group and sort

The helpers in `atomic-fns/collections` work on arrays, typed arrays, strings, maps, sets, other
iterables and objects. Callbacks receive `(value, key, collection)`.

```ts
import { countBy, groupBy } from "atomic-fns/collections";

const tickets = [
	{ id: 1042, status: "open" },
	{ id: 1043, status: "closed" },
	{ id: 1044, status: "open" },
];
countBy(tickets, (ticket) => ticket.status); // { open: 2, closed: 1 }
groupBy(tickets, (ticket) => ticket.status).closed; // [{ id: 1043, status: "closed" }]
```

`groupBy`, `countBy` and `keyBy` return objects with a null prototype.

The keys depend on the collection: indices for arrays and typed arrays, positions for strings and
other iterables, map keys for a `Map`, members for a `Set`, and own enumerable string keys for other
objects. The helpers skip array holes, read strings by code point, and treat `null`, `undefined` and
other primitives as empty.

```ts
import { entries, filter, includes, map, size } from "atomic-fns/collections";

entries({ pending: 3 }); // [["pending", 3]]
map(new Map([["pending", 3]]), (value, key) => `${key}=${value}`); // ["pending=3"]
filter({ pending: 3, failed: 0 }, (count) => count > 0); // [3]
size("e\u0301"); // 2 code points
includes(new Set([NaN]), NaN); // true
```

`keys`, `values`, `entries`, `size`, `isEmpty` and `includes` inspect a collection. `map`, `filter`,
`reject`, `flatMap`, `reduce` and `reduceRight` build results from it. `forEach` visits every entry,
as the native method does. Both `forEachRight` and `findLast` read every entry first: `forEachRight`
then visits in reverse, and `findLast` searches from the end. `some`, `every` and `find` stop once
they have an answer.

`iteratorIncludes(iterator, value, skippedElements?)` searches a direct iterator by SameValueZero,
as the proposed `Iterator.prototype.includes` does. It closes the iterator on a match. Use
`includes` for collections and strings.

```ts
import { iteratorIncludes } from "atomic-fns/collections";

iteratorIncludes([1, NaN, 3].values(), NaN, 1); // true
```

`partition` splits values by a predicate. `sortBy` and `orderBy` sort stably by one or more keys,
while `minBy`, `maxBy`, `sumBy` and `meanBy` pick or aggregate values using a callback.

```ts
import { sortBy } from "atomic-fns/collections";

const users = [
	{ name: "Sam", age: 32 },
	{ name: "Alex", age: 40 },
	{ name: "Alex", age: 28 },
];
sortBy(users, [(user) => user.name, (user) => user.age]);
// [{ name: "Alex", age: 28 }, { name: "Alex", age: 40 }, { name: "Sam", age: 32 }]
```

Ordering helpers compare numbers and bigints by value (exactly across the two types) and strings by
UTF-16 code units. `null` and `undefined` sort last; `minBy` and `maxBy` skip them. Comparing a
`NaN` key throws `RangeError`. Comparing any other type, or a string against a number or bigint,
throws `TypeError`.

Every callback is a function. Replace lodash's `'name'` shorthand with `(user) => user.name`, and
`{ active: true }` with `matches({ active: true })` from `atomic-fns/object`.

### Read and write object paths

`get`, `set`, `has` and `unset` in `atomic-fns/object` take dotted paths, bracket paths or arrays of
keys. `set` changes the object and returns it.

```ts
import { get, has, set, unset } from "atomic-fns/object";

const settings = { alerts: [{ channel: "email" }], "log.level": "info" };
get(settings, "alerts[0].channel"); // "email"
get(settings, "['log.level']"); // "info"
has(settings, "alerts[0].channel"); // true
set({}, "alerts.channel", "email"); // { alerts: { channel: "email" } }
unset(settings, "['log.level']"); // true
```

A `__proto__`, `constructor` or `prototype` segment reads as missing unless it's an own data
property on a non-function object.

When writing through those segments, `set` throws `TypeError` and `unset` returns `false` unless the
property is an own data property on a plain object or array. Both also refuse inherited intermediate
segments. A final `constructor` or `prototype` segment is an exception for `set`: it writes an own
data property, but refuses an existing own accessor or non-writable property.

`unset` returns `false` for an existing string index or a string's `length`, even inside an object.
It returns `true` for a missing index.

### Pick, copy, merge and match

`pick` and `omit` keep or remove paths. `pickBy` and `omitBy` select properties by a predicate.

```ts
import { omit, pick } from "atomic-fns/object";

const user = {
	name: "Alex",
	address: { city: "Oslo", postcode: "0150" },
	password: "secret",
};
pick(user, "address.city"); // { address: { city: "Oslo" } }
omit(user, "password"); // { name: "Alex", address: { city: "Oslo", postcode: "0150" } }
```

For objects, `omit` copies own enumerable string and symbol keys; for arrays, it copies elements
along with own enumerable symbol keys.

`pick` and `omit` return exact `Pick` and `Omit` types under two conditions: the input is a
non-null, non-array object with no string, numeric or symbol index signature, and you pass a literal
tuple of individual top-level keys without `.`, `[` or `]`. Union keys and non-tuple lists of those
keys give partial results; other calls return `Partial<T>`.

`merge` changes its target, merging plain objects and arrays by key. `defaults` fills missing
values, and `defaultsDeep` fills them recursively. All three read own enumerable string and symbol
keys from each source. When writing a symbol key, they call an own setter and skip inherited setters.

```ts
import { merge } from "atomic-fns/object";

merge({ alerts: [{ channel: "email" }] }, { alerts: [{ enabled: true }] });
// { alerts: [{ channel: "email", enabled: true }] }
```

`merge` copies `__proto__`, `constructor` and `prototype` as own data properties, and refuses to
replace an own `constructor` function with an object. `defaults` and `defaultsDeep` fill
`constructor` and `prototype` as own data properties, but skip `__proto__` unless the target has a
null prototype. `defaultsDeep` never descends into inherited values.

`cloneDeep` copies only own enumerable string keys on plain objects and only indices on arrays.
It reads inherited and non-enumerable indices and fills missing positions with `undefined`.
When array length exceeds 1,048,576, it copies only own indices, so holes can remain.

It also copies `Map`, `Set`, `Date`, `RegExp`, typed arrays, `DataView`, buffers and boxed
primitives, including their own enumerable symbol keys. Copies keep their prototypes.
`Map` keys, other class instances, functions, errors and promises keep their identity.

`cloneDeep` copies typed arrays and `DataView` instances as fixed-length snapshots, even over
resizable or growable buffers. It preserves the view's offset and length when readable and within
the copied buffer's bounds.

```ts
import { cloneDeep } from "atomic-fns/object";

const draft = {
	updated: new Date("2026-01-15T10:00:00Z"),
	tags: new Set(["billing"]),
};
const copy = cloneDeep(draft);
copy.updated === draft.updated; // false
copy.tags.has("billing"); // true
```

`cloneDeep` preserves cycles and shared references. The runtime's call stack limits nesting depth.
Getter order is unspecified. Getters that mutate the graph during copying are unsupported.

`merge` and `defaultsDeep` also preserve cycles, but when a source plain object or array is shared,
each key gets its own copy. Both throw `RangeError` past 1000 levels.

`isMatch` checks a partial shape; `matches` builds a predicate from one. `flattenObject`, `invert`,
`mapKeys` and `mapValues` reshape objects.

```ts
import { matches } from "atomic-fns/object";

const users = [
	{ name: "Alex", address: { city: "Oslo" } },
	{ name: "Sam", address: { city: "Bergen" } },
];
users.filter(matches({ address: { city: "Oslo" } }));
// [{ name: "Alex", address: { city: "Oslo" } }]
```

### Arrays

Use `atomic-fns/array` for `chunk`, `zip`, `range`, `remove`, `dropWhile` and `takeWhile`.

```ts
import { chunk, range, zip } from "atomic-fns/array";

chunk(["inv-1042", "inv-1043", "inv-1044"], 2); // [["inv-1042", "inv-1043"], ["inv-1044"]]
zip(range(1, 10, 3), ["queued", "running", "done"]); // [[1, "queued"], [4, "running"], [7, "done"]]
```

`chunk` and `zip` stay eager and return arrays. For lazy iteration, `iteratorChunks(iterator, width)`
and `iteratorZip(iterables, { mode, padding })` match the proposed `Iterator.prototype.chunks` and
`Iterator.zip`. They return chainable iterators. `iteratorChunks` takes a direct iterator, so wrap an
iterable with `Iterator.from`. `iteratorZip` takes an iterable of iterables or iterators. Its `mode`
is `"shortest"` (the default), `"longest"` or `"strict"`, and `padding` is an iterable of fill values
for `"longest"`. Returning early closes the open sources, in reverse order for `iteratorZip`.

```ts
import { iteratorChunks, iteratorZip } from "atomic-fns/array";

iteratorChunks(Iterator.from([1, 2, 3, 4, 5]), 2).toArray(); // [[1, 2], [3, 4], [5]]
iteratorZip([["a", "b"], new Set([1])], { mode: "longest" }).toArray(); // [["a", 1], ["b", undefined]]
```

`uniqBy`, `uniqWith` and the `difference`, `intersection`, `union` and `xor` families keep the order
of first appearance and drop duplicates. They compare with SameValueZero unless you pass a key or
equality function.

```ts
import { difference, uniqBy, xor } from "atomic-fns/array";

difference(["email", "sms", "email", "push"], ["email"]); // ["sms", "push"]
xor(["email", "sms"], ["email", "push"]); // ["sms", "push"]
uniqBy([{ id: 1042 }, { id: 1043 }, { id: 1042 }], (invoice) => invoice.id);
// [{ id: 1042 }, { id: 1043 }]
```

`remove` changes the array and returns the removed elements.

```ts
import { remove } from "atomic-fns/array";

const quantities = [0, 3, 0, 2];
remove(quantities, (quantity) => quantity === 0); // [0, 0]
quantities; // [3, 2]
```

For jobs one native call already handles:

| Job                        | Use                                               |
| -------------------------- | ------------------------------------------------- |
| `uniq`                     | `[...new Set(xs)]`                                |
| `compact`                  | `xs.filter(Boolean)`                              |
| `without`                  | `xs.filter((x) => x !== y)`                       |
| `flatten`                  | `xs.flat()`                                       |
| `insert`                   | `xs.toSpliced(i, 0, x)`                           |
| `times`                    | `Array.from({ length: n }, (_, i) => fn(i))`      |
| `unzip`                    | `zip(...rows)`                                    |
| Numeric `sort` or `sorted` | `xs.toSorted((a, b) => a - b)`                    |

Without a comparator, `toSorted` orders by string.

## Equality and hashing

### Deep equality

`isEqual` in `atomic-fns/object` compares primitives with SameValueZero: `NaN` equals `NaN`, and `0`
equals `-0`.

```ts
import { isEqual } from "atomic-fns/object";

isEqual({ readings: [1, { value: NaN }] }, { readings: [1, { value: NaN }] }); // true
isEqual(new Map([[1042, "paid"]]), new Map([[1042, "paid"]])); // true
isEqual(new Set([{}]), new Set([{}])); // false
```

Plain objects, arrays, `arguments`, dates, regular expressions, typed arrays, `DataView`, buffers,
boxed primitives and errors compare by content, including across realms. Regular expressions compare
source, flags and `lastIndex`, using SameValueZero for `lastIndex`. Errors compare `name`,
`message`, own `cause` and `errors`, and own enumerable properties, excluding `stack` and
JavaScriptCore's `line`, `column` and `sourceURL`.

Array equality and hashing use the same indexed values. A hole equals `undefined` at the same index.

A `Map` compares key membership and then values; a `Set` compares membership. Both match keys or
members with SameValueZero, so object keys and members match by identity. Other class instances also
compare by identity.

`isEqualWith` calls `customizer(a, b, key)` without a receiver. Return a boolean to decide the
pair or `undefined` to use `isEqual`'s rules. For distinct typed arrays of the same class, kind
and length, the callback receives pairs of `number` or `bigint` values with numeric indices in
order. Decide `DataView` and `ArrayBuffer` pairs as a whole. The callback never compares `Set`
members or `Map` keys. It receives the `Map` key when comparing the corresponding values.

```ts
import { isEqual, isEqualWith } from "atomic-fns/object";

class Point {
	x: number;
	y: number;
	constructor(x: number, y: number) {
		this.x = x;
		this.y = y;
	}
	equals(other: Point): boolean {
		return this.x === other.x && this.y === other.y;
	}
}

isEqual(new Point(1, 2), new Point(1, 2)); // false
isEqualWith([new Point(1, 2)], [new Point(1, 2)], (a, b) =>
	a instanceof Point && b instanceof Point ? a.equals(b) : undefined,
); // true
```

`isEqual` compares each cycle once. Nesting past 1000 levels throws `RangeError`.
Neither `isEqual` nor `isEqualWith` supports mutating inputs during comparison.

### Hashes and stable JSON

`hash` in `atomic-fns/hash` is consistent with `isEqual`: equal values have the same hash. It reads
at most 8 levels below the root, so deep, cyclic and huge sparse inputs do not trigger a
nesting-limit error. `hashString` uses FNV-1a over UTF-8.

```ts
import { digest, hash, hashString, stableStringify } from "atomic-fns/hash";

hash({ page: 1, sort: "date" }) === hash({ sort: "date", page: 1 }); // true
hashString("a"); // 3826002220
stableStringify({ page: 1, filter: "paid" }); // '{"filter":"paid","page":1}'
await digest("SHA-256", "abc"); // "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
```

`stableStringify` sorts object keys and calls `toJSON`, as `JSON.stringify` does. For a
cryptographic digest, use `digest`.

### Type checks

`atomic-fns/is` has the checks that take more than one native call. `isPlainObject` is also
available from `atomic-fns/object`.

```ts
import { isArrayLike, isPlainObject } from "atomic-fns/is";

isPlainObject(Object.create(null)); // true
isArrayLike("invoice"); // true
```

## Sorted collections and other data structures

The data structures in `atomic-fns/collections` use `Map` and `Set` names where the concepts match:
`get`, `set`, `has`, `delete`, `clear`, `size`, `keys`, `values`, `entries`,
`forEach(callback(value, key, collection))` and `[Symbol.iterator]`. `Deque` uses array names:
`push`, `pop`, `shift`, `unshift`, `at`, `set(index, value)` and `includes`.

Sorted structures and bisect functions take an optional comparator `(a, b) => number`. By default,
numbers and bigints compare exactly by value, and strings by UTF-16 code units, as `<` does. `NaN`
throws `RangeError`; mixed strings and numbers, `null`, `undefined` and other values throw
`TypeError` asking for a comparator. Values the comparator treats as equal count as the same key.

### Ordered maps and sets

`SortedMap` is a copy-on-write B+ tree with subtree counts. Lookups, `at`, `rank` and
`removeRange` take O(log n). For a range of `k` entries, read-only queries take O(log n + k)
and `updateRange` takes O(k log n) for a nonempty range.

```ts
import { SortedMap } from "atomic-fns/collections";

const scores = new SortedMap([
	["carol", 7],
	["alice", 9],
]);
scores.set("bob", 8);
[...scores.keys()]; // ["alice", "bob", "carol"]
scores.at(-1); // ["carol", 7]
scores.rank("bob"); // 1
scores.ceiling("b"); // ["bob", 8]
scores.entriesBetween("a", "c"); // [["alice", 9], ["bob", 8]]
scores
	.range("a", "c", { reverse: true })
	.map(([key]) => key)
	.toArray(); // ["bob", "alice"]
scores.removeRange("a", "b"); // 1
const snapshot = scores.clone();
snapshot.size; // 2
```

`clone` takes O(1) and shares nodes until a write copies the changed path. If a callback or
pure comparator throws, `updateRange` and `removeRange` leave the map unchanged. If a comparator
changes the map during `removeRange`, removal aborts with a `TypeError` and those changes stay.
Comparators must return finite numbers and return zero when comparing a key with itself.

`SortedSet` has the same ordered queries over values: `first`, `last`, `lower`, `higher`, `floor`,
`ceiling`, `at`, `rank` and `valuesBetween`. It also supports O(1) copies with `clone` and atomic
removal with `removeRange`. Pass a comparator to order other types.

```ts
import { SortedMap, SortedSet } from "atomic-fns/collections";

const invoiceIds = new SortedSet([1044, 1042, 1043]);
invoiceIds.higher(1042); // 1043

const byDate = new SortedMap<Date, string>(
	undefined,
	(a, b) => a.getTime() - b.getTime(),
);
byDate.set(new Date("2026-01-15"), "invoice-1042");
byDate.get(new Date("2026-01-15")); // "invoice-1042"
```

`SplayTree` is an ordered map backed by a randomized splay tree for skewed access patterns. `get`
and `has` move a found key to the root with probability 0.5. `firstKey`, `lastKey`, `lower` and
`higher` always splay.

### Queues, heaps and caches

`Heap` is a min-heap by default. Pass `(a, b) => b - a` for a numeric max-heap. Membership checks on
`Heap`, `Deque` and `FrozenSet` use SameValueZero, as `Set` and `includes` do.

```ts
import { Heap } from "atomic-fns/collections";

const priorities = new Heap([5, 1, 3]);
priorities.pop(); // 1
```

`Deque` is a double-ended queue backed by a ring buffer. A bounded deque drops values from the
opposite end when full. `push` and `unshift` return the new size.

```ts
import { Deque } from "atomic-fns/collections";

const recent = new Deque<string>([], { maxlen: 3 });
recent.push("opened", "edited", "saved", "closed"); // 3
[...recent]; // ["edited", "saved", "closed"]
recent.unshift("reopened"); // 3
[...recent]; // ["reopened", "edited", "saved"]
```

`LRUCache` evicts the least recently used entry when you add a new key at capacity. `get` marks an
entry as recently used. `peek` reads the value and `has` checks membership without changing recency.

```ts
import { LRUCache } from "atomic-fns/collections";

const pages = new LRUCache<string, string>(100);
pages.set("/invoices", "<h1>Invoices</h1>");
pages.get("/invoices"); // "<h1>Invoices</h1>"
```

### Prefix lookup and frozen sets

`Trie` stores strings and finds them by prefix.

```ts
import { Trie } from "atomic-fns/collections";

const commands = new Trie(["open", "open-recent", "save"]);
[...commands.withPrefix("open")]; // ["open", "open-recent"]
```

`FrozenSet` is a `Set` whose `add`, `delete` and `clear` methods throw `TypeError`. Its array
shortcut for the local built-in iterator uses indexed presence before switching to own enumerable keys for long stretches of
holes, adding `undefined` at the first hole. Arrays with a custom iterator follow that iterator.

```ts
import { FrozenSet } from "atomic-fns/collections";

const roles = new FrozenSet(["admin", "editor"]);
roles.has("editor"); // true
```

### Binary search and sorted insertion

`bisectLeft` and `bisectRight` find insertion positions before or after equal values. `bisect` is an
alias for `bisectRight`. `insort` inserts after equal values, and `insortLeft` inserts before them;
both change the array and return it.

```ts
import {
	binarySearch,
	bisectLeft,
	bisectRight,
	insort,
} from "atomic-fns/collections";

bisectLeft([1, 2, 2, 3], 2); // 1
bisectRight([1, 2, 2, 3], 2); // 3
insort([1, 3], 2); // [1, 2, 3]
binarySearch([1, 3, 5], 4); // -3

const invoices = [{ id: 1042 }, { id: 1044 }];
bisectLeft(invoices, { id: 1043 }, (a, b) => a.id - b.id); // 1
```

`binarySearch` returns `-(insertion index) - 1` when the value is missing, so `-3` means index 2.
Pass a comparator for objects, followed by optional `lo` and `hi` search bounds.

## Functions and async

### Wrap functions

`debounce` in `atomic-fns/function` waits until calls stop for `wait` milliseconds. `maxWait` limits
how long a burst can delay a call.

```ts
import { debounce } from "atomic-fns/function";

const saved: string[] = [];
const save = debounce((draft: string) => saved.push(draft), 300, {
	maxWait: 2000,
});
save("Invoice draft");
save.flush();
saved; // ["Invoice draft"]
```

`debounce` takes `leading`, `trailing` and `maxWait`. `throttle` takes `leading` and `trailing`,
both on by default: it runs at the start of a window and once at the end if more calls arrived. Both
return functions with `cancel`, `flush` and `pending`. Pass an `AbortSignal` as the fourth argument,
after `options`, to stop either one for good: abort drops the pending call, later calls and `flush()`
return the last result, and `pending()` is `false`.

Both measure idle windows with `performance.now()` and don't hold a timer for them when `wait > 0`.
Pending trailing calls use timers, and `wait === 0` keeps a timer until the next macrotask.

`memoize` keys on the first argument, or the value its `resolver` returns. Its `cache` is a `Map`
and doesn't evict entries. Clear it or replace it with a store that implements the `Map` interface.

```ts
import { memoize } from "atomic-fns/function";

const parseSettings = memoize((text: string) => JSON.parse(text));
const settings = parseSettings('{"theme":"dark"}');
parseSettings('{"theme":"dark"}') === settings; // true
```

`once` runs a function on the first call and returns its result on later calls. Reentrant calls, and
calls after the first call threw, return `undefined`. `curry` collects arguments across calls.
`flow` composes left to right; `compose` goes right to left.

```ts
import { flow } from "atomic-fns/function";

const normalizeName = flow(
	(name: string) => name.trim(),
	(name: string) => name.toLowerCase(),
);
normalizeName(" Alex "); // "alex"
```

### Wait, time out and retry

`sleep`, `timeout` and `retry` in `atomic-fns/async` accept an `AbortSignal` through `{ signal }`.
`sleep` rejects with `signal.reason` on abort.

```ts
import { sleep, timeout } from "atomic-fns/async";

const controller = new AbortController();
await sleep(100, { signal: controller.signal });
await timeout(Promise.resolve({ status: "paid" }), 5000); // { status: "paid" }
```

`timeout` settles as its promise does, or rejects with a `DOMException` named `TimeoutError`. It
stops waiting, but doesn't cancel the work; pass the work its own signal to cancel it.

`retry` makes the first attempt plus up to `retries` more. Its backoff starts at `minDelay` (100 ms
by default), then multiplies by `factor` (2) up to `maxDelay` (10 s, or `minDelay` if larger).
Negative `minDelay` and `maxDelay` count as 0. `jitter` is on by default and scales each delay by a
random factor from 0.5 up to 1.
Floating-point rounding can yield the unscaled delay.

```ts
import { retry } from "atomic-fns/async";

await retry(
	(attempt) => {
		if (attempt < 3) throw new Error("Invoice is still processing");
		return { id: "inv-1042", status: "paid" };
	},
	{ retries: 5 },
); // { id: "inv-1042", status: "paid" }
```

`shouldRetry(error, attempt)` decides which errors get another attempt. On abort, `retry` rejects
with `signal.reason` after any in-flight attempt or retry decision settles. It checks the signal
before `shouldRetry` and the retry limit, so an abort right after a failure wins. Give each fetch its own
deadline to abort a slow attempt: `fetch(url, { signal: AbortSignal.timeout(5000) })`.

## Strings and numbers

### Split and format strings

`words` in `atomic-fns/string` uses `Intl.Segmenter` with identifier rules. `camelCase`,
`pascalCase`, `snakeCase`, `kebabCase` and `startCase` build on those words. `capitalize`
title-cases the first code point and lowercases the rest, keeping separators.

```ts
import {
	camelCase,
	capitalize,
	kebabCase,
	startCase,
	words,
} from "atomic-fns/string";

words("invoiceID HTTPServer 11th IDs"); // ["invoice", "ID", "HTTP", "Server", "11th", "IDs"]
camelCase("HTTPServer error"); // "httpServerError"
kebabCase("invoiceID pending"); // "invoice-id-pending"
startCase("--invoice-paid--"); // "Invoice Paid"
capitalize("PENDING"); // "Pending"
```

`deburr` folds Latin accents, `slugify` makes URL slugs, and `truncate` cuts on grapheme boundaries
so a character stays with its combining marks.

```ts
import { slugify, truncate } from "atomic-fns/string";

slugify("Antoine de Saint-Exupéry"); // "antoine-de-saint-exupery"
truncate("Payment received for invoice 1042", { length: 24 }); // "Payment received for ..."
```

### Round and format numbers

`round`, `floor` and `ceil` in `atomic-fns/number` work on the printed decimal, so `1.005` rounds as
written. `clamp` limits a value, `inRange` checks a range, and `sum`, `sumPrecise` and `mean`
aggregate numbers. `sum` adds left to right in floating point, while `sumPrecise` adds exactly and
rounds once.

```ts
import {
	clamp,
	formatBytes,
	mean,
	round,
	sum,
	sumPrecise,
} from "atomic-fns/number";

round(1.005, 2); // 1.01
clamp(15, 0, 10); // 10
mean([120, 180, 240]); // 180
sum([1e20, 1, -1e20]); // 0
sumPrecise([1e20, 1, -1e20]); // 1
formatBytes(1536); // "1.54 kB"
formatBytes(1536, { binary: true }); // "1.5 KiB"
```

### Random values and samples

`random` and `randomInt` in `atomic-fns/random` draw numbers. `randomInt` samples an inclusive range
of safe integers by rejection sampling. Accepted draws are uniform when the source provides
independent, uniform draws in `[0, 1)` with at least 32 bits of precision. After 64 rejected
candidates it throws a `RangeError` instead of returning a biased value. `sample`,
`sampleSize` and `shuffle` draw from every collection shape. `sampleSize` chooses distinct
positions; `shuffle` returns a new array.

```ts
import { randomInt, sample, sampleSize, shuffle } from "atomic-fns/random";

randomInt(1, 6); // an integer from 1 to 6
sample({ primary: "email", backup: "sms" }); // 'email' or 'sms'
sampleSize(["Alex", "Sam", "Jo"], 2); // two names, such as ['Jo', 'Alex']
shuffle(new Set(["email", "sms", "push"])); // a new array in random order
randomInt(1, 6, { random: () => 0 }); // 1
```

Each helper takes `{ random }` to replace `Math.random`. The source must return numbers in `[0, 1)`.
For secrets, tokens or one-time codes, use `crypto.getRandomValues`.

For arrays and typed arrays, `sample` and small partial `sampleSize` calls read only the selected
positions unless an array hole triggers a full scan. `sampleSize` copies all values for full samples
or when `n >= 5 && n >= length / 2`. Sparse arrays may consume extra draws, so a seeded result can
differ from sampling their collected values. `sampleSize(xs, 0)` reads no values.

## Encoding

### Encode bytes and UTF-8 strings

`atomic-fns/encoding` uses the native `Uint8Array` methods for base64, base64url and hex.
The encoders use UTF-8 for strings and read only the bytes covered by a buffer or view.
The decoders return bytes and throw `SyntaxError` for malformed text. `fromBase64` skips ASCII
whitespace and accepts padded and unpadded input with either alphabet.

```ts
import { fromBase64, fromHex, toBase64, toHex } from "atomic-fns/encoding";

toBase64("hi"); // "aGk="
toBase64(new Uint8Array([251, 255]), {
	alphabet: "base64url",
	omitPadding: true,
}); // "-_8"
fromBase64("aGk="); // new Uint8Array([104, 105])
toHex(new Uint8Array([0, 255])); // "00ff"
fromHex("00ff"); // new Uint8Array([0, 255])
```

## DateTime

`DateTime` stores an immutable ISO date and time with literal years and 1-based months.

```ts
import { DateTime } from "atomic-fns/date";

const start = DateTime.parse("2024-08-31T09:30");
start.add({ months: 1 }).toISOString(); // "2024-09-30T09:30:00.000"
start.add({ months: 2 }).toISOString(); // "2024-10-31T09:30:00.000"
const utc = new DateTime({ year: 2024, month: 10, day: 31 }, { utc: true });
DateTime.compare(start, utc); // -1
```

Bare ISO strings, `-00:00` and unflagged constructors stay floating. `Z`, `+00:00`,
nonzero numeric offsets and `{ utc: true }` select UTC, with nonzero offsets
normalized to UTC. `getUTC*`, `getTime` and `toUTCString` throw `TypeError` on
floating values.

`with` and signed `add` preserve mode and clamp inherited month-end days once. `with`
rejects invalid explicit days, and `add` rejects mixed signs before carrying days and
clock units.

`DateTime.fromDate` copies valid `Date` instants into UTC, throws `RangeError` for an
invalid `Date` and `TypeError` for a non-`Date`. `toDate()` keeps UTC timestamps and
uses native local construction for floating values, including clock gaps and repeats,
unless passed `{ utc: true }`. Explicit UTC conversion outside `Date`'s range throws
`RangeError`. Local conversion of floating values near the time clip can return an
invalid `Date`.

`DateTime.compare` orders year through millisecond, then floating before UTC. `equals`
matches fields and mode, and `valueOf` throws `TypeError`. `toJSON` emits full ISO text
with milliseconds and `Z` only for UTC, which `DateTime.parse` restores.

## Decimal

`Decimal` is an immutable exact decimal number, with methods modeled on the TC39 Decimal draft.
Arithmetic uses methods instead of operators, so it doesn't round through a binary `Number`.
`Currency` pairs a `Decimal` amount with a currency code.

### Exact arithmetic

```ts
import { Decimal } from "atomic-fns/decimal";

const amount = new Decimal("0.1");
amount.add("0.2").toString(); // "0.3"
amount.add("0.2").equals("0.3"); // true
new Decimal("19.99").multiply(3).toString(); // "59.97"
new Decimal("7.5").remainder(2).toString(); // "1.5"
```

The constructor and operands take a `Decimal`, a decimal string such as `'-1.5'`, `'.5'` or
`'2e-3'`, a bigint, or a finite number. Numbers are converted through their shortest round-trip
string, so `new Decimal(0.1)` is exactly `0.1`. A malformed string or non-finite number throws
`RangeError`; any other type throws `TypeError`.

### Rounding

`divide` and `sqrt` round to `precision` significant digits, defaulting to 34 as the draft does.
`round` and `toFixed` take `digits` after the decimal point. `round` also accepts negative values to
round to tens, hundreds and so on. All four accept the `Intl.NumberFormat` rounding modes: `ceil`,
`floor`, `expand`, `trunc`, `halfCeil`, `halfFloor`, `halfExpand`, `halfTrunc` and `halfEven`. The
default is `halfEven`, except for `toFixed`, which uses `halfExpand`.

```ts
import { Decimal } from "atomic-fns/decimal";

new Decimal(1).divide(3).toString(); // "0.3333333333333333333333333333333333"
new Decimal("1e-30").divide(3, { precision: 3 }).toString(); // "0.000000000000000000000000000000333"
new Decimal(2).divide(3, { precision: 2, roundingMode: "trunc" }).toString(); // "0.66"
new Decimal("2.5").round().toString(); // "2"
new Decimal("2.5").round(0, "halfExpand").toString(); // "3"
new Decimal("1234").round(-2).toString(); // "1200"
new Decimal(2).sqrt({ precision: 5 }).toString(); // "1.4142"
```

Dividing by zero throws `RangeError`, as does a quotient too small for the exponent bound.

### Compare values

`compare` returns `-1`, `0` or `1`. `equals` ignores the written form. `lessThan`,
`lessThanOrEqual`, `greaterThan` and `greaterThanOrEqual` return booleans. Use `Decimal.compare` to
sort.

```ts
import { Decimal } from "atomic-fns/decimal";

["10", "9", "9.5"]
	.map((price) => new Decimal(price))
	.toSorted(Decimal.compare)
	.map(String);
// ["9", "9.5", "10"]
```

`valueOf` throws, so `<`, `+` and comparisons with a `Number` can't silently convert a `Decimal`.
Between two `Decimal` objects, `==` and `===` compare identity; use `equals` for value equality.
Template literals and `String()` work. In Node, Deno and Bun, `console.log` shows `Decimal { 1.5 }`
through `Symbol.for('nodejs.util.inspect.custom')`.

### Convert and format

```ts
import { Decimal } from "atomic-fns/decimal";

new Decimal("1.50").toString(); // "1.5"
new Decimal("1e100").toString(); // "1e+100"
new Decimal("1e5").toPlainString(); // "100000"
new Decimal("1.005").toFixed(2); // "1.01"
new Decimal("1234.5678").toLocaleString("de-DE"); // "1.234,568"
new Decimal("0.1").toNumber(); // 0.1
new Decimal("1.2e3").toBigInt(); // 1200n
JSON.stringify({ price: new Decimal("9.90") }); // '{"price":"9.9"}'
```

`toString` and `toJSON` switch to scientific notation when plain notation would pad more than 64
zeros. `toPlainString` always expands: `'1e10000'` becomes 10,001 characters. Prefer `toString` for
untrusted values. `toFixed` rounds ties half away from zero, as `Number.prototype.toFixed` does,
unless you pass a rounding mode.

### Bounds

A `Decimal` holds at most `Decimal.MAX_DIGITS` (10,000) significant digits. The exponent of its
integer coefficient must stay within `Decimal.MAX_EXPONENT` (10,000) in either direction. For
example, `'1.5e-10000'` is stored as `15e-10001`, which is out of range.

`divide` and `sqrt` accept `precision` up to `Decimal.MAX_DIGITS`. `round` and `toFixed` accept
`digits` up to `Decimal.MAX_PRECISION` (10,000). Inputs and results outside these bounds, as well as
strings longer than 30,032 characters, throw `RangeError`. Together, the bounds and length cap keep
parsing cost bounded and stop a short input such as `'1e1000000000'` from allocating without limit.
Operations still take more time as operands gain digits; limit untrusted list sizes before summing
them.

### `Currency`

A `Currency` holds an exact `amount` as a `Decimal` and a `currency` code. The constructor requires
three ASCII letters and uppercases them, without checking whether ISO 4217 lists the code.

```ts
import { Currency } from "atomic-fns/decimal";

const price = new Currency("19.99", "usd");
price.currency; // "USD"
price.multiply(3).format("en-US"); // "$59.97"
price.add(new Currency("0.01", "USD")).toString(); // "20 USD"
new Currency(10, "USD").divide(3).round().toString(); // "3.33 USD"
new Currency("1234.5", "JPY").round().toString(); // "1234 JPY"
```

`add`, `subtract`, `compare` and the relational methods take another `Currency` and throw
`RangeError` when codes differ; `equals` returns `false`. `multiply` and `divide` take a plain
factor.

`round()` uses the currency's ISO 4217 minor unit and half-even rounding, regardless of the digits
`Intl` displays. It throws `RangeError` for codes with no minor unit, such as `XAU`, or codes not
listed in ISO 4217. `round(digits)` accepts any code.

`format(locale?, options?)` and `toLocaleString` use `Intl.NumberFormat` in currency style. By
default, the amount keeps its own fraction digits, up to 20. Setting `maximumFractionDigits`, a
significant-digit option, a `roundingIncrement` other than 1, or a `notation` other than
`'standard'` lets those options control the displayed precision.

```ts
import { Currency } from "atomic-fns/decimal";

new Currency("0.125", "USD").format("en-US"); // "$0.125"
new Currency("0.125", "USD").format("en-US", { maximumFractionDigits: 2 }); // "$0.13"
new Currency(-5, "USD").format("en-US", { currencySign: "accounting" }); // "($5.00)"
new Currency(5, "USD").format("en-US", { currencyDisplay: "name" }); // "5.00 US dollars"
```

`toString` and `toJSON` return a string such as `'12.5 USD'`. In Node, Deno and Bun, `console.log`
shows `Currency { 12.5 USD }`. As with `Decimal`, `valueOf` throws.

## Contributing

[Start contributing](https://github.com/adrian2x/atomic-fns/blob/main/CONTRIBUTING.md). See the [security policy](https://github.com/adrian2x/atomic-fns/blob/main/SECURITY.md)
for private reports. Coding agents can [work on the repo](https://github.com/adrian2x/atomic-fns/blob/main/AGENTS.md)
or [find examples for using the library](https://raw.githubusercontent.com/adrian2x/atomic-fns/main/llms.txt).

## Development

```sh
npm ci --ignore-scripts
npm run check
```

`npm test` runs the unit tests. `npm run test:tooling` checks scripts, releases and README claims.

`check` runs Biome, type checking, unit tests with coverage (90% lines, statements and functions,
85% branches), tooling tests, the build, dist export checks, the `DateTime` host time zone
check, packed consumer runtime and type checks, `publint`, Are the Types Wrong? (`attw`),
`deno doc --lint`, rendered example coverage and a JSR dry run.

Develop on Node 26.15.0. CI runs the full check and runtime smoke tests on that version and the
latest Node 26 release. It checks the packed consumer with TypeScript 6.0.3 and 7.0.2. Required
smoke tests cover Deno 2.9.9, Bun 1.4.5 and their latest releases. Chromium, Firefox and WebKit
run the tests in pages and dedicated workers with and without cross-origin isolation.

## License

[Apache License 2.0](https://github.com/adrian2x/atomic-fns/blob/main/LICENSE)
