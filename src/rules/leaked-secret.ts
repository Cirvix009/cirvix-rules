import type { DiffFile, Finding, Rule } from "../types.js";
import { shannonEntropy } from "../text.js";
import { makeFinding } from "./shared.js";

interface KnownKey {
  name: string;
  re: RegExp;
}

/** Formats with a distinctive prefix. These rarely match anything else. */
export const KNOWN_KEYS: readonly KnownKey[] = [
  { name: "AWS access key ID", re: /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/g },
  { name: "Stripe live secret key", re: /\b(sk_live_[0-9a-zA-Z]{24,})\b/g },
  { name: "Stripe live restricted key", re: /\b(rk_live_[0-9a-zA-Z]{24,})\b/g },
  { name: "Stripe webhook signing secret", re: /\b(whsec_[0-9a-zA-Z+/=]{32,})/g },
  { name: "GitHub token", re: /\b(gh[pousr]_[A-Za-z0-9]{36,})\b/g },
  { name: "GitHub fine-grained token", re: /\b(github_pat_[A-Za-z0-9_]{60,})\b/g },
  { name: "Anthropic API key", re: /\b(sk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{80,})/g },
  {
    name: "OpenAI API key",
    re: /\b(sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,})/g,
  },
  { name: "OpenAI project key", re: /\b(sk-proj-[A-Za-z0-9_-]{80,})/g },
  { name: "Slack token", re: /\b(xox[baprs]-[0-9A-Za-z-]{20,})\b/g },
  {
    name: "Slack webhook URL",
    re: /(https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,})/g,
  },
  { name: "Google API key", re: /\b(AIza[0-9A-Za-z_-]{35})\b/g },
  { name: "SendGrid API key", re: /\b(SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})\b/g },
  { name: "Twilio API key", re: /\b(SK[0-9a-f]{32})\b/g },
  { name: "Supabase secret key", re: /\b(sb_secret_[A-Za-z0-9_-]{20,})/g },
  { name: "Resend API key", re: /\b(re_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,})\b/g },
  { name: "npm token", re: /\b(npm_[A-Za-z0-9]{36})\b/g },
  {
    name: "Private key",
    re: /(-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----)/g,
  },
];

