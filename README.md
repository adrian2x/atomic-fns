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
import { countBy } from "atomic-fns";
import { SortedMap } from "atomic-fns/collections";
import { Decimal } from "atomic-fns/decimal";
```

Every export is available from both the root and its area subpath. The [API
design](https://github.com/adrian2x/atomic-fns/blob/main/docs/design.md) covers the full API and its
rules.

The package uses no Node APIs. It requires Node 26.15.0 or later, Deno 2.9.9 or later, or Bun 1.4.5
or later. Browser pages and workers target December 2026 Baseline Newly Available features.
Published types require TypeScript 7 or later. The `1.x` line lives on the
[`1.x` branch](https://github.com/adrian2x/atomic-fns/tree/1.x).

## Collections and objects

### Collection helpers

`countBy`, `orderBy`, `minBy` and `maxBy` in `atomic-fns/collections` work on arrays, typed arrays,
strings, maps, sets, other iterables and objects. Callbacks receive `(value, key, collection)`.

The keys depend on the collection: indices for arrays and typed arrays, positions for strings and
other iterables, map keys for a `Map`, members for a `Set`, and own enumerable string keys for other
objects. The helpers skip array holes, read strings by code point, and treat `null`, `undefined` and
other primitives as empty.

```ts
import { countBy, orderBy } from "atomic-fns/collections";

const tickets = [
	{ id: 1042, status: "open" },
	{ id: 1043, status: "closed" },
	{ id: 1044, status: "open" },
];
countBy(tickets, (ticket) => ticket.status); // { open: 2, closed: 1 }

const users = [
	{ name: "Sam", age: 32 },
	{ name: "Alex", age: 40 },
	{ name: "Alex", age: 28 },
];
orderBy(users, [(user) => user.name, (user) => user.age]);
// [{ name: "Alex", age: 28 }, { name: "Alex", age: 40 }, { name: "Sam", age: 32 }]
```

`countBy` counts each key in one pass and returns an object with a null prototype. `orderBy`
sorts stably by one or more projections, each ascending or descending. `minBy` and `maxBy`
return the first value with the smallest or largest key. They skip nullish keys and return
`undefined` if no key remains.

Ordering helpers compare numbers and bigints exactly across the two types and strings by UTF-16
code units. `orderBy` puts nullish keys last in either direction. A `NaN` key throws `RangeError`
even for a single row. An unsupported key or a mix of string and numeric keys in one projection
throws `TypeError`.

Every callback is a function. Replace lodash's `'name'` shorthand with `(user) => user.name`, and
`{ active: true }` with `(user) => isMatch(user, { active: true })` from `atomic-fns/object`.

#### Native replacements for removed collection helpers

For optional inputs, handle `xs == null` as empty before reading properties or iterating.
That gives `0` for `size` and `true` for `isEmpty`. The grouping and indexing examples below
assume an iterable of values. For records use `Object.values(record)` and for maps use
`map.values()`. If the callback needs keys, unpack entries before calling it, as in
`Object.entries(record).map(([k, v]) => fn(v, k, record))` or
`Array.from(map.entries(), ([k, v]) => fn(v, k, map))`.

- For `keys`, `values` and `entries`, use `Object.keys`, `Object.values` and `Object.entries` on
  records. Arrays, typed arrays, maps and sets have corresponding methods. Use `Array.from` to
  collect their iterators. Array iterators include holes, and `Set` entries are `[value, value]`.
  For strings and other iterables, `Array.from(xs)` collects values and
  `Array.from(xs, (value, index) => [index, value])` attaches numeric positions.
- For `size` and `isEmpty`, use `length` on arrays and typed arrays, `size` on maps and sets, and
  `Object.keys(obj).length` on records. Use `Array.from(xs).length` to count string code points
  or consume another iterable and count its items. Compare the count to zero for `isEmpty`.
  Replace `includes` with the receiver method for arrays, typed arrays and strings, or
  `set.has(value)` for sets. Search records with `Object.values(obj).includes(value)` and
  iterables with `Iterator.from(xs).some(...)` and your chosen equality. Use `map.values()`
  for a map value search and `map.has(key)` for a map key search.
- For `every`, `filter`, `find`, `findLast`, `flatMap`, `forEach`, `map`, `reduce`, `reduceRight`
  and `some`, call the corresponding Array or Iterator method. Use `Object.values(obj)` for
  record values or `Object.entries(obj)` to pass both the key and value to your callback.
  For a map, choose `map.values()` or `map.entries()`. Materialize iterables with `Array.from`
  before calling `findLast` or `reduceRight`, or to use `flatMap` on a typed array.
  Replace `CollectionReducer` with the native `reduce` callback signature.
- Replace `reject` with `filter((value) => !predicate(value))`. For `forEachRight`, use a
  descending loop or `Array.from(xs).toReversed().forEach(...)` on the chosen iterable.
- Replace `groupBy` with `Object.groupBy` for property keys or `Map.groupBy` for arbitrary keys.
  For `partition`, call `Map.groupBy(xs, (x) => Boolean(predicate(x)))`, then read the `true` and
  `false` buckets with `?? []` defaults. For `keyBy`, build `Array.from(xs, (x) => [key(x), x])`
  and pass it to `Object.fromEntries` or `new Map`. Both keep the last value per key.
- Replace `sortBy` with `toSorted` and a comparator, or use `orderBy` for multiple projected keys.
  For `sumBy` and `meanBy`, collect values into an array `values` and compute `values.map(project)`.
  Sum the projected numbers with `Math.sumPrecise` where available, including Deno 2.9.9, or
  use a left-to-right addition loop on Node 26.15. Average them with `mean` from `atomic-fns/number`.
- Replace `bisect` with `bisectRight`. For `insort`, use `array.splice(bisectRight(array, x), 0, x)`
  to insert after ties. For `insortLeft`, use `array.splice(bisectLeft(array, x), 0, x)` to insert
  before ties. `splice` mutates `array` and returns the removed elements. Pass your comparator
  as the third argument to `bisectRight` or `bisectLeft` for a custom order.

### Read and write object paths

`get`, `set`, `has` and `unset` in `atomic-fns/object` take dotted paths, bracket paths, a literal
number or symbol key, or a readonly array of literal keys. Numbers become strings through `String`,
including `-0` becoming `"0"`, and symbol keys keep their identity. Arrays are read by index up to
their initial length, ignoring their iterators. `set` changes the object and returns it.

```ts
import { get, has, set, unset } from "atomic-fns/object";

