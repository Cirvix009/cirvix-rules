# cirvix-rules

Security checks for AI-written pull requests. Eight deterministic rules for the mistakes that show up again and again in code from Cursor, Claude Code, v0, Lovable and Bolt: Supabase tables anyone can read, webhooks anyone can forge, API routes anyone can call.

No LLM, no account, no network calls beyond fetching the diff. Every finding names the rule, the line, why it matters, and what to change. The rules lean toward precision: if a rule can't see enough of the file to be sure, it says nothing.

This is the open rule pack from [Cirvix](https://join.cirvix.com/), an AI code reviewer that runs the old and the new version of a pull request and shows which results changed. Cirvix is not open yet and has a waitlist. The rules here work today, on their own, as a GitHub Action or a CLI.

## What it catches

| Rule                       | Severity | Flags                                                                                                                                                                                                                                                                                                    |
| -------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `leaked-secret`            | critical | Stripe, AWS, GitHub, OpenAI, Anthropic, Slack, Google, SendGrid, Twilio, Supabase, Resend and npm keys, private keys, Supabase `service_role` JWTs, DB URLs with passwords, and high-entropy values assigned to secret-looking names. Placeholders like `your-key-here` and `sk_test_` keys are skipped. |
| `next-public-secret`       | critical | Server secrets behind `NEXT_PUBLIC_`, `VITE_`, `EXPO_PUBLIC_` or `REACT_APP_`, which get inlined into the browser bundle. Checks both the variable name and the value.                                                                                                                                   |
| `supabase-rls`             | critical | `create table` in the public schema with no `enable row level security` in the same diff, `disable row level security`, and policies with `using (true)` / `with check (true)`. Public-read `select` policies are reported as medium.                                                                    |
| `webhook-signature`        | critical | Webhook handlers (Stripe, GitHub, Clerk/Svix, Dodo Payments, generic) that read the body but never verify a signature.                                                                                                                                                                                   |
| `missing-auth`             | high     | Next.js route handlers (`POST`/`PUT`/`PATCH`/`DELETE`), `pages/api` handlers that take a body, server actions, and Express `app.post(...)` routes with no auth check anywhere in the file.                                                                                                               |
| `dangerous-pattern`        | high     | `eval`/`new Function` on dynamic input, SQL built with `${}` or `+`, shell commands built from strings, `dangerouslySetInnerHTML` with user data, and redirects to a URL taken from the request.                                                                                                         |
| `missing-input-validation` | medium   | Handlers that read `req.json()`, `req.body` or `formData` and use it without zod, valibot, yup, a `typeof` check, or similar.                                                                                                                                                                            |
| `unbounded-llm-call`       | medium   | OpenAI, Anthropic and Vercel AI SDK calls with no output token limit, and API routes that call an LLM with no rate limit or budget check.                                                                                                                                                                |

Run `npx github:Cirvix009/cirvix-rules rules` to print the same list.

### What it does not do

- It reads diffs, not your whole repo. "Missing X" rules (auth, validation, signatures, rate limits) only run on files that are new in the diff, because only then is the whole file visible. If you call the library yourself and pass full file contents, they run on modified files too (see [Library](#library)).
- It can't see middleware. If `middleware.ts` protects a route, `missing-auth` may still flag that route. The message says so.
- It is pattern matching, not data-flow analysis. It will miss things. That trade is on purpose.

For the checks that a rule can't do, see our guide [How to check AI-written code before you merge it](https://join.cirvix.com/guides/check-ai-code-before-merging).

## GitHub Action: 30-second setup

Add `.github/workflows/cirvix.yml`:

```yaml
name: Cirvix rules
on: pull_request

permissions:
  contents: read
  pull-requests: read

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: Cirvix009/cirvix-rules@v0
```

That's it. No checkout step, no install, no secrets. The action fetches the PR diff with the job's own token, annotates the offending lines in the "Files changed" tab, writes a summary table to the job page, and fails the check if anything is `high` or worse.

Inputs:

| Input          | Default        |                                                                                                                         |
| -------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `fail-on`      | `high`         | Fail when a finding is at or above this severity: `critical`, `high`, `medium`, `low`, `info`, or `none` to never fail. |
| `ignore`       |                | Globs to skip, comma- or newline-separated, e.g. `fixtures/**, docs/**`.                                                |
| `rules`        | all            | Comma-separated rule ids to run.                                                                                        |
| `diff-file`    |                | Check a diff file instead of the PR diff.                                                                               |
| `github-token` | `github.token` | Token for reading the PR diff.                                                                                          |

Outputs: `findings` (count) and `failed` (`"true"`/`"false"`).

Lockfiles, `node_modules`, `vendor`, `dist`, `build`, `.next`, minified files, source maps and binary files are always skipped.

## Check Supabase row level security in CI

To run only the Supabase rule, use this step in the workflow above:

```yaml
- uses: Cirvix009/cirvix-rules@v0
  with:
    rules: supabase-rls
```

It stops a pull request that creates a public table without row level security, turns it off, or adds a policy with `true`. It can't tell whether a condition is the right one. For that you need a test that signs in as two different users: [How to check Supabase row level security in CI](https://join.cirvix.com/guides/supabase-rls-in-ci) shows both together.

## CLI

```sh
# Check what you're about to push
git diff main...HEAD | npx github:Cirvix009/cirvix-rules check

# Check a saved diff, only fail on critical
npx github:Cirvix009/cirvix-rules check changes.diff --fail-on critical

# JSON for scripts
git diff --staged | npx github:Cirvix009/cirvix-rules check --format json
```

> This runs straight from GitHub, because the package is not on npm yet. The first run builds it and takes about a minute. You need Node 18.18 or newer and Git.

Output looks like this:

```
CRITICAL app/api/webhooks/stripe/route.ts:3  webhook-signature
  Stripe webhook handler reads the request body but never verifies the signature. Anyone who finds this URL can send forged events.
  fix: Read the raw body with `await req.text()` and call `stripe.webhooks.constructEvent(...)` before trusting the event.

1 finding (1 critical) in 1 file
```

| Option                        |                                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------- |
| `--fail-on <severity>`        | Exit 1 if any finding is at or above this. Default `high`. `none` always exits 0. |
| `--format text\|json\|github` | `github` prints workflow annotations.                                             |
| `--rules <ids>`               | Comma-separated rule ids.                                                         |
| `--ignore <glob>`             | Repeatable or comma-separated.                                                    |
| `--min-confidence <0..1>`     | Drop low-confidence findings.                                                     |
| `--no-color`                  | Also respects `NO_COLOR`.                                                         |

Exit codes: `0` nothing at the threshold, `1` findings at or above it, `2` bad usage or unreadable input.

## Library

Install it with `npm install github:Cirvix009/cirvix-rules`.

```ts
import { checkDiff, parseDiff, runRules, rules } from "@cirvix/rules";

const findings = checkDiff(diffText, { ignore: ["fixtures/**"] });
// [{ ruleId, severity, file, startLine, endLine, message, fix, confidence }]

// With full file contents, the "missing X" rules also cover modified files:
const files = parseDiff(diffText);
for (const f of files) f.content = await readFileAtHead(f.path);
const more = runRules({ files });
```

Each rule exports `id`, `severity`, `title`, `whyItMatters`, `fixExample` (`bad`/`good`), `docsSlug`, and a pure `detect(input)`.

## Accuracy

`pnpm bench` runs every rule over every fixture in [`fixtures/`](fixtures) and prints per-rule precision and recall. Each rule has at least two true-positive and two true-negative fixtures, including cases picked to trip it up (a Twilio `messages.create` that isn't an LLM call, a `pages/api` handler that only reads, header names that look like secrets).

All rules currently pass all fixtures. That number only says the rules do what the fixtures describe. The fixtures were written alongside the rules, so treat it as a regression check, not a measurement of real-world accuracy. False-positive reports from real code are the most useful contribution you can make.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Short version: every rule change comes with a fixture that shows it, and a new false positive is a bug.

## License

MIT