const PLACEHOLDER =
  /(x{4,}|\*{3,}|\.\.\.|<[^>]*>|\$\{|\{\{|example|sample|placeholder|dummy|changeme|change_me|your[_-]|my[_-]?(secret|key|token)|redacted|replace|insert|fake|mock|todo|lorem|test|xxx|000000|123456|abcdef)/i;

/** Obvious non-secrets: placeholders, repeated characters, env lookups. */
export function isPlaceholder(value: string): boolean {
  if (PLACEHOLDER.test(value)) return true;
  if (new Set(value).size <= 4) return true;
  return false;
}

/** Decode a JWT payload and report whether it carries the Supabase service_role. */
function isServiceRoleJwt(token: string): boolean {
  const payload = token.split(".")[1];
  if (!payload) return false;
  try {
    const json = Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
      "utf8",
    );
    return /"role"\s*:\s*"service_role"/.test(json);
  } catch {
    return false;
  }
}

const SECRET_NAME =
  /(secret|token|api_?key|apikey|access_?key|private_?key|password|passwd|pwd|client_?secret|auth_?token|signing_?key|credentials?)/i;

const NOT_SECRET_NAME =
  /(public|publishable|anon|_url$|_id$|^next_public|placeholder|name$|path$)/i;

/** `NAME = "value"`, `name: 'value'`, `NAME=value` (env files). */
const ASSIGNMENT_CODE = /([A-Za-z_][\w.-]*)["']?\s*[:=]\s*["'`]([^"'`\s]{16,})["'`]/g;
const ASSIGNMENT_ENV =
  /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*["']?([^"'\s#]{16,})["']?\s*(?:#.*)?$/;

function isEnvFile(path: string): boolean {
  const base = path.split("/").pop() ?? path;
  return /^\.env(\..+)?$/.test(base) || /\.env$/.test(base);
}

function isEnvTemplate(path: string): boolean {
  return /\.(example|sample|template|dist|defaults?)$/i.test(path);
}

function scanLine(
  rule: Pick<Rule, "id" | "severity">,
  file: DiffFile,
  line: number,
  content: string,
  out: Finding[],
): void {
  const seen = new Set<string>();

  for (const key of KNOWN_KEYS) {
    key.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = key.re.exec(content)) !== null) {
      const value = m[1] ?? m[0];
      if (key.name !== "Private key" && isPlaceholder(value)) continue;
      seen.add(value);
      out.push(
        makeFinding(
          rule,
          file.path,
          line,
          `${key.name} committed in \`${file.path}\`. Anyone with read access to the repo, its forks, or its history can use it.`,
          "Revoke and rotate this key now, since it is already in git history. Then load it from an environment variable (`process.env.X`) that is set in your host's secret settings, not in the repo.",
          0.95,
        ),
      );
    }
  }

  // Supabase service_role JWTs bypass RLS entirely.
  for (const m of content.matchAll(
    /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  )) {
    if (!isServiceRoleJwt(m[0])) continue;
    seen.add(m[0]);
    out.push(
      makeFinding(
        rule,
        file.path,
        line,
        "Supabase service_role key committed. It bypasses row level security and gives full read/write access to your database.",
        "Rotate the JWT secret / service role key in the Supabase dashboard, then load it from a server-only environment variable.",
        0.95,
      ),
    );
  }

  // Connection strings with an inline password.
  for (const m of content.matchAll(
    /\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|amqps?):\/\/[^:\s/@'"`]+:([^@\s'"`]+)@[^\s'"`]+)/g,
  )) {
    const password = m[2] ?? "";
    if (isPlaceholder(password) || /^(postgres|password|root|admin|pass|secret)$/i.test(password))
      continue;
    if (/@(localhost|127\.0\.0\.1|0\.0\.0\.0|db|postgres|mysql|redis)([:/]|$)/.test(m[1] ?? ""))
      continue;
    out.push(
      makeFinding(
        rule,
        file.path,
        line,
        "Database connection string with an inline password committed.",
        "Rotate the database password and read the URL from `process.env.DATABASE_URL`.",
        0.85,
      ),
    );
  }

  // Generic high-entropy values assigned to secret-looking names.
  const assignments: [string, string][] = [];
  if (isEnvFile(file.path)) {
    const m = ASSIGNMENT_ENV.exec(content);
    if (m?.[1] && m[2]) assignments.push([m[1], m[2]]);
  } else {
    for (const m of content.matchAll(ASSIGNMENT_CODE)) {
      if (m[1] && m[2]) assignments.push([m[1], m[2]]);
    }
  }
  for (const [name, value] of assignments) {
    if (seen.has(value) || [...seen].some((s) => value.includes(s) || s.includes(value))) continue;
    if (!SECRET_NAME.test(name) || NOT_SECRET_NAME.test(name)) continue;
    if (value.length < 20 || isPlaceholder(value)) continue;
    if (/^(https?:|\/|\.\/|process\.env|import\.meta|env\.)/.test(value)) continue;
    // Identifiers, header names, cookie names: camelCase or words joined by - _ . :
    if (/^[a-z]+([A-Z][a-z]+)+$/.test(value) || /^[a-z]+([-_.:][a-z0-9]+)*$/.test(value)) continue;
    if (/^(sk|pk|rk)_test_/.test(value)) continue; // Stripe test-mode keys
    const entropy = shannonEntropy(value);
    if (entropy < 3.5) continue;
    out.push(
      makeFinding(
        rule,
        file.path,
        line,
        `\`${name}\` is set to a hard-coded value that looks like a real credential (${value.length} chars, ${entropy.toFixed(1)} bits/char entropy).`,
        "Move it to an environment variable and rotate it if this branch was ever pushed. If it is not a secret, rename the variable or use an obvious placeholder.",
        0.7,
        line,
        "high",
      ),
    );
  }
}

export const leakedSecret: Rule = {
  id: "leaked-secret",
  severity: "critical",
  title: "Secret committed to the repo",
  whyItMatters:
    "A key in git is a key in every clone, fork, CI log and backup, forever. Bots scan public GitHub for new keys within minutes. Deleting the line in a later commit does not remove it from history.",
  fixExample: {
    bad: `const stripe = new Stripe("sk_live_51H...");`,
    good: `const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);`,
  },
  docsSlug: "leaked-secret",
  detect(input) {
    const findings: Finding[] = [];
    for (const file of input.files) {
      if (isEnvTemplate(file.path)) continue;
      for (const added of file.addedLines) {
        if (added.content.length > 2000) continue; // minified or data blobs
        scanLine(this, file, added.line, added.content, findings);
      }
    }
    return findings;
  },
};
