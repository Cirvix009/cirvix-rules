// src/action.ts
import { appendFileSync, readFileSync } from "fs";

// src/glob.ts
function globToRegExp(pattern) {
  let p = pattern.trim().replace(/\\/g, "/");
  if (p.startsWith("./")) p = p.slice(2);
  if (p.endsWith("/")) p = `${p}**`;
  if (!p.includes("/")) p = `**/${p}`;
  let re = "";
  for (let i = 0; i < p.length; i++) {
    const c = p.charAt(i);
    if (c === "*") {
      if (p.charAt(i + 1) === "*") {
        i++;
        if (p.charAt(i + 1) === "/") {
          i++;
          re += "(?:.*/)?";
        } else {
          re += ".*";
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}
function matchesAny(path, patterns) {
  return patterns.some((pattern) => globToRegExp(pattern).test(path));
}

// src/diff.ts
var LOCKFILES = /* @__PURE__ */ new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "Cargo.lock",
  "Gemfile.lock",
  "poetry.lock",
  "uv.lock",
  "Pipfile.lock",
  "composer.lock",
  "go.sum",
  "flake.lock",
  "deno.lock"
]);
var DEFAULT_SKIP_GLOBS = [
  "**/node_modules/**",
  "**/vendor/**",
  "**/third_party/**",
  "dist/**",
  "build/**",
  "out/**",
  "**/.next/**",
  ".vercel/**",
  ".turbo/**",
  "coverage/**",
  "**/__generated__/**",
  "*.generated.*",
  "*.min.js",
  "*.min.css",
  "*.map",
  "*.snap"
];
var BINARY_EXT = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|pdf|zip|gz|tgz|bz2|xz|7z|rar|woff2?|ttf|otf|eot|mp[34]|mov|webm|wav|ogg|wasm|exe|dll|so|dylib|bin|jar|class|pyc)$/i;
function isLockfile(path) {
  const base = path.split("/").pop() ?? path;
  return LOCKFILES.has(base);
}
function shouldSkipPath(path, extraIgnore = []) {
  return isLockfile(path) || BINARY_EXT.test(path) || matchesAny(path, DEFAULT_SKIP_GLOBS) || extraIgnore.length > 0 && matchesAny(path, extraIgnore);
}
function stripPrefix(raw) {
  let p = raw.trim();
  const tab = p.indexOf("	");
  if (tab !== -1) p = p.slice(0, tab);
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
  if (p === "/dev/null") return void 0;
  if (p.startsWith("a/") || p.startsWith("b/")) p = p.slice(2);
  return p.replace(/\\/g, "/");
}
var HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
function parseDiff(diffText, options = {}) {
  const lines = diffText.replace(/\r\n/g, "\n").split("\n");
  const files = [];
  let current;
  let renameFrom;
  let isNew = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.startsWith("diff --git ")) {
      current = void 0;
      renameFrom = void 0;
      isNew = false;
      i++;
      continue;
    }
    if (line.startsWith("new file mode")) {
      isNew = true;
      i++;
      continue;
    }
    if (line.startsWith("rename from ")) {
      renameFrom = line.slice("rename from ".length).trim();
      i++;
      continue;
    }
    if (line.startsWith("--- ") && (lines[i + 1] ?? "").startsWith("+++ ")) {
      const oldPath = stripPrefix(line.slice(4));
      const newPath = stripPrefix((lines[i + 1] ?? "").slice(4));
      if (oldPath === void 0) isNew = true;
      if (newPath === void 0) {
        current = void 0;
      } else {
        current = { path: newPath, isNew, hunks: [], addedLines: [] };
        const from = renameFrom ?? oldPath;
        if (from !== void 0 && from !== newPath) current.oldPath = from;
        files.push(current);
      }
      i += 2;
      continue;
    }
    const hm = HUNK_HEADER.exec(line);
    if (hm && current) {
      const hunk = {
        oldStart: Number(hm[1]),
        oldLines: hm[2] === void 0 ? 1 : Number(hm[2]),
        newStart: Number(hm[3]),
        newLines: hm[4] === void 0 ? 1 : Number(hm[4]),
        lines: []
      };
      current.hunks.push(hunk);
      let oldRemaining = hunk.oldLines;
      let newRemaining = hunk.newLines;
      let oldLine = hunk.oldStart;
      let newLine = hunk.newStart;
      i++;
      while (i < lines.length && (oldRemaining > 0 || newRemaining > 0)) {
        const l = lines[i] ?? "";
        const tag = l.charAt(0);
        if (tag === "\\") {
          i++;
          continue;
        }
        if (tag === "+") {
          hunk.lines.push({ type: "add", content: l.slice(1), newLine });
          current.addedLines.push({ line: newLine, content: l.slice(1) });
          newLine++;
          newRemaining--;
        } else if (tag === "-") {
          hunk.lines.push({ type: "del", content: l.slice(1), oldLine });
          oldLine++;
          oldRemaining--;
        } else if (tag === " " || l === "") {
          hunk.lines.push({ type: "context", content: l.slice(1), oldLine, newLine });
          oldLine++;
          newLine++;
          oldRemaining--;
          newRemaining--;
        } else {
          break;
        }
        i++;
      }
      while ((lines[i] ?? "").startsWith("\\")) i++;
      continue;
    }
    i++;
  }
  if (options.includeSkipped) return files;
  const ignore = options.ignore ?? [];
  return files.filter((f) => !shouldSkipPath(f.path, ignore));
}

