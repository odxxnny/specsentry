<h1 align="center">specsentry</h1>

<p align="center"><b>Catch breaking changes in OpenAPI specs before your API consumers do.</b></p>

<p align="center">
  <a href="https://github.com/odxxnny/specsentry/actions/workflows/ci.yml"><img src="https://github.com/odxxnny/specsentry/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/specsentry"><img src="https://img.shields.io/npm/v/specsentry" alt="npm"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22-339933" alt="node >= 22">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT">
</p>

<p align="center">
  <a href="https://odxxnny.github.io/specsentry/"><b>Try it in the browser →</b></a> ·
  <a href="docs/rules.md">Rules</a> ·
  <a href="docs/design.md">Design notes</a>
</p>

specsentry compares two versions of an OpenAPI 3.0 / 3.1 document and tells you, operation by operation, which changes will break existing clients. Run it locally, gate pull requests in CI, or paste specs into the playground.

<p align="center"><img src="docs/cli.png" alt="specsentry output for the petstore example: 14 breaking changes grouped by operation" width="820"></p>

## Why

A text diff of `openapi.yaml` tells you what lines moved. It doesn't tell you that making `name` nullable in a shared `Pet` schema just broke three endpoints for every typed client, or that adding a required header to `GET /pets` will 400 every existing caller. specsentry understands the spec:

- **Direction-aware.** Adding a required field breaks a *request* but is safe in a *response*; a new enum value is the opposite. [53 rules](docs/rules.md) cover operations, parameters, bodies, schemas, responses and security.
- **Follows `$ref`s**, including into other files and over HTTP, handles recursive schemas, flattens `allOf`, and pairs `oneOf`/`anyOf` variants even when they're reordered or renamed.
- **Reads from git.** `git:origin/main:openapi.yaml` compares against another branch without a second checkout.
- **CI-native.** Meaningful exit codes, inline PR annotations on the exact line, a Markdown job summary, and a ready-made GitHub Action.
- **Fast and small.** Diffs GitHub's own 14 MB API description in about half a second. One runtime dependency.

## Quick start

```sh
npx specsentry diff old.yaml new.yaml
```

```sh
npm install --save-dev specsentry      # or pnpm add -D / yarn add -D
```

Requires Node.js 22 or newer.

## Usage

```
specsentry diff <base> <head> [options]
specsentry rules [--format json]
```

`<base>` and `<head>` can each be:

| Source | Example |
|---|---|
| A local YAML or JSON file | `openapi.yaml` |
| A file at a git revision | `git:origin/main:api/openapi.yaml` |
| A URL | `https://api.example.com/openapi.json` |
| stdin | `-` |

| Option | Default | |
|---|---|---|
| `-f, --format` | `text` | `text`, `json`, `markdown`, or `github` (workflow annotations) |
| `--fail-on` | `breaking` | Exit 1 if any change is at least `breaking`, `warning`, `info`; or `never` |
| `--min-severity` | `info` | Hide lower-severity changes from the output |
| `-c, --config` | `.specsentry.yaml` | Config file (auto-detected in the working directory) |
| `-o, --output` | | Also write the report to a file |
| `--no-color` | | Also respects `NO_COLOR` |

**Exit codes:** `0` nothing at or above `--fail-on` · `1` changes at or above `--fail-on` · `2` the specs or config could not be read.

### Common recipes

```sh
# What does my branch break compared to main?
npx specsentry diff git:origin/main:openapi.yaml openapi.yaml

# Is production behind what we're about to deploy?
npx specsentry diff https://api.example.com/openapi.json openapi.yaml

# Machine-readable output for your own tooling
npx specsentry diff old.yaml new.yaml -f json | jq '.summary'

# A Markdown report for a PR comment
npx specsentry diff old.yaml new.yaml -f markdown > report.md
```

## GitHub Action

```yaml
# .github/workflows/api.yml
name: API compatibility
on: pull_request
jobs:
  specsentry:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: odxxnny/specsentry@v0
        with:
          head: openapi.yaml          # base defaults to the same file on the PR's base branch
          fail-on: breaking
```

The action annotates the changed lines of the spec in the PR diff, writes a Markdown report to the job summary, and exposes `breaking`, `warning`, `info` and `result` outputs for later steps (for example, to require a `breaking-change` label).

## Configuration

Create `.specsentry.yaml` (see [the example](.specsentry.example.yaml)):

```yaml
failOn: breaking
rules:
  response-enum-value-added: info    # our clients tolerate unknown enum values
  operation-id-changed: off
ignore:
  - rule: operation-removed
    operation: "* /v1/legacy/**"
    reason: v1 legacy endpoints were sunset on 2026-06-01
```

Ignored changes are listed separately in the report, so accepted breakage stays visible. Unknown keys and rule ids are rejected, so a typo can't silently disable the gate.

## Library API

The engine has no Node-specific dependencies and runs in browsers too (the playground uses it).

```ts
import { diffSpecs, parseSpec, formatMarkdown } from 'specsentry';

const report = diffSpecs(parseSpec(oldText), parseSpec(newText), {
  config: { rules: { 'operation-id-changed': 'off' } },
});
report.summary;   // { breaking: 2, warning: 1, info: 4, total: 7 }
report.changes;   // [{ rule, severity, message, operation, pointer, before?, after? }]
console.log(formatMarkdown(report));
```

## How it works

```mermaid
flowchart LR
    subgraph Sources
        F[file] & G["git:ref:path"] & U[URL] & S[stdin]
    end
    Sources --> P["parse<br/>YAML / JSON"]
    P --> B["bundle<br/>external $refs → local"]
    B --> D
    subgraph D["diff engine (pure, browser-safe)"]
        direction TB
        O["operations<br/>paths · params · bodies · responses · security"] --> SC["schema walker<br/>direction-aware · allOf · oneOf · cycles"]
    end
    D --> C["config<br/>re-grade · ignore"]
    C --> R{{report}}
    R --> T[text] & J[JSON] & M[Markdown] & GH["GitHub annotations<br/>pointer → line"]
    D -.same engine.-> PG["playground<br/>(GitHub Pages)"]
```

1. **Load** each side from a file, git revision, URL or stdin.
2. **Bundle** external `$ref`s into the document under stable names, so the engine only sees local refs.
3. **Diff** operations matched by method and path shape, then walk every parameter, body and response schema with the data's direction (request or response) in hand.
4. **Apply config**, then **format**. For GitHub annotations, each change's JSON pointer is mapped back to a line in the head spec.

The [design notes](docs/design.md) explain the trade-offs: why direction matters, how `oneOf` variants are paired, why one change in a shared schema is reported per operation, and what is out of scope.

## Playground

[odxxnny.github.io/specsentry](https://odxxnny.github.io/specsentry/) runs the same engine client-side. Nothing is uploaded; share links carry the specs compressed in the URL fragment. Click a change to jump to its line.

<p align="center"><img src="docs/playground.png" alt="The specsentry playground showing two specs side by side and a report of breaking changes" width="900"></p>

## Development

```sh
npm ci
npm run build && npm test        # 89 tests, ~98% line coverage
npm run site:build               # playground → site/dist
```

CI runs type checks, tests on Node 22/24/26 (plus Windows and macOS), installs the packed tarball and runs it, builds the playground, and runs the GitHub Action against the examples. Releases are cut by [release-please](https://github.com/googleapis/release-please) from Conventional Commits and published to npm with provenance. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
