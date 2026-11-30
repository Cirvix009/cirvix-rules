# Contributing

Thanks for helping. The most useful things you can send, in order:

1. **False positives.** A diff where a rule fired and shouldn't have. Open an issue with the smallest diff that reproduces it, or a PR adding it as a `tn-` fixture.
2. **Misses** on code that is clearly vulnerable, as a `tp-` fixture.
3. New rules, after an issue to agree on scope.

## Setup

```sh
pnpm install
pnpm test        # vitest
pnpm bench       # per-rule precision / recall over fixtures/
pnpm lint        # eslint + prettier --check
pnpm typecheck
pnpm build       # dist/ for the package, action/index.mjs for the Action
```

Node 18.18+ and pnpm 9.

## Principles

- **Precision over recall.** A false positive costs more than a miss: it teaches people to ignore the tool. If a rule can't be sure, it stays quiet.
- **Deterministic and explainable.** Regexes and small parsers, no network, no models. Every finding should be explainable by pointing at the line.
- **Don't judge a file from a fragment.** Rules that look for something _missing_ use `fullView(file)`, which is only defined when the whole file is known (new file, or caller-supplied `content`).
- **Plain messages.** Say what is wrong and what to do, developer to developer. No "critical vulnerability detected!!".

## Fixtures

Each rule has a directory under `fixtures/<rule-id>/` with unified diffs:

- `tp-<name>.diff`: the rule must report at least one finding.
- `tn-<name>.diff`: the rule must report nothing.

Every rule needs at least two of each; the tests enforce that. A fixture can pin the expected line with a header above the diff:

```
# expect-line: 12
diff --git a/app/api/x/route.ts b/app/api/x/route.ts
...
```

Easiest way to make one from real files:

```sh
git diff --no-index /dev/null path/to/new-file.ts > fixtures/<rule-id>/tp-something.diff
# or, for a change to an existing file
git diff > fixtures/<rule-id>/tn-something.diff
```

Then fix up the `a/` and `b/` paths so they look like a real project (`app/api/...`, `supabase/migrations/...`).

### Secrets in fixtures

Never commit anything shaped like a real credential, even a made-up one. Scanners (including GitHub push protection) will block it, and they should. Use a marker instead:

```
+const stripe = new Stripe("{{FAKE_STRIPE_LIVE}}");
```

Markers are expanded at test time from `test/fixtures.ts`, which builds the fake values from pieces. Add a new marker there if you need one.

## Adding a rule

1. Create `src/rules/<rule-id>.ts` exporting a `Rule` (see `src/types.ts`), and add it to `src/rules/index.ts`.
2. Fill in `title`, `whyItMatters`, `fixExample` and `docsSlug`. These show up in the Cirvix app and the README table.
3. Add at least two `tp-` and two `tn-` fixtures. Try hard to write a `tn-` that a naive version of your rule would get wrong.
4. Run `pnpm test && pnpm bench`. The bench must stay at 0 FP and 0 FN.
5. Add a row to the table in `README.md`.
6. Run `pnpm build` and commit `action/index.mjs`. CI fails if it is stale.

## Releases

The Action is used as `Cirvix009/cirvix-rules@v0`. After merging to `main`, maintainers tag `vX.Y.Z` and move the `v0` tag to it.
