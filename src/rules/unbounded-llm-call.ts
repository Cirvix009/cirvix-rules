import type { Finding, Rule } from "../types.js";
import { addedView, extractParenArgs, fullView, literalChecker, matchAll } from "../text.js";
import {
  CODE_FILE,
  findMutatingHandlers,
  isAppRoute,
  isPagesApiRoute,
  makeFinding,
  stripComments,
} from "./shared.js";

interface CallKind {
  sdk: string;
  re: RegExp;
  limit: RegExp;
  limitName: string;
}

const CALLS: readonly CallKind[] = [
  {
    sdk: "OpenAI",
    re: /\.chat\.completions\.create\s*\(/g,
    limit: /\b(max_tokens|max_completion_tokens)\s*:/,
    limitName: "max_completion_tokens",
  },
  {
    sdk: "OpenAI",
    re: /\.responses\.create\s*\(/g,
    limit: /\bmax_output_tokens\s*:/,
    limitName: "max_output_tokens",
  },
  {
    sdk: "Anthropic",
    re: /\.messages\.(?:create|stream)\s*\(/g,
    limit: /\bmax_tokens\s*:/,
    limitName: "max_tokens",
  },
  {
    sdk: "AI SDK",
    re: /\b(?:generateText|streamText|generateObject|streamObject)\s*\(/g,
    limit: /\b(maxTokens|maxOutputTokens)\s*:/,
    limitName: "maxOutputTokens",
  },
];

const RATE_LIMIT_SIGNALS =
  /rate.?limit|ratelimit|limiter|throttle|quota|budget|credits?\b|upstash|@arcjet|arcjet|slidingWindow|tokenBucket|maxRequests/i;

export const unboundedLlmCall: Rule = {
  id: "unbounded-llm-call",
  severity: "medium",
  title: "LLM call without a token limit or rate limit",
  whyItMatters:
    "An LLM endpoint without limits is a direct line from strangers to your credit card. One script looping on your route, or one prompt that makes the model ramble, can run up hundreds of dollars overnight.",
  fixExample: {
    bad: `export async function POST(req: Request) {\n  const { prompt } = await req.json();\n  const res = await openai.chat.completions.create({ model: "gpt-4o", messages: [{ role: "user", content: prompt }] });\n  return Response.json(res.choices[0].message);\n}`,
    good: `export async function POST(req: Request) {\n  const { success } = await ratelimit.limit(userId);\n  if (!success) return new Response("Too many requests", { status: 429 });\n  const { prompt } = await req.json();\n  const res = await openai.chat.completions.create({\n    model: "gpt-4o",\n    max_completion_tokens: 1024,\n    messages: [{ role: "user", content: prompt }],\n  });\n  return Response.json(res.choices[0].message);\n}`,
  },
  docsSlug: "unbounded-llm-call",
  detect(input) {
    const findings: Finding[] = [];
    for (const file of input.files) {
      if (!CODE_FILE.test(file.path)) continue;
      const view = addedView(file);
      const code = stripComments(view.text);
      const inLiteral = literalChecker(code);
      let firstCallLine: number | undefined;

      for (const kind of CALLS) {
        for (const m of matchAll(kind.re, code)) {
          if (inLiteral(m.index)) continue;
          const open = m.index + m[0].length - 1;
          const args = extractParenArgs(code, open);
          if (args === undefined) continue; // call continues past what the diff shows
          const trimmed = args.trim();
          if (!trimmed.startsWith("{")) continue; // options built elsewhere; can't see them
          if (!/\bmodel\s*:/.test(trimmed)) continue; // not an LLM call (e.g. Twilio messages.create)
          if (/\.\.\.\s*\w/.test(trimmed)) continue; // spread may carry the limit
          const line = view.lineAt(m.index);
          firstCallLine ??= line;
          if (kind.limit.test(trimmed)) continue;
          findings.push(
            makeFinding(
              this,
              file.path,
              line,
              `${kind.sdk} call has no output token limit. Response length, and cost, is bounded only by the model's maximum.`,
              `Set \`${kind.limitName}\` to the most you need for this feature.`,
              0.8,
              view.lineAt(m.index + m[0].length + args.length),
            ),
          );
        }
      }

      // Public endpoint calling an LLM with no rate limit or budget guard.
      if (firstCallLine === undefined) continue;
      if (!isAppRoute(file.path) && !isPagesApiRoute(file.path)) continue;
      const full = fullView(file);
      if (!full) continue;
      const fullCode = stripComments(full.text);
      if (findMutatingHandlers(file, { ...full, text: fullCode }).length === 0) continue;
      if (RATE_LIMIT_SIGNALS.test(fullCode)) continue;
      findings.push(
        makeFinding(
          this,
          file.path,
          firstCallLine,
          "This route calls an LLM on every request with no rate limit, quota, or budget check in the file. A single client can call it in a loop.",
          "Add a per-user or per-IP rate limit before the call (e.g. `@upstash/ratelimit`), and consider a daily spend cap per account.",
          0.6,
        ),
      );
    }
    return findings;
  },
};
