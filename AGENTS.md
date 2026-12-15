# Contributing to atomic-fns as an agent

## Setup and fast checks

Follow `CONTRIBUTING.md` for scope, setup and checks.
Follow the [AI assistance policy](CONTRIBUTING.md#ai-assistance).

```sh
npm run lint
npm run typecheck
```

## Source and public exports

- Implement helpers in `src/<area>/`. Keep shared internals in `src/internal/`
  and out of public exports.
- Export a public helper from its area index. For example,
  [src/array/index.ts](src/array/index.ts) exports `zip` from
  [list.ts](src/array/list.ts). [src/index.ts](src/index.ts) re-exports
  the area, so both `atomic-fns/array` and `atomic-fns` expose `zip`.
- For a new area, re-export its index from the root and add matching subpaths
  to [package.json](package.json) for npm and [deno.json](deno.json) for JSR.

## API and runtime rules

Read [docs/design.md](docs/design.md#rules) before changing an API.
See `engines` in [package.json](package.json) for supported server runtimes
and the [README](README.md#install-and-import) for browser support.
Call native APIs directly without feature detection. If any supported
runtime lacks an API, ship our own implementation for all runtimes
and match native behavior.
Keep library code free of runtime dependencies and `node:*` imports.

Follow platform semantics for callbacks, ordering and errors. Use
SameValueZero for membership checks.

## Tests and examples

Give each public export a JSDoc example. Verify its output in a test.
Run `npm run docs:lint` to check documentation and example coverage.

## Releases

Leave version bumps and releases to the maintainer. Never publish packages,
create tags or edit `CHANGELOG.md`.