const settings = { alerts: [{ channel: "email" }], "log.level": "info" };
get(settings, "alerts[0].channel"); // "email"
get(settings, "['log.level']"); // "info"
get({ 1: "one" }, 1); // "one"
const tag = Symbol("tag");
get({ [tag]: "value" }, tag); // "value"
const path = ["alerts", 0, "channel"] as const;
get(settings, path); // "email"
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
reached through an object path. An ordinary missing property on a primitive returns `true`. To
remove part of a string, replace the string with an edited copy.

### Pick, copy, merge and match

`pick` and `omit` take one string path, number or symbol key, or a readonly list of paths, and keep
or remove them. A segmented path goes inside that list, as in `[["list", 0, "id"]]`.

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
their length even when a path requests `"length"`. They keep holes, including holes left by omitted
elements. List named or symbol array properties explicitly to omit them, or use a nested path to
omit a field within one of those properties.

`pick` and `omit` type copied properties as optional because they can be missing. Known flat
paths narrow the result of `pick` to the possible keys. A single flat path or a fixed readonly list
of flat paths lets `omit` exclude known keys from the result type. Mutable and dynamic path lists
can leave any key in place. Check nested properties at each level when a path can reach them.
Deep selections expose partially copied records and arrays as readonly because they can share
values with the source. Make a separate copy before writing to them.
Declared keys such as `constructor` can expose inherited values when their own property is
absent. For an arbitrary key into a string-indexed result, use `Object.hasOwn` to check for a
copied property before reading it.

`merge` changes its target, merging plain objects and arrays by key. `defaultsDeep` fills missing
values recursively. Both capture each source's own enumerable keys before reading values and
visit string keys before symbol keys.

```ts
import { merge } from "atomic-fns/object";

merge({ alerts: [{ channel: "email" }] }, { alerts: [{ enabled: true }] });
// { alerts: [{ channel: "email", enabled: true }] }
```

