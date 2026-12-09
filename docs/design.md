# Design notes

Why specsentry works the way it does, and what it deliberately does not do.

## The question it answers

"If we deploy this spec, will a client that worked yesterday break?" Not "what changed in the YAML". A textual diff of two OpenAPI files is noisy (reordered keys, moved components, renamed `$ref`s) and silent about what matters (a field in a shared schema that became nullable affects every endpoint that returns it). So specsentry compares the two documents *semantically*, operation by operation, and reports each change against the operation it affects.

## Direction is the core idea

The same edit can be harmless or breaking depending on which way the data flows:

| Edit | In a request (client sends) | In a response (client receives) |
|---|---|---|
| Add a required property | breaking: old clients don't send it | info |
| Remove a property | warning | breaking: clients read it |
| Add an enum value | info | warning: strict clients may reject it |
| `string` → `string \| null` | info | breaking: clients don't expect null |
| `maxLength` 100 → 50 | breaking | info |

Every schema walk carries a `dir: 'request' | 'response'`, and rules come in pairs (`request-type-narrowed` / `response-type-widened` …). This is the bit most hand-rolled checks get wrong, and it is why there are 53 rules rather than 15.

`readOnly` and `writeOnly` follow from the same idea: a `readOnly` property never travels in a request, so making it required there is not a change at all.

## Pipeline

```
source → parse → bundle → diff → config → format
```

- **Sources** (`src/cli/sources.ts`): file, stdin, URL, or `git:<ref>:<path>`. The git source reads with `git show`, so CI can compare against `origin/main` without checking out two trees, and relative `$ref`s are also read from that revision.
- **Bundle** (`src/bundle.ts`): external `$ref`s are hoisted into `#/x-specsentry-bundled/<path#pointer>` and rewritten as local refs. The id is derived from the file path, not a counter, so the same external schema gets the same local name in both documents. That matters because the diff pairs `oneOf` variants by `$ref` name.
- **Diff** (`src/diff/`): pure functions over two plain JS objects. No filesystem, no network, so the exact same engine runs in the browser playground.
- **Config** (`src/config.ts`): applied after diffing, so a rule's severity can be changed or a change ignored without touching the engine. Unknown keys and rule ids are errors, because a typo in an ignore list that silently ignores nothing is the worst kind of bug in a CI gate.
- **Format** (`src/format/`): text, JSON, Markdown (PR comments and job summaries), and GitHub workflow commands. For GitHub, a JSON pointer → line locator (`src/locate.ts`) puts the annotation on the exact line of the spec in the PR diff.

## Choices worth explaining

**Operations are keyed by path shape.** `/pets/{petId}` and `/pets/{id}` are the same route to a client, so paths are normalised to `/pets/{}`, and path parameters are matched by position. Renaming a path parameter is not reported.

**`allOf` is flattened before comparing.** "Extends" via `allOf: [Base, {…}]` and an inlined schema with the same fields are the same contract. Flattening means refactoring between the two produces no noise.

**Plain schema ↔ `oneOf` is handled as a union of one.** When `owner: User` becomes `owner: oneOf [User, Enterprise]`, a naive walk reports every property of `User` as removed. specsentry treats the plain side as `oneOf: [User]`, pairs variants by `$ref` name and then by shape similarity (property overlap), and reports "variant Enterprise was added" plus any real differences inside the paired variant. I found this case by running specsentry against two years of GitHub's real API description, where it cut false positives by about two thirds.

**Recursive schemas terminate.** The walker keeps the set of `(baseRef, headRef)` pairs on the current branch and stops when it sees a pair again. Same idea in the bundler: a slot is reserved before its contents are processed, so A → B → A ends.

**Same change, many operations.** A breaking change in a shared component is reported once per affected operation. That is noisier than reporting it once, but the report is for people deciding whether to ship, and "this breaks 14 endpoints" is the information they need. The Markdown format collapses the detail.

**Exit codes are a contract.** `0` clean, `1` changes at or above `--fail-on`, `2` the tool could not do its job (bad input, bad config). CI can tell "your API broke" apart from "specsentry broke".

**One runtime dependency.** `yaml` only. Argument parsing uses `node:util` `parseArgs`, HTTP uses global `fetch`. Fewer dependencies means faster `npx`, a smaller supply-chain surface, and a playground bundle of about 130 KB.

## Performance

Comparing GitHub's REST API description from v2.0.0 (4 MB) to today's (14 MB) takes about half a second in a standard cloud dev container, parsing included. JSON input skips the YAML parser.

## Not in scope (yet)

- Swagger 2.0. It is rejected with a hint to convert it first; supporting both models in the engine would double the surface for a format most APIs have left.
- `discriminator` mapping changes, `callbacks`, `webhooks` and `links`.
- Content negotiation wildcards (`application/*`): media types are compared by exact string.
- Example values and descriptions are ignored on purpose: they don't break clients.
