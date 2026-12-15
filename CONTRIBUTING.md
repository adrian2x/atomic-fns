# Contributing to atomic-fns

Small fixes are welcome. You can improve an example, add a regression test or
help someone narrow a bug down to a few lines of code.

## Where to start

Open a pull request directly for a typo, a clearer example or a fix that
restores documented behavior.

For a new export, a change to expected behavior or a broad refactor,
[open an issue](https://github.com/adrian2x/atomic-fns/issues/new/choose)
and agree on the scope with the maintainer first. For an API proposal, show
a real call site, the types and result you expect, and where the closest
native alternative falls short. See the [design rules](docs/design.md#rules).

For bugs, include the package version, runtime, import and smallest example
that shows the difference between the expected and actual results.
Report suspected vulnerabilities [privately](SECURITY.md).

For questions about using the library, ask in
[Q&A](https://github.com/adrian2x/atomic-fns/discussions/categories/q-a). To
explore an idea before proposing it, start a thread in
[Ideas](https://github.com/adrian2x/atomic-fns/discussions/categories/ideas).

## Run a focused test

Clone your fork and use the Node version in [.nvmrc](.nvmrc). Check the
`engines` field in [package.json](package.json) for supported versions.
From the repository root, install dependencies and run the array tests.

```sh
npm ci --ignore-scripts
npm test -- tests/array.spec.ts
```

For other changes, substitute the relevant spec in [tests/](tests/).
For a bug fix, watch the new test fail before the fix and pass afterward.

## Show how `zip` handles uneven inputs

Say a reader wants to know whether `zip` drops the extra number in the second
array. The [array tests](tests/array.spec.ts) already cover this case.
You can show the answer in the `@example` block for `zip` in
[src/array/list.ts](src/array/list.ts).

```ts
zip(["a"], [1, 2]); // [["a", 1], [undefined, 2]]
```

Compare the result with the test assertion, then run the array tests above
and `npm run docs:lint`. The docs check looks for rendered examples.
The test verifies the result.

## Before review

Run the full check before requesting review.

```sh
npm run check
```

This runs lint, type checks, tests with coverage, the build, package and
consumer checks, documentation checks and a JSR dry run.

Keep the PR focused on one change. Explain why it helps, link any related
issue and list the checks you ran and their results. Mention any checks
you couldn't run and why. Update affected examples and JSDoc.

## AI assistance

AI-assisted contributions and work by coding agents are welcome. A human
must take responsibility for every PR, review the entire diff, verify the
result and be ready to explain the change and respond to feedback.

Follow [AGENTS.md](AGENTS.md) and run the checks above. In the PR template,
briefly disclose AI use. For substantial help, name the tool, what it did
and how you checked its work. The maintainer may close bulk PRs that lack
verification or bundle unrelated edits without explaining their purpose.

## Review, credit and releases

The maintainer reviews the change and may ask for a smaller example, a test
or a revision. Push updates to the same PR and rerun the affected checks.
If you haven't heard back after two weeks, feel free to follow up there.

Link the original report and thank anyone who helped reproduce or fix the
problem. Ask before naming a private reporter.

The maintainer handles merging, version bumps and releases to npm and JSR.
Leave changelog generation to the maintainer. Never edit `CHANGELOG.md` by hand.