`merge` copies `__proto__`, `constructor` and `prototype` as own data properties, and refuses to
replace an own `constructor` function with an object. `defaultsDeep` fills `constructor` and
`prototype` as own data properties, but skips `__proto__` unless the target has a null prototype,
and never descends into inherited values.

`cloneDeep` copies plain objects, arrays, `Map`, `Set`, `Date`, `RegExp`, typed arrays, `DataView`,
buffers and boxed primitives, preserving their prototypes and own enumerable symbol keys. Class
instances, functions, errors and promises are kept by reference.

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

`cloneDeep` preserves cycles and shared references. `merge` and `defaultsDeep` also preserve cycles,
but when a source plain object or array is shared, each key gets its own copy. Walking deeper than
1000 levels throws `RangeError`.

`isMatch` checks a partial shape. `flattenObject` flattens nested objects into single-level objects.

```ts
import { isMatch } from "atomic-fns/object";

const users = [
	{ name: "Alex", address: { city: "Oslo" } },
	{ name: "Sam", address: { city: "Bergen" } },
];
users.filter((user) => isMatch(user, { address: { city: "Oslo" } }));
// [{ name: "Alex", address: { city: "Oslo" } }]
```

### Arrays

`chunk` in `atomic-fns/array` splits an array into consecutive batches, including any shorter
final batch.

```ts
import { chunk } from "atomic-fns/array";

chunk(["inv-1042", "inv-1043", "inv-1044"], 2); // [["inv-1042", "inv-1043"], ["inv-1044"]]
```

`differenceBy`, `intersectionBy` and `xorBy` compare projected keys with SameValueZero.
`uniqWith` and `differenceWith` take an equality function. The results keep the first
representative of each group that qualifies. `xorBy` keeps keys that appear in exactly one input.

```ts
import { differenceBy } from "atomic-fns/array";

differenceBy([{ id: 1042 }, { id: 1043 }], [{ id: 1042 }], (row) => row.id);
// [{ id: 1043 }]
```

For `zip` or `unzip`, use `Iterator.zip` in longest mode on Deno 2.9.9, or use `Array.from`
to build rows by index up to the longest input. For `range`, use a loop with explicit bounds
and step.
For `takeWhile` and `dropWhile` with a pure predicate, find the first failing index and slice
before or from it, using the array length when all elements pass. If the predicate changes the
input, save each value as you visit it. On sparse arrays, test only own enumerable indices if
you need the old boundary. Native `slice` also copies inherited and non-enumerable indices.
For `remove`, use `filter` for a new array or split the values into kept and removed groups.

Use the corresponding `Set` methods for `difference`, `intersection` and `union`, and
`symmetricDifference` for two-input `xor`. Spread the resulting set to get an array. Native
`intersection` can follow the smaller set's order. For `xor` with more than two inputs,
count each value once per input and keep values with count one.
For `uniqBy` and `unionBy`, iterate the inputs in order and store the first value per key
in a `Map` with a `has` check before `set`, then collect its values.

For jobs one native call already handles:

| Job                        | Use                                               |
| -------------------------- | ------------------------------------------------- |
| `uniq`                     | `[...new Set(xs)]`                                |
| `compact`                  | `xs.filter(Boolean)`                              |
| `without`                  | `xs.filter((x) => x !== y)`                       |
| `flatten`                  | `xs.flat()`                                       |
| `insert`                   | `xs.toSpliced(i, 0, x)`                           |
| `times`                    | `Array.from({ length: n }, (_, i) => fn(i))`      |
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
import { hash, hashString, stableStringify } from "atomic-fns/hash";

hash({ page: 1, sort: "date" }) === hash({ sort: "date", page: 1 }); // true
hashString("a"); // 3826002220
stableStringify({ page: 1, filter: "paid" }); // '{"filter":"paid","page":1}'
```

`stableStringify` sorts object keys and calls `toJSON`, as `JSON.stringify` does. For a
cryptographic digest, use `crypto.subtle.digest`.

### Type checks

`isPlainObject` from `atomic-fns/object` recognizes object literals and null-prototype records,
including records from another realm.

```ts
import { isPlainObject } from "atomic-fns/object";

