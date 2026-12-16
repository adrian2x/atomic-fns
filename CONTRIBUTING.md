# Contributing to atomic-fns

Open a pull request directly for a typo, a clearer example or a fix that
restores documented behavior.

For a new export, behavior change or broad refactor,
[open an issue](https://github.com/adrian2x/atomic-fns/issues/new/choose)
and agree on scope with the maintainer first. See the [design rules](docs/design.md#rules).

Report suspected vulnerabilities [privately](SECURITY.md).

For questions about using the library, ask in
[Q&A](https://github.com/adrian2x/atomic-fns/discussions/categories/q-a). To
explore an idea before proposing it, start a thread in
[Ideas](https://github.com/adrian2x/atomic-fns/discussions/categories/ideas).

## Run a focused test

Use the Node version in [.nvmrc](.nvmrc). Run the [array tests](tests/array.spec.ts).

```sh
npm ci --ignore-scripts
npm test -- tests/array.spec.ts
```

For other unit tests, substitute the relevant spec in [tests/](tests/).
For scripts, release checks and README checks, use `npm run test:tooling`.

## Before review

Follow [AGENTS.md](AGENTS.md).

```sh
npm run check
```

## AI assistance

A human must take responsibility for every PR, review the entire diff and
verify the result.

In the PR template, briefly disclose AI use. For substantial help, name the tool, what it did
and how you checked its work. The maintainer may close bulk PRs that lack
verification.