// src/text.ts
function makeView(rows) {
  const starts = [];
  const lineNos = [];
  let text = "";
  for (const row of rows) {
    starts.push(text.length);
    lineNos.push(row.line);
    text += row.content + "\n";
  }
  return {
    text,
    lineAt(offset) {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = lo + hi + 1 >> 1;
        if ((starts[mid] ?? 0) <= offset) lo = mid;
        else hi = mid - 1;
      }
      return lineNos[lo] ?? 1;
    }
  };
}
function addedView(file) {
  return makeView(file.addedLines);
}
function fullView(file) {
  if (file.content !== void 0) {
    return makeView(
      file.content.split(/\r?\n/).map((content, idx) => ({ line: idx + 1, content }))
    );
  }
  if (file.isNew) return addedView(file);
  return void 0;
}
function isAddedLine(file, line) {
  return file.addedLines.some((l) => l.line === line);
}
function extractParenArgs(text, openIdx) {
  if (text.charAt(openIdx) !== "(") return void 0;
  let depth = 0;
  let i = openIdx;
  while (i < text.length) {
    const c = text.charAt(i);
    if (c === "'" || c === '"' || c === "`") {
      i = skipString(text, i);
      continue;
    }
    if (c === "/" && text.charAt(i + 1) === "/") {
      const nl = text.indexOf("\n", i);
      i = nl === -1 ? text.length : nl;
      continue;
    }
    if (c === "/" && text.charAt(i + 1) === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") {
      depth--;
      if (depth === 0) return c === ")" ? text.slice(openIdx + 1, i) : void 0;
    }
    i++;
  }
  return void 0;
}
function skipString(text, start) {
  const quote = text.charAt(start);
  let i = start + 1;
  while (i < text.length) {
    const c = text.charAt(i);
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (quote === "`" && c === "$" && text.charAt(i + 1) === "{") {
      let depth = 1;
      i += 2;
      while (i < text.length && depth > 0) {
        const d = text.charAt(i);
        if (d === "'" || d === '"' || d === "`") {
          i = skipString(text, i);
          continue;
        }
        if (d === "{") depth++;
        else if (d === "}") depth--;
        i++;
      }
      continue;
    }
    if (c === quote) return i + 1;
    if (c === "\n" && quote !== "`") return i + 1;
    i++;
  }
  return i;
}
function literalChecker(text) {
  const starts = [];
  const ends = [];
  let i = 0;
  while (i < text.length) {
    const c = text.charAt(i);
    let end = -1;
    if (c === "'" || c === '"' || c === "`") end = skipString(text, i);
    else if (c === "/" && text.charAt(i + 1) === "/") {
      const nl = text.indexOf("\n", i);
      end = nl === -1 ? text.length : nl;
    } else if (c === "/" && text.charAt(i + 1) === "*") {
      const close = text.indexOf("*/", i + 2);
      end = close === -1 ? text.length : close + 2;
    }
    if (end === -1) {
      i++;
      continue;
    }
    starts.push(i);
    ends.push(end);
    i = end;
  }
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo <= hi) {
      const mid = lo + hi >> 1;
      const s = starts[mid] ?? 0;
      const e = ends[mid] ?? 0;
      if (offset < s) hi = mid - 1;
      else if (offset >= e) lo = mid + 1;
      else return true;
    }
    return false;
  };
}
function shannonEntropy(value) {
  if (value.length === 0) return 0;
  const counts = /* @__PURE__ */ new Map();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / value.length;
    h -= p * Math.log2(p);
  }
  return h;
}
function* matchAll(re, text) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    yield m;
    if (m[0].length === 0) re.lastIndex++;
  }
}

// src/rules/shared.ts
var CODE_FILE = /\.(c|m)?(t|j)sx?$/;
function isAppRoute(path) {
  return /(^|\/)app\/(.*\/)?route\.(c|m)?(t|j)sx?$/.test(path);
}
function isPagesApiRoute(path) {
  return /(^|\/)pages\/api\/.+\.(c|m)?(t|j)sx?$/.test(path);
}
function isServerActionFile(text) {
  const stripped = text.replace(/^(\s*(\/\/[^\n]*|\/\*[\s\S]*?\*\/))*\s*/, "");
  return /^['"]use server['"]/.test(stripped);
}
var MUTATING = "POST|PUT|PATCH|DELETE";
function findMutatingHandlers(file, view) {
  const sites = [];
  const text = view.text;
  if (isAppRoute(file.path)) {
    const re = new RegExp(
      `export\\s+(?:async\\s+)?function\\s+(${MUTATING})\\b|export\\s+const\\s+(${MUTATING})\\s*=`,
      "g"
    );
    for (const m of matchAll(re, text)) {
      const method = m[1] ?? m[2] ?? "POST";
      sites.push({ kind: method, name: method, offset: m.index });
    }
  } else if (isPagesApiRoute(file.path)) {
    const mutates = /\breq\.body\b/.test(text) || new RegExp(`\\breq\\.method\\s*[!=]==?\\s*['"](${MUTATING})['"]`).test(text);
    const m = /export\s+default\s+(?:async\s+)?function\b|export\s+default\s+\w+/.exec(text);
    if (m && mutates) sites.push({ kind: "default", name: "default export", offset: m.index });
  } else if (CODE_FILE.test(file.path) && isServerActionFile(text)) {
    const re = /export\s+(?:async\s+)?function\s+(\w+)|export\s+const\s+(\w+)\s*=\s*async\b/g;
    for (const m of matchAll(re, text)) {
      sites.push({ kind: "action", name: m[1] ?? m[2] ?? "action", offset: m.index });
    }
  } else if (CODE_FILE.test(file.path)) {
    const re = /\b(?:app|router|server)\.(post|put|patch|delete)\s*\(\s*['"`]([^'"`]+)['"`]/g;
    for (const m of matchAll(re, text)) {
      sites.push({ kind: (m[1] ?? "post").toUpperCase(), name: m[2] ?? "", offset: m.index });
    }
  }
  return sites;
}
function makeFinding(rule, file, startLine, message, fix, confidence, endLine = startLine, severity = rule.severity) {
  return { ruleId: rule.id, severity, file, startLine, endLine, message, fix, confidence };
}
function stripComments(text) {
  return text.replace(
    /\/\*[\s\S]*?\*\/|(^|[^:\\])\/\/[^\n]*/g,
    (match, pre) => {
      const keep = match.startsWith("/*") ? "" : pre ?? "";
      return keep + match.slice(keep.length).replace(/[^\n]/g, " ");
    }
  );
}

// src/rules/supabase-rls.ts
var ID = "supabase-rls";
function tableKey(raw) {
  const parts = raw.split(".").map((p) => p.trim().replace(/^"|"$/g, "").toLowerCase()).filter(Boolean);
  const name = parts[parts.length - 1] ?? raw.toLowerCase();
  const schema = parts.length > 1 ? parts[0] ?? "public" : "public";
  return { schema, name };
}
var IDENT = String.raw`(?:"[^"]+"|[\w$]+)(?:\s*\.\s*(?:"[^"]+"|[\w$]+))?`;
var supabaseRls = {
  id: ID,
  severity: "critical",
  title: "Supabase table without row level security",
  whyItMatters: "Supabase exposes every table in the public schema through its REST API using the anon key that ships in your frontend. A table without RLS, or with a policy of `using (true)`, can be read or changed by anyone who opens the browser console.",
  fixExample: {
    bad: `create table public.profiles (
  id uuid primary key references auth.users,
  email text
);`,
    good: `create table public.profiles (
  id uuid primary key references auth.users,
  email text
);
alter table public.profiles enable row level security;
create policy "own profile" on public.profiles
  for select using (auth.uid() = id);`
  },
  docsSlug: "supabase-rls",
  detect(input2) {
    const findings = [];
    const sqlFiles = input2.files.filter((f) => /\.sql$/i.test(f.path));
    if (sqlFiles.length === 0) return findings;
    const rlsEnabled = /* @__PURE__ */ new Set();
    for (const file of sqlFiles) {
      const text = addedView(file).text;
      const re = new RegExp(
        String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${IDENT})\s+enable\s+row\s+level\s+security`,
        "gi"
      );
      for (const m of matchAll(re, text)) {
        const t = tableKey(m[1] ?? "");
        rlsEnabled.add(`${t.schema}.${t.name}`);
      }
    }
    for (const file of sqlFiles) {
      const view = addedView(file);
      const text = view.text.replace(/--[^\n]*/g, (s) => " ".repeat(s.length));
      const create = new RegExp(
        String.raw`create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(${IDENT})\s*\(`,
        "gi"
      );
      for (const m of matchAll(create, text)) {
        const t = tableKey(m[1] ?? "");
        if (t.schema !== "public") continue;
        if (rlsEnabled.has(`${t.schema}.${t.name}`)) continue;
        const line = view.lineAt(m.index);
        findings.push(
          makeFinding(
            this,
            file.path,
            line,
            `Table \`${t.name}\` is created in the public schema without \`enable row level security\` in this change. Anyone with your anon key can read and write it through the Supabase API.`,
            `Add \`alter table public.${t.name} enable row level security;\` and a policy scoped to the owner, e.g. \`using (auth.uid() = user_id)\`.`,
            file.isNew ? 0.85 : 0.75
          )
        );
      }
      const disable = new RegExp(
        String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${IDENT})\s+disable\s+row\s+level\s+security`,
        "gi"
      );
      for (const m of matchAll(disable, text)) {
        const t = tableKey(m[1] ?? "");
        findings.push(
          makeFinding(
            this,
            file.path,
            view.lineAt(m.index),
            `Row level security is turned off for \`${t.name}\`. Every row becomes readable and writable with the anon key.`,
            "Keep RLS enabled and add policies for the access you need instead of disabling it.",
            0.9
          )
        );
      }
      const policy = /create\s+policy\s+("[^"]*"|\w+)\s+on\s+([^\s(]+)([\s\S]*?);/gi;
      for (const m of matchAll(policy, text)) {
        const body = m[3] ?? "";
        const permissive = /\b(using|with\s+check)\s*\(\s*true\s*\)/i.exec(body);
        if (!permissive) continue;
        const forMatch = /\bfor\s+(all|select|insert|update|delete)\b/i.exec(body);
        const action = (forMatch?.[1] ?? "all").toLowerCase();
        const t = tableKey(m[2] ?? "");
        const line = view.lineAt(m.index + (m[0].indexOf(permissive[0]) || 0));
        if (action === "select") {
          findings.push(
            makeFinding(
              this,
              file.path,
              line,
              `Policy ${m[1] ?? ""} lets anyone read every row of \`${t.name}\` (\`using (true)\`). Fine for public content, a leak for anything per-user.`,
              "If rows belong to users, scope the policy: `using (auth.uid() = user_id)`. If the data is public on purpose, ignore this.",
              0.6,
              line,
              "medium"
            )
          );
        } else {
          findings.push(
            makeFinding(
              this,
              file.path,
              line,
              `Policy ${m[1] ?? ""} allows ${action === "all" ? "any operation" : action} on \`${t.name}\` for every caller (\`${permissive[0]}\`). RLS is on but does nothing.`,
              "Replace `true` with a real condition, e.g. `auth.uid() = user_id`, and restrict the role with `to authenticated`.",
              0.9
            )
          );
        }
      }
    }
    return findings;
  }
};

