# Contributing

Thanks for helping. Bug reports with a minimal pair of specs (before/after) are the most useful thing you can send; the [playground](https://odxxnny.github.io/specsentry/) has a "Copy share link" button that packs both specs into a URL.

## Setup

```sh
git clone https://github.com/odxxnny/specsentry && cd specsentry
npm ci
npm run build && npm test
```

| Script | What it does |
|---|---|
| `npm test` | Unit, CLI and docs tests (vitest) |
| `npm run test:coverage` | Same, with a coverage gate (90% lines) |
| `npm run typecheck` | `tsc --noEmit` over src, tests and the playground |
| `npm run site:build` | Bundle the playground into `site/dist` |
| `npm run docs:rules` | Regenerate `docs/rules.md` after changing `src/rules.ts` |
| `npm run pack:check` | Pack the tarball, install it in a scratch dir and run it |

## Adding a rule

1. Add it to `src/rules.ts` with a default severity and a one-line description written from the client's point of view.
2. Emit it from `src/diff/operations.ts` (operation-level) or `src/diff/schema.ts` (schema-level). Request and response directions usually need a pair of rules.
3. Add a test in `test/schema.test.ts` or `test/operations.test.ts` that shows the change in both directions.
4. Run `npm run build && npm run docs:rules`.

## Commits and releases

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:` …). release-please turns them into the changelog and version bump; merging its release PR publishes to npm.