isPlainObject(Object.create(null)); // true
```

When upgrading from 2.x, move `isPlainObject` imports from `atomic-fns/is` to
`atomic-fns/object` or the root. Replace `isNil(value)` with `value == null` and `isError(value)`
with `Error.isError(value)` where available. Replace `isArrayLike(value)` with
`Array.isArray(value)` if you need arrays. For the old length check, accept strings and reject
null, undefined and other non-objects, including functions. For objects with a `length` property,
read it once and check that it is a non-negative safe integer.

## Sorted collections and other data structures

The data structures in `atomic-fns/collections` use `Map` and `Set` names where the concepts match:
`get`, `set`, `has`, `delete`, `clear`, `size`, `keys`, `values`, `entries`,
`forEach(callback(value, key, collection))` and `[Symbol.iterator]`. `Deque` uses array names:
`push`, `pop`, `shift`, `unshift`, `at`, `set(index, value)` and `includes`.

Sorted structures and binary search functions take an optional comparator `(a, b) => number`. By default,
numbers and bigints compare exactly by value, and strings by UTF-16 code units, as `<` does. `NaN`
throws `RangeError`; mixed strings and numbers, `null`, `undefined` and other values throw
`TypeError` asking for a comparator. Values the comparator treats as equal count as the same key.

### Ordered maps and sets

`SortedMap` is a copy-on-write B+ tree with subtree counts. Lookups, `at` and `rank` take O(log n);
read-only range queries take O(log n + k). `updateRange` and `removeRange` take O(k log n) for
`k` entries in a nonempty range.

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

`clone` takes O(1) and shares nodes until a write copies the changed path. `updateRange` and
`removeRange` are atomic: if a callback or comparator throws, the map stays unchanged. Before making
changes, the map rejects any non-finite comparator result, as well as a nonzero result when
comparing a key against itself.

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
using a built-in array values iterator from any realm, it reads own enumerable indices and adds
`undefined` at the first hole. Arrays with a custom iterator follow that iterator.

```ts
import { FrozenSet } from "atomic-fns/collections";

const roles = new FrozenSet(["admin", "editor"]);
roles.has("editor"); // true
```

### Binary search

`bisectLeft` and `bisectRight` find insertion positions before or after equal values.

```ts
import { binarySearch, bisectLeft, bisectRight } from "atomic-fns/collections";

bisectLeft([1, 2, 2, 3], 2); // 1
bisectRight([1, 2, 2, 3], 2); // 3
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
return functions with `cancel`, `flush` and `pending`.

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

Replace `curry` with explicit parameter closures or `bind` for leading arguments. Use nested
calls for `flow` and `compose`, or `reduce` and `reduceRight` respectively for a list of compatible
stages. Keep an initialization flag and result in local state for `once`. Use explicit signatures
or `Parameters` and `ReturnType` in place of `Curried` and `LooseFunction`.

### Retry work

`retry` makes the first attempt plus up to `retries` more. Its backoff starts at `minDelay` (100 ms
by default), then multiplies by `factor` (2) up to `maxDelay` (10 s, or `minDelay` if larger).
`jitter` is on by default and scales each delay by a random factor from 0.5 up to 1.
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
with `signal.reason` after any in-flight attempt or retry decision settles. Give each fetch its own
deadline to abort a slow attempt: `fetch(url, { signal: AbortSignal.timeout(5000) })`.

On Node, replace `sleep(ms, { signal })` with `setTimeout(ms, undefined, { signal })` from
`node:timers/promises`. On abort, Node rejects with an `AbortError` whose `cause` is the signal's
reason. Elsewhere, wrap a timer in a promise and clear the timer on abort.

Replace `timeout` with `AbortSignal.timeout(ms)` for work that accepts a signal. To support caller
cancellation too, pass `AbortSignal.any([signal, AbortSignal.timeout(ms)])`. A deadline signal alone
doesn't keep Node running. To stop waiting for an existing promise, race it against a promise that
rejects on a regular `setTimeout` or on caller abort. Check for prior abort and reject with
`signal.reason` on cancellation. Clear the timer and remove the listener in `finally`. The original
work can continue. Use the timer or operation's options in place of `SleepOptions` and `TimeoutOptions`.