// src/rules/missing-auth.ts
var AUTH_SIGNALS = [
  /\bauth\s*\(\s*\)/,
  // Clerk / Auth.js v5
  /\bgetServerSession\s*\(/,
  /\bcurrentUser\s*\(/,
  /\.auth\.(getUser|getSession|getClaims)\s*\(/,
  // Supabase
  /\bgetAuth\s*\(/,
  /\b(require|ensure|check|verify|assert|with|get|validate)(Auth|User|Session|Admin|Role|Permission|ApiKey|Token|Owner|Member)\w*\s*\(/i,
  /\b(get|fetch|load)(Current)?(User|Session|Viewer)\s*\(/i,
  /\bvalidateRequest\s*\(/,
  /\bjwt\.verify\s*\(/,
  /\bjwtVerify\s*\(/,
  /\bverifyToken\w*\s*\(/i,
  /['"]authorization['"]/i,
  /\bCRON_SECRET\b/,
  /\bisAuthenticated\b/,
  /\bauthenticate\w*\s*\(/i,
  /\bunstable_getServerSession\s*\(/,
  /\bgetToken\s*\(/,
  /\bpassport\.authenticate\b/,
  /\bkinde\w*|getKindeServerSession/,
  /\bwithApiAuthRequired\b|\bgetAccessToken\s*\(/
  // Auth0
];
var PUBLIC_PATH = /(^|\/|\[)(webhooks?|auth|login|log-in|signin|sign-in|signup|sign-up|register|logout|sign-out|callback|oauth|health|healthz|status|og|contact|newsletter|subscribe|waitlist|feedback|public|track|telemetry)(\/|\]|\.|$)/i;
var ID2 = "missing-auth";
var missingAuth = {
  id: ID2,
  severity: "high",
  title: "API route or server action without an auth check",
  whyItMatters: "Route handlers and server actions are public HTTP endpoints. Hiding the button in the UI does not stop anyone from calling them with curl. Every handler that changes data has to check who is calling.",
  fixExample: {
    bad: `export async function POST(req: Request) {
  const { id } = await req.json();
  await db.project.delete({ where: { id } });
  return Response.json({ ok: true });
}`,
    good: `export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { id } = await req.json();
  await db.project.delete({ where: { id, ownerId: userId } });
  return Response.json({ ok: true });
}`
  },
  docsSlug: "missing-auth",
  detect(input2) {
    const findings = [];
    for (const file of input2.files) {
      if (PUBLIC_PATH.test(file.path)) continue;
      const view = fullView(file);
      if (!view) continue;
      const code = stripComments(view.text);
      const sites = findMutatingHandlers(file, { ...view, text: code });
      if (sites.length === 0) continue;
      if (AUTH_SIGNALS.some((re) => re.test(code))) continue;
      for (const site of sites) {
        if (/^[A-Z]+$/.test(site.kind) && PUBLIC_PATH.test(site.name)) continue;
        const line = view.lineAt(site.offset);
        if (!isAddedLine(file, line)) continue;
        const what = site.kind === "action" ? `Server action \`${site.name}\`` : site.kind === "default" ? "This API route" : `\`${site.kind}\` handler${site.name !== site.kind ? ` for \`${site.name}\`` : ""}`;
        findings.push(
          makeFinding(
            this,
            file.path,
            line,
            `${what} changes state but nothing in the file checks who the caller is. Anyone can call it directly.`,
            "Get the current user at the top of the handler (`auth()`, `getServerSession()`, `supabase.auth.getUser()`) and return 401 when there is none. If middleware already protects this path, you can ignore this.",
            0.65
          )
        );
      }
    }
    return findings;
  }
};

// src/rules/webhook-signature.ts
var VERIFY_SIGNALS = [
  /\.webhooks\.constructEvent(Async)?\s*\(/,
  // Stripe
  /\bconstructEvent(Async)?\s*\(/,
  /\bverifyWebhook\w*\s*\(/i,
  // Clerk, generic helpers
  /\bnew\s+Webhook\s*\(/,
  // svix / standardwebhooks
  /\bwh\.verify\s*\(|\bwebhook\.verify\s*\(/i,
  /\.webhooks\.(verify|unwrap|verifyAndReceive)\s*\(/,
  // Octokit, Dodo SDK
  /\bverifySignature\w*\s*\(/i,
  /\bvalidateSignature\w*\s*\(/i,
  /\bcheckSignature\w*\s*\(/i,
  /\bverify(Hmac|Webhook|Github|Stripe|Clerk|Dodo)\w*\s*\(/i,
  /\bcreateHmac\s*\(/,
  /\bcrypto\.subtle\.(verify|sign)\s*\(/,
  /\btimingSafeEqual\s*\(/,
  /\bvalidateEvent\s*\(/,
  /\bWebhooks\s*\(\s*\{\s*secret/
  // @octokit/webhooks
];
var PROVIDERS = [
  {
    name: "Stripe",
    test: /stripe/i,
    fix: "Read the raw body with `await req.text()` and call `stripe.webhooks.constructEvent(body, req.headers.get('stripe-signature')!, process.env.STRIPE_WEBHOOK_SECRET!)` before trusting the event."
  },
  {
    name: "GitHub",
    test: /github|x-hub-signature|octokit/i,
    fix: "Verify `x-hub-signature-256` with an HMAC-SHA256 of the raw body and your webhook secret (`@octokit/webhooks` `verify()`), compared with `timingSafeEqual`."
  },
  {
    name: "Clerk",
    test: /clerk|svix/i,
    fix: "Use `verifyWebhook(req)` from `@clerk/nextjs/webhooks`, or svix `new Webhook(secret).verify(body, headers)` with the `svix-id`, `svix-timestamp` and `svix-signature` headers."
  },
  {
    name: "Dodo Payments",
    test: /dodo/i,
    fix: "Verify the `webhook-id`, `webhook-timestamp` and `webhook-signature` headers with standardwebhooks `new Webhook(secret).verify(rawBody, headers)` or the SDK's `client.webhooks.unwrap()`."
  }
];
var GENERIC_FIX = "Compute an HMAC of the raw request body with a shared secret and compare it to the signature header using `crypto.timingSafeEqual`. Reject the request when it does not match.";
var READS_BODY = /\b(req|request)\.(json|text|formData|arrayBuffer|body)\b|\bawait\s+buffer\s*\(/;
function isWebhookHandler(file, code) {
  if (/webhook/i.test(file.path)) return true;
  return /\b(?:app|router)\.post\s*\(\s*['"`][^'"`]*webhook/i.test(code);
}
var webhookSignature = {
  id: "webhook-signature",
  severity: "critical",
  title: "Webhook handler without signature verification",
  whyItMatters: "Webhook URLs are not secret. Without checking the signature, anyone can POST a fake `checkout.session.completed` or `user.created` event and your app will grant access, credit an account, or create users.",
  fixExample: {
    bad: `export async function POST(req: Request) {
  const event = await req.json();
  if (event.type === "checkout.session.completed") await grantAccess(event.data.object);
  return new Response("ok");
}`,
    good: `export async function POST(req: Request) {
  const body = await req.text();
  const sig = req.headers.get("stripe-signature")!;
  const event = stripe.webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET!);
  if (event.type === "checkout.session.completed") await grantAccess(event.data.object);
  return new Response("ok");
}`
  },
  docsSlug: "webhook-signature",
  detect(input2) {
    const findings = [];
    for (const file of input2.files) {
      if (!CODE_FILE.test(file.path)) continue;
      const view = fullView(file);
      if (!view) continue;
      const code = stripComments(view.text);
      if (!isWebhookHandler(file, code)) continue;
      if (!READS_BODY.test(code)) continue;
      if (VERIFY_SIGNALS.some((re) => re.test(code))) continue;
      let sites = findMutatingHandlers(file, { ...view, text: code });
      if (sites.length === 0) {
        sites = [...matchAll(/export\s+(?:default\s+)?(?:async\s+)?function\b/g, code)].map(
          (m) => ({ kind: "fn", name: "handler", offset: m.index })
        );
      }
      const site = sites[0];
      if (!site) continue;
      const line = view.lineAt(site.offset);
      if (!isAddedLine(file, line)) continue;
      const provider = PROVIDERS.find((p) => p.test.test(code) || p.test.test(file.path));
      findings.push(
        makeFinding(
          this,
          file.path,
          line,
          `${provider ? `${provider.name} webhook` : "Webhook"} handler reads the request body but never verifies the signature. Anyone who finds this URL can send forged events.`,
          provider?.fix ?? GENERIC_FIX,
          0.85
        )
      );
    }
    return findings;
  }
};

// src/rules/leaked-secret.ts
var KNOWN_KEYS = [
  { name: "AWS access key ID", re: /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/g },
  { name: "Stripe live secret key", re: /\b(sk_live_[0-9a-zA-Z]{24,})\b/g },
  { name: "Stripe live restricted key", re: /\b(rk_live_[0-9a-zA-Z]{24,})\b/g },
  { name: "Stripe webhook signing secret", re: /\b(whsec_[0-9a-zA-Z+/=]{32,})/g },
  { name: "GitHub token", re: /\b(gh[pousr]_[A-Za-z0-9]{36,})\b/g },
  { name: "GitHub fine-grained token", re: /\b(github_pat_[A-Za-z0-9_]{60,})\b/g },
  { name: "Anthropic API key", re: /\b(sk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{80,})/g },
  {
    name: "OpenAI API key",
    re: /\b(sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,})/g
  },
  { name: "OpenAI project key", re: /\b(sk-proj-[A-Za-z0-9_-]{80,})/g },
  { name: "Slack token", re: /\b(xox[baprs]-[0-9A-Za-z-]{20,})\b/g },
  {
    name: "Slack webhook URL",
    re: /(https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,})/g
  },
  { name: "Google API key", re: /\b(AIza[0-9A-Za-z_-]{35})\b/g },
  { name: "SendGrid API key", re: /\b(SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})\b/g },
  { name: "Twilio API key", re: /\b(SK[0-9a-f]{32})\b/g },
  { name: "Supabase secret key", re: /\b(sb_secret_[A-Za-z0-9_-]{20,})/g },
  { name: "Resend API key", re: /\b(re_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,})\b/g },
  { name: "npm token", re: /\b(npm_[A-Za-z0-9]{36})\b/g },
  {
    name: "Private key",
    re: /(-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----)/g
  }
];
var PLACEHOLDER = /(x{4,}|\*{3,}|\.\.\.|<[^>]*>|\$\{|\{\{|example|sample|placeholder|dummy|changeme|change_me|your[_-]|my[_-]?(secret|key|token)|redacted|replace|insert|fake|mock|todo|lorem|test|xxx|000000|123456|abcdef)/i;
function isPlaceholder(value) {
  if (PLACEHOLDER.test(value)) return true;
  if (new Set(value).size <= 4) return true;
  return false;
}
function isServiceRoleJwt(token) {
  const payload = token.split(".")[1];
  if (!payload) return false;
  try {
    const json = Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
      "utf8"
    );
    return /"role"\s*:\s*"service_role"/.test(json);
  } catch {
    return false;
  }
}
var SECRET_NAME = /(secret|token|api_?key|apikey|access_?key|private_?key|password|passwd|pwd|client_?secret|auth_?token|signing_?key|credentials?)/i;
var NOT_SECRET_NAME = /(public|publishable|anon|_url$|_id$|^next_public|placeholder|name$|path$)/i;
var ASSIGNMENT_CODE = /([A-Za-z_][\w.-]*)["']?\s*[:=]\s*["'`]([^"'`\s]{16,})["'`]/g;
var ASSIGNMENT_ENV = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*["']?([^"'\s#]{16,})["']?\s*(?:#.*)?$/;
function isEnvFile(path) {
  const base = path.split("/").pop() ?? path;
  return /^\.env(\..+)?$/.test(base) || /\.env$/.test(base);
}
function isEnvTemplate(path) {
  return /\.(example|sample|template|dist|defaults?)$/i.test(path);
}
function scanLine(rule, file, line, content, out) {
  const seen = /* @__PURE__ */ new Set();
  for (const key of KNOWN_KEYS) {
    key.re.lastIndex = 0;
    let m;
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
          0.95
        )
      );
    }
  }
  for (const m of content.matchAll(
    /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g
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
        0.95
      )
    );
  }
  for (const m of content.matchAll(
    /\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|amqps?):\/\/[^:\s/@'"`]+:([^@\s'"`]+)@[^\s'"`]+)/g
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
        0.85
      )
    );
  }
  const assignments = [];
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
    if (/^[a-z]+([A-Z][a-z]+)+$/.test(value) || /^[a-z]+([-_.:][a-z0-9]+)*$/.test(value)) continue;
    if (/^(sk|pk|rk)_test_/.test(value)) continue;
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
        "high"
      )
    );
  }
}
var leakedSecret = {
  id: "leaked-secret",
  severity: "critical",
  title: "Secret committed to the repo",
  whyItMatters: "A key in git is a key in every clone, fork, CI log and backup, forever. Bots scan public GitHub for new keys within minutes. Deleting the line in a later commit does not remove it from history.",
  fixExample: {
    bad: `const stripe = new Stripe("sk_live_51H...");`,
    good: `const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);`
  },
  docsSlug: "leaked-secret",
  detect(input2) {
    const findings = [];
    for (const file of input2.files) {
      if (isEnvTemplate(file.path)) continue;
      for (const added of file.addedLines) {
        if (added.content.length > 2e3) continue;
        scanLine(this, file, added.line, added.content, findings);
      }
    }
    return findings;
  }
};

// src/rules/unbounded-llm-call.ts
var CALLS = [
  {
    sdk: "OpenAI",
    re: /\.chat\.completions\.create\s*\(/g,
    limit: /\b(max_tokens|max_completion_tokens)\s*:/,
    limitName: "max_completion_tokens"
  },
  {
    sdk: "OpenAI",
    re: /\.responses\.create\s*\(/g,
    limit: /\bmax_output_tokens\s*:/,
    limitName: "max_output_tokens"
  },
  {
    sdk: "Anthropic",
    re: /\.messages\.(?:create|stream)\s*\(/g,
    limit: /\bmax_tokens\s*:/,
    limitName: "max_tokens"
  },
  {
    sdk: "AI SDK",
    re: /\b(?:generateText|streamText|generateObject|streamObject)\s*\(/g,
    limit: /\b(maxTokens|maxOutputTokens)\s*:/,
    limitName: "maxOutputTokens"
  }
];
var RATE_LIMIT_SIGNALS = /rate.?limit|ratelimit|limiter|throttle|quota|budget|credits?\b|upstash|@arcjet|arcjet|slidingWindow|tokenBucket|maxRequests/i;
var unboundedLlmCall = {
  id: "unbounded-llm-call",
  severity: "medium",
  title: "LLM call without a token limit or rate limit",
  whyItMatters: "An LLM endpoint without limits is a direct line from strangers to your credit card. One script looping on your route, or one prompt that makes the model ramble, can run up hundreds of dollars overnight.",
  fixExample: {
    bad: `export async function POST(req: Request) {
  const { prompt } = await req.json();
  const res = await openai.chat.completions.create({ model: "gpt-4o", messages: [{ role: "user", content: prompt }] });
  return Response.json(res.choices[0].message);
}`,
    good: `export async function POST(req: Request) {
  const { success } = await ratelimit.limit(userId);
  if (!success) return new Response("Too many requests", { status: 429 });
  const { prompt } = await req.json();
  const res = await openai.chat.completions.create({
    model: "gpt-4o",
    max_completion_tokens: 1024,
    messages: [{ role: "user", content: prompt }],
  });
  return Response.json(res.choices[0].message);
}`
  },
  docsSlug: "unbounded-llm-call",
  detect(input2) {
    const findings = [];
    for (const file of input2.files) {
      if (!CODE_FILE.test(file.path)) continue;
      const view = addedView(file);
      const code = stripComments(view.text);
      const inLiteral = literalChecker(code);
      let firstCallLine;
      for (const kind of CALLS) {
        for (const m of matchAll(kind.re, code)) {
          if (inLiteral(m.index)) continue;
          const open = m.index + m[0].length - 1;
          const args = extractParenArgs(code, open);
          if (args === void 0) continue;
          const trimmed = args.trim();
          if (!trimmed.startsWith("{")) continue;
          if (!/\bmodel\s*:/.test(trimmed)) continue;
          if (/\.\.\.\s*\w/.test(trimmed)) continue;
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
              view.lineAt(m.index + m[0].length + args.length)
            )
          );
        }
      }
      if (firstCallLine === void 0) continue;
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
          0.6
        )
      );
    }
    return findings;
  }
};

// src/rules/missing-input-validation.ts
var BODY_READ = /await\s+(?:req|request)\.(?:json|formData)\s*\(\s*\)|\b(?:req|request)\.body\b|\bformData\.get\s*\(/g;
var VALIDATION_SIGNALS = [
  /\bfrom\s+['"](zod|zod\/v4|yup|valibot|joi|superstruct|ajv|typia|arktype|@sinclair\/typebox|class-validator|@effect\/schema|effect)['"]/,
  /\bz\.(object|string|number|array|enum|union|discriminatedUnion|coerce)\s*\(/,
  /\.safeParse(Async)?\s*\(/,
  /(?<!JSON)\.parse(Async)?\s*\(/,
  /\bvalidate\w*\s*\(/i,
  /\bassert\w*\s*\(/i,
  /\bv\.(parse|safeParse|object)\s*\(/,
  /\bis\w+Valid\w*\s*\(/i,
  /\btypeof\s+[\w.?[\]'"]+\s*[!=]==?\s*['"](string|number|boolean|object)['"]/,
  /\bNumber\.isFinite\s*\(|\bNumber\.isInteger\s*\(/,
  /\bschema\b/i,
  /\bnext-safe-action\b|\bcreateSafeActionClient\b|\bactionClient\b/,
  /\bzfd\b|\bzod-form-data\b/
];
var missingInputValidation = {
  id: "missing-input-validation",
  severity: "medium",
  title: "Request body used without validation",
  whyItMatters: 'TypeScript types vanish at runtime. A handler that trusts `await req.json()` will happily accept extra fields (`role: "admin"`), wrong types, or huge payloads, and pass them straight to your database.',
  fixExample: {
    bad: `export async function POST(req: Request) {
  const body = await req.json();
  await db.user.update({ where: { id }, data: body });
}`,
    good: `const Body = z.object({ name: z.string().min(1).max(100) });

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return new Response("Bad request", { status: 400 });
  await db.user.update({ where: { id }, data: parsed.data });
}`
  },
  docsSlug: "missing-input-validation",
  detect(input2) {
    const findings = [];
    for (const file of input2.files) {
      if (/webhook/i.test(file.path)) continue;
      const view = fullView(file);
      if (!view) continue;
      const code = stripComments(view.text);
      const handlers = findMutatingHandlers(file, { ...view, text: code });
      if (handlers.length === 0) continue;
      if (VALIDATION_SIGNALS.some((re) => re.test(code))) continue;
      BODY_READ.lastIndex = 0;
      const read = BODY_READ.exec(code);
      if (!read) continue;
      if (read[0].startsWith("formData") && !isServerActionFile(code)) continue;
      const line = view.lineAt(read.index);
      if (!isAddedLine(file, line)) continue;
      findings.push(
        makeFinding(
          this,
          file.path,
          line,
          "Request input is read and used without any validation in this file. Callers can send any shape, type, or size.",
          "Parse the input with a schema (`z.object({...}).safeParse(body)`) and return 400 on failure. Only pass `parsed.data` onward.",
          0.6
        )
      );
    }
    return findings;
  }
};

// src/rules/dangerous-pattern.ts
var SQL_WORDS = /\b(select|insert\s+into|update|delete\s+from|where|from|values|order\s+by)\b/i;
var REQUEST_SOURCE = /\b(searchParams\.get\s*\(|nextUrl\.searchParams|req\.query|request\.query|req\.params|params\.get\s*\(|query\.(next|redirect|redirectTo|redirect_to|returnTo|return_to|url|callbackUrl|callback|to|dest|destination|continue)\b|body\.(next|redirect|redirectTo|returnTo|url|callbackUrl)\b|location\.(search|hash)|formData\.get\s*\()/;
var USER_DATA = /\b(searchParams|params|query|req|request|body|input|formData|userInput|comment|comments|message|bio|description|review|post\.(body|content)|user\.\w+)\b/;
var SANITIZED = /\b(DOMPurify|sanitize\w*|purify|xss|escape\w*|sanitizeHtml|insane)\b/i;
var dangerousPattern = {
  id: "dangerous-pattern",
  severity: "high",
  title: "Dangerous code pattern (eval, SQL built from strings, unsafe HTML, open redirect)",
  whyItMatters: "These patterns turn input into code: string-built SQL becomes SQL injection, eval runs attacker code, unsanitised HTML becomes stored XSS, and redirecting to a URL from the query string lets phishers borrow your domain.",
  fixExample: {
    bad: `const rows = await db.query(\`SELECT * FROM users WHERE email = '\${email}'\`);`,
    good: `const rows = await db.query("SELECT * FROM users WHERE email = $1", [email]);`
  },
  docsSlug: "dangerous-pattern",
  detect(input2) {
    const findings = [];
    for (const file of input2.files) {
      if (!CODE_FILE.test(file.path)) continue;
      const view = addedView(file);
      const code = stripComments(view.text);
      const inLiteral = literalChecker(code);
      const codeMatches = (re, t) => [...matchAll(re, t)].filter((m) => !inLiteral(m.index));
      const add = (offset, message, fix, confidence) => {
        findings.push(makeFinding(this, file.path, view.lineAt(offset), message, fix, confidence));
      };
      for (const m of codeMatches(/(?<![\w.$])(eval|new\s+Function)\s*\(/g, code)) {
        const args = extractParenArgs(code, m.index + m[0].length - 1);
        if (args === void 0) continue;
        const a = args.trim();
        if (a === "" || /^(['"])[^'"]*\1$/.test(a)) continue;
        add(
          m.index,
          `\`${(m[1] ?? "eval").replace(/\s+/g, " ")}\` runs a dynamic string as code. If any part of it comes from a user, they can run arbitrary JavaScript on your server.`,
          "Remove the eval. Use `JSON.parse` for data, a lookup table for dynamic behaviour, or a sandboxed expression parser.",
          0.85
        );
      }
      for (const m of codeMatches(
        /\b(exec|execSync)\s*\(\s*(`[^`]*\$\{|(['"])[^'"]*\3\s*\+)/g,
        code
      )) {
        add(
          m.index,
          "Shell command built with string interpolation. Input containing `;` or `$(...)` runs extra commands.",
          "Use `execFile`/`spawn` with an argument array instead of a command string.",
          0.8
        );
      }
      const sqlVars = /* @__PURE__ */ new Set();
      for (const m of codeMatches(
        /(?:const|let|var)\s+(\w+)\s*=\s*(`[^`]*\$\{[^`]*`|(['"])[^'"]*\3\s*\+)/g,
        code
      )) {
        if (SQL_WORDS.test(m[2] ?? "") && m[1]) sqlVars.add(m[1]);
      }
      for (const m of codeMatches(
        /\.(query|execute|raw|unsafe|\$queryRawUnsafe|\$executeRawUnsafe|exec)\s*\(/g,
        code
      )) {
        const args = extractParenArgs(code, m.index + m[0].length - 1);
        if (args === void 0) continue;
        const first = args.trim();
        const interpolated = (/^`[^`]*\$\{/.test(first) || /^(['"])[^'"]*\1\s*\+/.test(first)) && SQL_WORDS.test(first);
        const viaVar = /^\w+/.exec(first)?.[0];
        const unsafeApi = /Unsafe|unsafe/.test(m[1] ?? "");
        if (interpolated || viaVar !== void 0 && sqlVars.has(viaVar) && /^\w+\s*(,|$)/.test(first)) {
          add(
            m.index,
            "SQL query built by inserting values into the string. A value containing a quote changes the query (SQL injection).",
            "Pass values as parameters (`$1`, `?`) or use a tagged template the driver escapes (`sql\\`...\\``, Prisma `$queryRaw\\`...\\``).",
            unsafeApi ? 0.9 : 0.8
          );
        }
      }
      for (const m of codeMatches(/dangerouslySetInnerHTML\s*=\s*\{\s*\{\s*__html\s*:/g, code)) {
        const rest = code.slice(m.index + m[0].length, m.index + m[0].length + 300);
        const expr = (/^([^}]*)\}/.exec(rest)?.[1] ?? rest).trim();
        if (/^(['"`])[^$]*\1$/.test(expr)) continue;
        if (SANITIZED.test(expr) || /JSON\.stringify/.test(expr)) continue;
        if (!USER_DATA.test(expr)) continue;
        add(
          m.index,
          `\`dangerouslySetInnerHTML\` renders \`${expr.slice(0, 60)}\` without sanitising it. If that text came from a user, it can carry a \`<script>\` or \`onerror=\` payload (XSS).`,
          "Render it as text (`{value}`), or sanitise first: `{ __html: DOMPurify.sanitize(value) }`.",
          0.75
        );
      }
      const tainted = /* @__PURE__ */ new Set();
      for (const m of codeMatches(/(?:const|let|var)\s+(\w+)\s*=\s*([^;\n]+)/g, code)) {
        if (m[1] && REQUEST_SOURCE.test(m[2] ?? "")) tainted.add(m[1]);
      }
      const isChecked = (name) => new RegExp(
        String.raw`\b${name}\??\.startsWith\s*\(\s*['"]\/|(safe|allowed|valid|trusted)\w*\s*\([^)]*\b${name}\b|\b${name}\b[^;\n]*\b(includes|has)\s*\(|new\s+URL\s*\(\s*${name}[^)]*\)\.(origin|host)`,
        "i"
      ).test(code);
      const redirectCall = /\b(redirect|permanentRedirect|NextResponse\.redirect|Response\.redirect|res\.redirect|location\.assign|location\.replace|router\.push|router\.replace)\s*\(/g;
      for (const m of codeMatches(redirectCall, code)) {
        const args = extractParenArgs(code, m.index + m[0].length - 1);
        if (args === void 0) continue;
        const target = args.split(/,(?![^(]*\))/)[0] ?? "";
        if (/^\s*['"`]\//.test(target)) continue;
        const direct = REQUEST_SOURCE.test(target);
        const viaVar = [...tainted].find(
          (v) => new RegExp(String.raw`(^|[^\w.])${v}\b`).test(target)
        );
        if (!direct && viaVar === void 0) continue;
        if (viaVar !== void 0 && isChecked(viaVar)) continue;
        add(
          m.index,
          "Redirect target comes from the request. An attacker can link to your site with `?next=https://evil.example` and your domain forwards the victim there.",
          "Only redirect to relative paths you control: check `target.startsWith('/') && !target.startsWith('//')`, or map an allowlisted key to a URL.",
          0.8
        );
      }
      for (const m of codeMatches(/\b(?:window\.)?location(?:\.href)?\s*=\s*([^;\n]+)/g, code)) {
        const rhs = m[1] ?? "";
        const viaVar = [...tainted].find((v) => new RegExp(String.raw`(^|[^\w.])${v}\b`).test(rhs));
        if (!REQUEST_SOURCE.test(rhs) && (viaVar === void 0 || isChecked(viaVar))) continue;
        add(
          m.index,
          "`location` is set from a URL parameter. That is an open redirect, and with `javascript:` URLs it is XSS.",
          "Accept only relative paths (`startsWith('/') && !startsWith('//')`) before navigating.",
          0.8
        );
      }
    }
    return findings;
  }
};

// src/rules/next-public-secret.ts
var PUBLIC_PREFIX = /\b(NEXT_PUBLIC_|VITE_|EXPO_PUBLIC_|REACT_APP_|PUBLIC_)([A-Z0-9_]+)\b/g;
var SENSITIVE_NAME = /(SECRET|PRIVATE|SERVICE_ROLE|SERVICE_KEY|PASSWORD|PASSWD|DATABASE_URL|DB_URL|POSTGRES_URL|POSTGRES_PRISMA_URL|MONGODB_URI|REDIS_URL|CONNECTION_STRING|ADMIN_KEY|ADMIN_TOKEN|SIGNING_KEY|(OPENAI|ANTHROPIC|GROQ|MISTRAL|COHERE|REPLICATE|RESEND|SENDGRID|TWILIO|POSTMARK|ELEVENLABS|PERPLEXITY|TOGETHER|DEEPSEEK|XAI|GEMINI|FIREWORKS|OPENROUTER|HUGGINGFACE|HF)_(API_)?(KEY|TOKEN)|STRIPE_(SECRET|RESTRICTED|WEBHOOK)|GITHUB_(TOKEN|PAT)|AWS_SECRET|SUPABASE_SERVICE)/;
var SAFE_NAME = /(PUBLISHABLE|ANON_KEY|PUBLIC_KEY|SITE_KEY|_URL_PUBLIC)/;
var SECRET_VALUE = /^(sk_live_|rk_live_|sk-ant-|sk-proj-|sk-[A-Za-z0-9]{20,}|whsec_|sb_secret_|ghp_|github_pat_|postgres(ql)?:\/\/[^:]+:[^@]+@)/;
function jwtRole(value) {
  const payload = value.split(".")[1];
  if (!payload) return void 0;
  try {
    const json = Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
      "utf8"
    );
    return /"role"\s*:\s*"(\w+)"/.exec(json)?.[1];
  } catch {
    return void 0;
  }
}
var nextPublicSecret = {
  id: "next-public-secret",
  severity: "critical",
  title: "Server secret exposed through NEXT_PUBLIC_",
  whyItMatters: "Anything prefixed `NEXT_PUBLIC_` (or `VITE_`, `EXPO_PUBLIC_`, `REACT_APP_`) is copied into the JavaScript bundle sent to every visitor. A service-role key or OpenAI key there is readable in DevTools by anyone.",
  fixExample: {
    bad: `// .env
NEXT_PUBLIC_OPENAI_API_KEY=sk-...

// app/page.tsx
const openai = new OpenAI({ apiKey: process.env.NEXT_PUBLIC_OPENAI_API_KEY });`,
    good: `// .env
OPENAI_API_KEY=sk-...

// app/api/chat/route.ts (server only)
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });`
  },
  docsSlug: "next-public-secret",
  detect(input2) {
    const findings = [];
    for (const file of input2.files) {
      if (/\.(md|mdx|txt)$/i.test(file.path)) continue;
      const reported = /* @__PURE__ */ new Set();
      const inLiteral = CODE_FILE.test(file.path) ? literalChecker(addedView(file).text) : () => false;
      let base = 0;
      for (const added of file.addedLines) {
        const lineStart = base;
        base += added.content.length + 1;
        PUBLIC_PREFIX.lastIndex = 0;
        let m;
        while ((m = PUBLIC_PREFIX.exec(added.content)) !== null) {
          const prefix = m[1] ?? "";
          const rest = m[2] ?? "";
          const full = `${prefix}${rest}`;
          if (reported.has(full)) continue;
          if (inLiteral(lineStart + m.index)) continue;
          const after = added.content.slice(m.index + full.length);
          const value = /^\s*[=:]\s*["']?([^"'\s,]+)/.exec(after)?.[1] ?? "";
          const role = value.startsWith("eyJ") ? jwtRole(value) : void 0;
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
              secretValue ? `\`${full}\` holds a server secret, and the \`${prefix}\` prefix ships it to every browser in the client bundle.` : `\`${full}\` looks like a server-only secret, but the \`${prefix}\` prefix ships it to every browser in the client bundle.`,
              `Rename it to \`${serverName}\` (no public prefix), read it only in server code (route handlers, server actions), and rotate the key if this was ever deployed.`,
              secretValue ? 0.95 : 0.85
            )
          );
        }
      }
    }
    return findings;
  }
};

// src/rules/index.ts
var rules = [
  leakedSecret,
  nextPublicSecret,
  supabaseRls,
  webhookSignature,
  missingAuth,
  dangerousPattern,
  missingInputValidation,
  unboundedLlmCall
];

// src/types.ts
var SEVERITIES = ["critical", "high", "medium", "low", "info"];

// src/engine.ts
function severityRank(s) {
  return SEVERITIES.length - SEVERITIES.indexOf(s);
}
function isSeverity(value) {
  return SEVERITIES.includes(value);
}
function atLeast(s, threshold) {
  return severityRank(s) >= severityRank(threshold);
}
function selectRules(ids) {
  if (!ids || ids.length === 0) return rules;
  const unknown = ids.filter((id) => !rules.some((r) => r.id === id));
  if (unknown.length > 0) throw new Error(`Unknown rule id(s): ${unknown.join(", ")}`);
  return rules.filter((r) => ids.includes(r.id));
}
function runRules(input2, options = {}) {
  const minConfidence = options.minConfidence ?? 0;
  const findings = [];
  for (const rule of selectRules(options.rules)) {
    for (const f of rule.detect(input2)) {
      if (f.confidence >= minConfidence) findings.push(f);
    }
  }
  const seen = /* @__PURE__ */ new Set();
  return findings.filter((f) => {
    const key = `${f.ruleId}|${f.file}|${f.startLine}|${f.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort(
    (a, b) => severityRank(b.severity) - severityRank(a.severity) || a.file.localeCompare(b.file) || a.startLine - b.startLine
  );
}
function checkDiff(diffText, options = {}) {
  const files = parseDiff(diffText, options);
  return runRules({ files }, options);
}

// src/format.ts
var COLORS = {
  critical: "\x1B[1;31m",
  high: "\x1B[31m",
  medium: "\x1B[33m",
  low: "\x1B[36m",
  info: "\x1B[2m"
};
var RESET = "\x1B[0m";
var DIM = "\x1B[2m";
var BOLD = "\x1B[1m";
function summarize(findings) {
  const counts = /* @__PURE__ */ new Map();
  for (const f of findings) counts.set(f.severity, (counts.get(f.severity) ?? 0) + 1);
  const parts = [...counts.entries()].map(([s, n]) => `${n} ${s}`);
  const files = new Set(findings.map((f) => f.file)).size;
  return `${findings.length} finding${findings.length === 1 ? "" : "s"} (${parts.join(", ")}) in ${files} file${files === 1 ? "" : "s"}`;
}
function formatText(findings, options = {}) {
  const c = (code, s) => options.color ? `${code}${s}${RESET}` : s;
  if (findings.length === 0) return "No findings.\n";
  const out = [];
  for (const f of findings) {
    const loc = f.startLine === f.endLine ? `${f.startLine}` : `${f.startLine}-${f.endLine}`;
    out.push(
      `${c(COLORS[f.severity], f.severity.toUpperCase().padEnd(8))} ${c(BOLD, `${f.file}:${loc}`)}  ${c(DIM, f.ruleId)}`
    );
    out.push(`  ${f.message}`);
    out.push(`  ${c(DIM, "fix:")} ${f.fix}`);
    out.push("");
  }
  out.push(summarize(findings));
  return out.join("\n") + "\n";
}
function escapeData(s) {
  return s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}
function escapeProperty(s) {
  return escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
}
function formatGithubAnnotations(findings) {
  return findings.map((f) => {
    const level = f.severity === "critical" || f.severity === "high" ? "error" : f.severity === "medium" ? "warning" : "notice";
    const title = rules.find((r) => r.id === f.ruleId)?.title ?? f.ruleId;
    const props = [
      `file=${escapeProperty(f.file)}`,
      `line=${f.startLine}`,
      `endLine=${f.endLine}`,
      `title=${escapeProperty(`[${f.severity}] ${title}`)}`
    ].join(",");
    return `::${level} ${props}::${escapeData(`${f.message}

Fix: ${f.fix}`)}`;
  }).join("\n");
}
function mdCell(s) {
  return s.replace(/\|/g, "\\|").replace(/\n/g, " ");
}
function formatMarkdownSummary(findings, options = {}) {
  const lines = ["## Cirvix rules", ""];
  if (findings.length === 0) {
    lines.push("No findings in this diff.", "");
    return lines.join("\n");
  }
  lines.push(summarize(findings) + ".");
  if (options.failOn) {
    lines.push(
      "",
      options.failed ? `Failing: at least one finding is \`${options.failOn}\` or worse.` : `Not failing: nothing at \`${options.failOn}\` or worse.`
    );
  }
  lines.push("", "| Severity | Rule | Location | Finding |", "| --- | --- | --- | --- |");
  for (const f of findings) {
    const loc = `${f.file}:${f.startLine}`;
    const link = options.blobUrl ? `[\`${mdCell(loc)}\`](${options.blobUrl}/${f.file.split("/").map(encodeURIComponent).join("/")}#L${f.startLine})` : `\`${mdCell(loc)}\``;
    lines.push(`| ${f.severity} | \`${f.ruleId}\` | ${link} | ${mdCell(f.message)} |`);
  }
  lines.push("", "<details><summary>How to fix</summary>", "");
  for (const f of findings) {
    lines.push(`- **${mdCell(f.file)}:${f.startLine}** (\`${f.ruleId}\`): ${mdCell(f.fix)}`);
  }
  lines.push("", "</details>", "");
  return lines.join("\n");
}

// src/action.ts
function input(name) {
  return (process.env[`INPUT_${name.toUpperCase().replace(/-/g, "_")}`] ?? "").trim();
}
function list(value) {
  return value.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
}
async function fetchDiff(url, token) {
  const res = await fetch(url, {
    headers: {
      Accept: "application/vnd.github.v3.diff",
      Authorization: `Bearer ${token}`,
      "User-Agent": "cirvix-rules-action",
      "X-GitHub-Api-Version": "2022-11-28"
    }
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API ${res.status} for ${url}: ${body.slice(0, 300)}`);
  }
  return res.text();
}
async function run() {
  const failOnRaw = input("fail-on") || "high";
  if (failOnRaw !== "none" && !isSeverity(failOnRaw)) {
    console.log(`::error::Unknown fail-on value "${failOnRaw}"`);
    return 2;
  }
  const failOn = failOnRaw;
  const ignore = list(input("ignore"));
  const rulesFilter = list(input("rules"));
  const token = input("github-token") || process.env.GITHUB_TOKEN || "";
  const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const diffFile = input("diff-file");
  let diff;
  let headSha = process.env.GITHUB_SHA ?? "";
  if (diffFile) {
    diff = readFileSync(diffFile, "utf8");
  } else {
    if (!eventPath || !repo) throw new Error("Not running in GitHub Actions (no event payload).");
    const event = JSON.parse(readFileSync(eventPath, "utf8"));
    if (event.pull_request) {
      headSha = event.pull_request.head?.sha ?? headSha;
      diff = await fetchDiff(`${api}/repos/${repo}/pulls/${event.pull_request.number}`, token);
    } else if (event.before && event.after && !/^0+$/.test(event.before)) {
      diff = await fetchDiff(
        `${api}/repos/${repo}/compare/${event.before}...${event.after}`,
        token
      );
    } else {
      console.log("No pull request or push range in this event; nothing to check.");
      return 0;
    }
  }
  const findings = checkDiff(diff, { ignore, rules: rulesFilter });
  const failed = failOn !== "none" && findings.some((f) => atLeast(f.severity, failOn));
  const annotations = formatGithubAnnotations(findings);
  if (annotations) console.log(annotations);
  console.log(formatText(findings));
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(
      summaryPath,
      formatMarkdownSummary(findings, {
        ...failOn !== "none" ? { failOn } : {},
        failed,
        ...repo && headSha ? { blobUrl: `${server}/${repo}/blob/${headSha}` } : {}
      })
    );
  }
  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath) {
    appendFileSync(outputPath, `findings=${findings.length}
failed=${failed}
`);
  }
  return failed ? 1 : 0;
}
run().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.log(`::error::cirvix-rules: ${message.replace(/\n/g, "%0A")}`);
    process.exitCode = 2;
  }
);
