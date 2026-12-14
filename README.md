# `atomic-fns`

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

The package uses no Node APIs. It requires Node 26.15.0 or later, Deno 2.9.9 or later, or Bun 1.4.5
or later. Browser pages and workers target December 2026 Baseline Newly Available features,
including native byte codecs and `Float16Array`. Published types require TypeScript 7 or later.
The `1.x` line lives on the [`1.x` branch](https://github.com/adrian2x/atomic-fns/tree/1.x). See
[Upgrading from 2.x](https://github.com/adrian2x/atomic-fns/blob/main/docs/upgrade-3.md) for
breaking changes and migration steps.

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

`get`, `set`, `has` and `unset` in `atomic-fns/object` take dotted paths, bracket paths, literal
number or symbol keys, or arrays of keys. Numbers are converted to strings. Path arrays are
read by index up to their initial length, ignoring iterators. `set` changes the object and returns it.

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

`unset` returns `false` for a string's own indices and `length`, including when the string is
reached through an object path. A missing property on a primitive returns `true`.

### Pick, copy, merge and match

`pick` and `omit` take a single string path, a literal number or symbol key, or a list of paths.
They read lists by index up to their initial length and validate all paths before accessing the
object. `pickBy` and `omitBy` select properties by a predicate.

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

`omit` copies own enumerable string and symbol properties as own data properties. Arrays keep
their length and holes, including holes left by omitted elements. You can omit named or symbol
properties of arrays or paths within those properties.

Selected and copied keys can be absent, even when the input type declares them. Check for missing
entries before reading a result.

`merge` changes its target, merging plain objects and arrays by key. `defaults` fills missing
values, and `defaultsDeep` fills them recursively. Both read own enumerable string and symbol keys
from each source.

```ts
import { merge } from "atomic-fns/object";

merge({ alerts: [{ channel: "email" }] }, { alerts: [{ enabled: true }] });
// { alerts: [{ channel: "email", enabled: true }] }
```

`merge` copies `__proto__`, `constructor` and `prototype` as own data properties, and refuses to
replace an own `constructor` function with an object. `defaults` and `defaultsDeep` fill
`constructor` and `prototype` as own data properties, but skip `__proto__` unless the target has a
null prototype. `defaultsDeep` never descends into inherited values.

`cloneDeep` copies plain objects, arrays, `Map`, `Set`, `Date`, `RegExp`, typed arrays, `DataView`,
buffers and boxed primitives, preserving their prototypes and own enumerable symbol keys. Class
instances, functions, errors and promises are kept by reference.

`cloneDeep` copies typed arrays and `DataView` instances as fixed-length snapshots, even over
resizable or growable buffers. It preserves the view's offset and length when readable and within
the copied buffer's bounds. A required read of detached storage or an out-of-bounds `DataView` throws
`TypeError`.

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

`cloneDeep` preserves cycles and shared references. `merge` and `defaultsDeep` also preserve cycles,
but when a source plain object or array is shared, each key gets its own copy. Walking deeper than
1000 levels throws `RangeError`.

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
| `fromHex`                  | `Uint8Array.fromHex("00ff")`                      |
| `fromBase64`               | `Uint8Array.fromBase64("aGk=")`                   |
| `isNil`                    | `value == null`                                   |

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

Equality and hashing use only own enumerable indices in arrays and `arguments`. A hole,
an inherited index or a non-enumerable index is equivalent to `undefined` at that index.

A `Map` compares key membership and then values; a `Set` compares membership. Both match keys or
members with SameValueZero, so object keys and members match by identity. Other class instances also
compare by identity. Use `isEqualWith` to supply a comparison rule for those values.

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

`stableStringify` sorts object keys and calls `toJSON`, as `JSON.stringify` does. It allows
250,000 units of repeated expansion per call and throws `RangeError` beyond that. For a
cryptographic digest, use `digest`.

### Type checks

`atomic-fns/is` has the checks that take more than one native call. `isPlainObject` is also
available from `atomic-fns/object`.

```ts
import { isArrayLike, isError, isPlainObject } from "atomic-fns/is";

isPlainObject(Object.create(null)); // true
isArrayLike("invoice"); // true
isError(new TypeError("Invalid invoice")); // true, including errors from another realm
```

`isError` uses `Error.isError` when available. Its object-tag fallback can accept a spoofed error
tag and misses `DOMException`.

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

`SortedMap` is a copy-on-write B+ tree with subtree counts. Lookups, `at` and `rank` take O(log n).
Read-only range queries take O(log n + k) for `k` results, `updateRange` takes O(k log n) for `k`
visited entries in a nonempty range, and `removeRange` takes O(log n).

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

`clone` takes O(1) and shares nodes until a write copies the changed path. `updateRange` visits
live entries. It finds the first entry before starting the transaction. An exception during the
transaction rolls back its writes. `removeRange` runs
all comparisons before editing the tree. If a comparator mutates the map and returns, `removeRange`
throws `TypeError` and the comparator's writes remain. Comparators must be pure. `SortedMap`
rejects non-finite comparator results. Insertion checks that each key compares equal to itself.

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

`FrozenSet` is a `Set` whose `add`, `delete` and `clear` methods throw `TypeError`. For arrays
using a built-in array iterator from any realm, it reads own enumerable indices and adds
`undefined` at the first hole. Arrays with a custom iterator follow that iterator.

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

`debounce` takes `leading`, `trailing`, `maxWait` and `signal`. `throttle` takes `leading` and
`trailing`, both on by default, plus `signal`. It runs at the start of a window and once at the end
if more calls arrived. Both return functions with `cancel`, `flush` and `pending`. Aborting `signal`
drops pending calls and disables the wrapper permanently.

Both measure idle windows with `performance.now()` and don't hold a timer for them when `wait > 0`.
Pending trailing calls use timers, and `wait === 0` keeps a timer until the next macrotask. A
trailing-only debounce with `wait === 0` and `maxWait === 0` keeps its first timer.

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
`jitter` is on by default and scales each delay by a random factor from 0.5 up to 1.
Floating-point rounding can yield the unscaled delay. Setup failures reject the returned promise.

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
with `signal.reason` after any in-flight attempt or retry decision settles. Give each fetch its own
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
written. `clamp` limits a value, `inRange` checks a range, and `sum` and `mean` aggregate numbers.

```ts
import { clamp, formatBytes, mean, round } from "atomic-fns/number";

round(1.005, 2); // 1.01
clamp(15, 0, 10); // 10
mean([120, 180, 240]); // 180
formatBytes(1536); // "1.54 kB"
formatBytes(1536, { binary: true }); // "1.5 KiB"
```

### Random values and samples

`random` and `randomInt` in `atomic-fns/random` draw numbers. `randomInt` samples an inclusive range
of safe integers by rejection sampling. Accepted draws are uniform when the source provides
independent, uniform draws in `[0, 1)` with at least 32 bits of precision. An integer or index
draw throws `RangeError` after 64 consecutive rejected candidates. `sample`, `sampleSize` and
`shuffle` draw from every collection shape. `sampleSize` chooses distinct positions and `shuffle`
returns a new array.

```ts
import { randomInt, sample, sampleSize, shuffle } from "atomic-fns/random";

randomInt(1, 6); // an integer from 1 to 6
sample({ primary: "email", backup: "sms" }); // 'email' or 'sms'
sampleSize(["Alex", "Sam", "Jo"], 2); // two names, such as ['Jo', 'Alex']
shuffle(new Set(["email", "sms", "push"])); // a new array in random order
randomInt(1, 6, { random: () => 0 }); // 1
```

Each helper takes `{ random }` to replace `Math.random`. The source must return numbers in `[0, 1)`.
For secrets, tokens or one-time codes, use `nanoid` from `atomic-fns/id` or `crypto.getRandomValues`.

For arrays and typed arrays, `sample` and partial `sampleSize` calls draw positions before reading
the selected values. A missing position triggers a full scan and can run getters again or consume
extra draws. Full samples collect all values before drawing. `sampleSize(xs, 0)` reads no values.

Strings and generic finite iterables use reservoir sampling. `sample` retains one value and
`sampleSize` retains up to `n`, at the cost of more draws on long streams. Records and recognized
maps and sets still collect their values before drawing.

## IDs and encoding

### Generate IDs

`uniqueId` in `atomic-fns/id` returns the next decimal string from a realm-wide counter, starting at
`'1'`. It takes no prefix and ignores arguments passed at runtime, like `crypto.randomUUID`. Add a
prefix with a template string.

```ts
import { nanoid, uniqueId, uuid, uuidv7 } from "atomic-fns/id";

const userId = `user_${uniqueId()}`;
uuid(); // a random v4 UUID
nanoid(); // 21 URL-safe characters
const first = uuidv7();
const second = uuidv7();
first < second; // true
```

`uuidv7` preserves creation order within one module instance, even when the clock moves backward.
It advances the timestamp by one millisecond when the sequence fills. A timestamp above the
48-bit limit of `2 ** 48 - 1` milliseconds throws `RangeError` before updating the ordering state.

`uuid` uses `crypto.randomUUID` when available and falls back to `crypto.getRandomValues` in
insecure contexts. The UUID helpers throw `TypeError` when the required Web Crypto API is missing.

### Encode bytes and UTF-8 strings

`atomic-fns/encoding` provides base64, base64url and hex encoders. They accept buffers, views and
UTF-8 strings. Both helpers use native `Uint8Array` encoders. For native decoding, let TypeScript
infer the options to `Uint8Array.fromBase64` or derive their type with
`Parameters<typeof Uint8Array.fromBase64>[1]`.

```ts
import { toBase64, toHex } from "atomic-fns/encoding";

toBase64("hi"); // "aGk="
toBase64(new Uint8Array([251, 255]), {
	alphabet: "base64url",
	omitPadding: true,
}); // "-_8"
toHex(new Uint8Array([0, 255])); // "00ff"
```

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

`format(locale, options)` and `toLocaleString` use `Intl.NumberFormat` in currency style. By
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

## Development

```sh
npm ci --ignore-scripts
npm run check
```

`check` runs Biome, type checking, coverage tests (90% lines, statements and functions; 85%
branches), the build, dist export checks, packed consumer runtime and type checks, `publint`, Are
the Types Wrong? (`attw`), `deno doc --lint`, rendered example coverage and a JSR dry run.

Develop on Node 26.15.0. CI runs the full check and smoke fixture on Node 26.15.0 and the latest
Node 26 release. TypeScript 7.0.2 checks the packed declarations in NodeNext and Bundler modes. The
smoke fixture also gates Deno 2.9.9, Bun 1.4.5, their latest releases, and Chromium, Firefox and
WebKit pages and dedicated workers.

## License

[Apache License 2.0](https://github.com/adrian2x/atomic-fns/blob/main/LICENSE)