## Strings and numbers

### Convert and format strings

`atomic-fns/string` exports the case converters `camelCase`, `pascalCase`, `snakeCase`, `kebabCase`
and `startCase`, plus `deburr` and `slugify`. The case converters split identifiers at separators,
shifts in case and letter-digit changes, keep whole ordinals (`11th`) and plural acronyms (`IDs`),
keep emoji and keycaps whole, and drop apostrophes. `deburr` folds Latin accents, and `slugify`
makes URL slugs with the `lower` option in `SlugifyOptions`.

```ts
import {
	camelCase,
	kebabCase,
	pascalCase,
	slugify,
	snakeCase,
	startCase,
} from "atomic-fns/string";

camelCase("HTTPServer error"); // "httpServerError"
pascalCase("equipment class name"); // "EquipmentClassName"
snakeCase("XMLHttpRequest"); // "xml_http_request"
kebabCase("invoiceID pending"); // "invoice-id-pending"
startCase("--invoice-paid--"); // "Invoice Paid"
slugify("Antoine de Saint-Exupéry"); // "antoine-de-saint-exupery"
```

For `words`, use `Intl.Segmenter` with `granularity: "word"` and keep segments where `isWordLike`
is true. Locale word boundaries differ from identifier rules. For regex patterns, add the `g`
flag if absent and use `text.match(pattern) ?? []` to collect whole matches.

For `capitalize`, take the original first code point with `const [first = ""] = text`. Use
`first.toUpperCase() + text.toLowerCase().slice(first.toLowerCase().length)` to preserve context
such as the final sigma in `ΟΣ`. Uppercase and Unicode titlecase can differ.

For `truncate` and `TruncateOptions`, use local `length` and `omission` values. Throw `RangeError`
unless `length` is a non-negative safe integer. Count graphemes with `Intl.Segmenter` and leave text
intact when it fits. Otherwise reserve space for the omission, take as many whole graphemes as
fit and append the omission.

### Average numbers and format byte counts

`mean` in `atomic-fns/number` averages an iterable in one pass. It accumulates exact binary values and
rounds after division, so finite inputs whose sum would overflow still produce a finite mean. An
empty iterable returns `NaN`.

`formatBytes` formats a byte count with SI decimal units (powers of 1000) by default, or binary IEC
units (powers of 1024) when `binary` is true. Pass an optional `locale` for `Intl.NumberFormat`.

```ts
import { formatBytes, mean } from "atomic-fns/number";

mean([120, 180, 240]); // 180
formatBytes(1536); // "1.54 kB"
formatBytes(1536, { binary: true }); // "1.5 KiB"
```

#### Migrate from 2.x

`clamp`, `inRange`, `sum`, `round`, `ceil` and `floor` are removed. Replace `clamp(x, lo, hi)` with
`Math.min(hi, Math.max(lo, x))`, and validate the bounds explicitly if needed. Replace
`inRange(x, lo, hi)` with `lo <= x && x < hi`. For one-bound calls, use `0` as the other
bound. Normalize reversed bounds with `Math.min` and `Math.max` if needed.

Replace `sum(xs)` with a left-to-right addition loop to retain the old arithmetic. To keep the
old validation, throw `TypeError` whenever `typeof value !== "number"`, including at holes. Use
`Math.sumPrecise(xs)` where available for a correctly rounded total. Node 26.15.0 only exposes
it with `--js-sum-precise`. For integral rounding, use `Math.round`, `Math.ceil`
and `Math.floor`. For finite decimal rounding, use
`new Decimal(x).round(digits, "halfCeil").toNumber()` with `Decimal` from `atomic-fns/decimal`.
Use `"ceil"` or `"floor"` to match `ceil` and `floor`. `Decimal.round` accepts integer precision
from -10000 to 10000. Clamp more extreme safe integers to that range for finite number inputs.

The native `Math` methods coerce numeric strings. When the sign of zero matters, normalize
`-0` with `result || 0` for results already known to be finite.

### Random samples

