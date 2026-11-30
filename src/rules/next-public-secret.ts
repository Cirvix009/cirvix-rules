import type { Finding, Rule } from "../types.js";
import { addedView, literalChecker } from "../text.js";
import { CODE_FILE, makeFinding } from "./shared.js";

/** Prefixes that bundlers inline into client JavaScript. */
const PUBLIC_PREFIX = /\b(NEXT_PUBLIC_|VITE_|EXPO_PUBLIC_|REACT_APP_|PUBLIC_)([A-Z0-9_]+)\b/g;

const SENSITIVE_NAME =
  /(SECRET|PRIVATE|SERVICE_ROLE|SERVICE_KEY|PASSWORD|PASSWD|DATABASE_URL|DB_URL|POSTGRES_URL|POSTGRES_PRISMA_URL|MONGODB_URI|REDIS_URL|CONNECTION_STRING|ADMIN_KEY|ADMIN_TOKEN|SIGNING_KEY|(OPENAI|ANTHROPIC|GROQ|MISTRAL|COHERE|REPLICATE|RESEND|SENDGRID|TWILIO|POSTMARK|ELEVENLABS|PERPLEXITY|TOGETHER|DEEPSEEK|XAI|GEMINI|FIREWORKS|OPENROUTER|HUGGINGFACE|HF)_(API_)?(KEY|TOKEN)|STRIPE_(SECRET|RESTRICTED|WEBHOOK)|GITHUB_(TOKEN|PAT)|AWS_SECRET|SUPABASE_SERVICE)/;

const SAFE_NAME = /(PUBLISHABLE|ANON_KEY|PUBLIC_KEY|SITE_KEY|_URL_PUBLIC)/;

const SECRET_VALUE =
  /^(sk_live_|rk_live_|sk-ant-|sk-proj-|sk-[A-Za-z0-9]{20,}|whsec_|sb_secret_|ghp_|github_pat_|postgres(ql)?:\/\/[^:]+:[^@]+@)/;

function jwtRole(value: string): string | undefined {
  const payload = value.split(".")[1];
  if (!payload) return undefined;
  try {
    const json = Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
      "utf8",
    );
    return /"role"\s*:\s*"(\w+)"/.exec(json)?.[1];
  } catch {
    return undefined;
  }
}

export const nextPublicSecret: Rule = {
  id: "next-public-secret",
  severity: "critical",
  title: "Server secret exposed through NEXT_PUBLIC_",
  whyItMatters:
    "Anything prefixed `NEXT_PUBLIC_` (or `VITE_`, `EXPO_PUBLIC_`, `REACT_APP_`) is copied into the JavaScript bundle sent to every visitor. A service-role key or OpenAI key there is readable in DevTools by anyone.",
  fixExample: {
    bad: `// .env\nNEXT_PUBLIC_OPENAI_API_KEY=sk-...\n\n// app/page.tsx\nconst openai = new OpenAI({ apiKey: process.env.NEXT_PUBLIC_OPENAI_API_KEY });`,
    good: `// .env\nOPENAI_API_KEY=sk-...\n\n// app/api/chat/route.ts (server only)\nconst openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });`,
  },
  docsSlug: "next-public-secret",
  detect(input) {
    const findings: Finding[] = [];
    for (const file of input.files) {
      if (/\.(md|mdx|txt)$/i.test(file.path)) continue;
      const reported = new Set<string>();
      // In source files, a name inside a string or comment is a mention, not a use.
      const inLiteral = CODE_FILE.test(file.path)
        ? literalChecker(addedView(file).text)
        : (): boolean => false;
      let base = 0;
      for (const added of file.addedLines) {
        const lineStart = base;
        base += added.content.length + 1;
        PUBLIC_PREFIX.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = PUBLIC_PREFIX.exec(added.content)) !== null) {
          const prefix = m[1] ?? "";
          const rest = m[2] ?? "";
          const full = `${prefix}${rest}`;
          if (reported.has(full)) continue;
          if (inLiteral(lineStart + m.index)) continue;

          // Value check: `NEXT_PUBLIC_X=<secret>` in env files, or `NEXT_PUBLIC_X: "<secret>"` in config.
          const after = added.content.slice(m.index + full.length);
          const value = /^\s*[=:]\s*["']?([^"'\s,]+)/.exec(after)?.[1] ?? "";
          const role = value.startsWith("eyJ") ? jwtRole(value) : undefined;
          const secretValue = SECRET_VALUE.test(value) || role === "service_role";

          const sensitiveName = SENSITIVE_NAME.test(rest) && !SAFE_NAME.test(rest);
          if (!sensitiveName && !secretValue) continue;
          reported.add(full);
          const serverName = rest;
          findings.push(
            makeFinding(
              this,
              file.path,
              added.line,
              secretValue
                ? `\`${full}\` holds a server secret, and the \`${prefix}\` prefix ships it to every browser in the client bundle.`
                : `\`${full}\` looks like a server-only secret, but the \`${prefix}\` prefix ships it to every browser in the client bundle.`,
              `Rename it to \`${serverName}\` (no public prefix), read it only in server code (route handlers, server actions), and rotate the key if this was ever deployed.`,
              secretValue ? 0.95 : 0.85,
            ),
          );
        }
      }
    }
    return findings;
  },
};
