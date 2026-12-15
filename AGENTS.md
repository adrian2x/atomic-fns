# Contributing to atomic-fns as an agent

## Setup and fast checks

Use the Node version in [.nvmrc](.nvmrc). From the repository root, install
dependencies and run the spec closest to the change. For array helpers, run

```sh
npm ci --ignore-scripts
npm test -- tests/array.spec.ts
npm run lint
npm run typecheck
```

## Source and public exports

- Implement helpers in `src/<area>/`. Keep shared internals in `src/internal/`
  and out of public exports. Look in `tests/` for the matching specs.
- Export a public helper from its area index. For example,
  [src/array/index.ts](src/array/index.ts) exports `zip` from
  [list.ts](src/array/list.ts). [src/index.ts](src/index.ts) re-exports
  the area, so both `atomic-fns/array` and `atomic-fns` expose `zip`.
- For a new area, re-export its index from the root and add matching subpaths
  to [package.json](package.json) for npm and [deno.json](deno.json) for JSR.

## API and runtime rules

Read [docs/design.md](docs/design.md#rules) before changing an API. The
supported runtimes are the minimums in `package.json` engines. Assume their
APIs exist and call them directly: no feature detection, fallbacks or
polyfills. When a supported runtime lacks a native API, ship one
implementation of our own that behaves like the native where it exists.
Keep library code free of runtime dependencies and `node:*` imports.

Follow platform semantics for callbacks, ordering and errors. Use
SameValueZero for membership checks. Preserve the safeguards for hostile
input described in the design rules.

## Tests and examples

Reproduce bugs through the public API first. Add a regression test that
fails before the fix and passes afterward. For related cases, use the
smallest table of inputs and expected results that distinguishes each
behavior. Avoid duplicate rows and assertions about implementation details.

Give each public export a JSDoc example. Verify its output in a test.
Run `npm run docs:lint` to check documentation and example coverage.

## Verification and pull requests

Run `npm run check` before requesting review. For export or type changes,
confirm the built exports and packed consumer checks pass. Report commands,
results and any failed or skipped checks with reasons.

Keep each PR focused. Get agreement in an issue before adding exports,
changing expected behavior or starting a broad refactor. Follow the
[AI assistance policy](CONTRIBUTING.md#ai-assistance). Include the tools
used, their role and verification in the PR template. A human must review
the entire diff and take responsibility for the PR.

## Releases

Leave version bumps and releases to the maintainer. Never publish packages,
create tags or edit `CHANGELOG.md`.