`sample`, `sampleSize` and `shuffle` in `atomic-fns/random` draw from every collection shape.
`sampleSize` chooses distinct positions and `shuffle` returns a new array.

```ts
import { sample, sampleSize, shuffle } from "atomic-fns/random";

sample({ primary: "email", backup: "sms" }); // 'email' or 'sms'
sampleSize(["Alex", "Sam", "Jo"], 2); // two names, such as ['Jo', 'Alex']
shuffle(new Set(["email", "sms", "push"])); // a new array in random order
sample(["email", "sms"], { random: () => 0 }); // "email"
```

Each helper takes `RandomOptions`, with `{ random }` to replace `Math.random`. The source must
return numbers in `[0, 1)`.
For secrets, tokens or one-time codes, use `nanoid` from `atomic-fns/id` or `crypto.getRandomValues`.

For arrays and typed arrays, `sample` and partial `sampleSize` calls draw positions before reading
their selected values. A missing position triggers a full scan and a fresh draw, which can run
getters again or consume extra draws. Full `sampleSize` calls collect all values before drawing,
and `sampleSize(xs, 0)` reads no values. An index draw throws `RangeError` after 64 consecutive
rejected candidates.

#### Native replacements for random numbers

Replace the floating form of `random` with `Math.random()` for a fraction in `[0, 1)`.
For finite bounds, draw `r` and interpolate with `lo * (1 - r) + hi * r`. If you need the
old exclusive upper bound after rounding, return `lo` when the result falls outside `[lo, hi)`.
Call your own source in place of `Math.random()` for seeded or custom draws.

On Node, replace `randomInt(lo, hi)` and the integer form of `random` with `randomInt(lo, hi + 1)`
from `node:crypto`. Its upper bound is exclusive, so a die roll uses `randomInt(1, 7)`.
For the old `random()` coin flip use `randomInt(0, 2)`. For `random(hi)` with a safe integer
upper bound use `randomInt(0, hi + 1)`. For a fractional upper bound interpolate from zero.
Both `lo` and `hi + 1` must be safe integers and the span `hi + 1 - lo` must be less than `2 ** 48`.
For larger bounds (including `hi === Number.MAX_SAFE_INTEGER`), a seeded source or a runtime
without that API, use rejection sampling over bits from your source or `crypto.getRandomValues()`.
For spans above `Number.MAX_SAFE_INTEGER`, compute the span, offset and final sum with bigint
and convert only the result to number. Replace `RandomNumberOptions` by choosing an integer
or floating-point draw explicitly and passing any custom source directly to your code.

## IDs

`nanoid` in `atomic-fns/id` draws a random ID from a URL-safe alphabet by default. You can
choose the length and alphabet.

```ts
import { nanoid } from "atomic-fns/id";

nanoid(); // 21 URL-safe characters
nanoid(8, "0123456789"); // 8 digits
```

When upgrading from 2.x, replace `uniqueId()` with a counter in the scope that owns the IDs.

```ts
let nextUserId = 0n;
const userId = `user_${++nextUserId}`;
```

Replace `uuid()` with `crypto.randomUUID()`, which requires a secure browser context. If you
need a v4 UUID in an insecure context, use an implementation backed by `crypto.getRandomValues()`.

Replace `uuidv7()` with `randomUUIDv7()` from `node:crypto` on Node. Keep a separate sequence
if you need strict creation order within a millisecond or across clock rollback.

```ts
import { randomUUIDv7 } from "node:crypto";

const eventId = randomUUIDv7();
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

`check` runs Biome, type checking, tests with a coverage report, the build, dist export checks,
packed consumer runtime and type checks, `publint`, Are
the Types Wrong? (`attw`), `deno doc --lint`, rendered example coverage and a JSR dry run.

Develop on Node 26.15.0. CI runs the full check and smoke fixture on Node 26.15.0 and the latest
Node 26 release. TypeScript 7.0.2 checks the packed declarations in NodeNext and Bundler modes. The
smoke fixture also gates Deno 2.9.9, Bun 1.4.5, their latest releases, and Chromium, Firefox and
WebKit pages and dedicated workers.

## License

[Apache License 2.0](https://github.com/adrian2x/atomic-fns/blob/main/LICENSE)
