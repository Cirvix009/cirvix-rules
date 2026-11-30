import type { Finding, Rule } from "../types.js";
import { addedView, extractParenArgs, literalChecker, matchAll } from "../text.js";
import { CODE_FILE, makeFinding, stripComments } from "./shared.js";

const SQL_WORDS = /\b(select|insert\s+into|update|delete\s+from|where|from|values|order\s+by)\b/i;

/** Expressions that come straight from the incoming request. */
const REQUEST_SOURCE =
  /\b(searchParams\.get\s*\(|nextUrl\.searchParams|req\.query|request\.query|req\.params|params\.get\s*\(|query\.(next|redirect|redirectTo|redirect_to|returnTo|return_to|url|callbackUrl|callback|to|dest|destination|continue)\b|body\.(next|redirect|redirectTo|returnTo|url|callbackUrl)\b|location\.(search|hash)|formData\.get\s*\()/;

const USER_DATA =
  /\b(searchParams|params|query|req|request|body|input|formData|userInput|comment|comments|message|bio|description|review|post\.(body|content)|user\.\w+)\b/;

const SANITIZED = /\b(DOMPurify|sanitize\w*|purify|xss|escape\w*|sanitizeHtml|insane)\b/i;

export const dangerousPattern: Rule = {
  id: "dangerous-pattern",
  severity: "high",
  title: "Dangerous code pattern (eval, SQL built from strings, unsafe HTML, open redirect)",
  whyItMatters:
    "These patterns turn input into code: string-built SQL becomes SQL injection, eval runs attacker code, unsanitised HTML becomes stored XSS, and redirecting to a URL from the query string lets phishers borrow your domain.",
  fixExample: {
    bad: `const rows = await db.query(\`SELECT * FROM users WHERE email = '\${email}'\`);`,
    good: `const rows = await db.query("SELECT * FROM users WHERE email = $1", [email]);`,
  },
  docsSlug: "dangerous-pattern",
  detect(input) {
    const findings: Finding[] = [];
    for (const file of input.files) {
      if (!CODE_FILE.test(file.path)) continue;
      const view = addedView(file);
      const code = stripComments(view.text);
      const inLiteral = literalChecker(code);
      const codeMatches = (re: RegExp, t: string): RegExpExecArray[] =>
        [...matchAll(re, t)].filter((m) => !inLiteral(m.index));
      const add = (offset: number, message: string, fix: string, confidence: number): void => {
        findings.push(makeFinding(this, file.path, view.lineAt(offset), message, fix, confidence));
      };

      // eval / new Function with anything other than a plain string literal.
      for (const m of codeMatches(/(?<![\w.$])(eval|new\s+Function)\s*\(/g, code)) {
        const args = extractParenArgs(code, m.index + m[0].length - 1);
        if (args === undefined) continue;
        const a = args.trim();
        if (a === "" || /^(['"])[^'"]*\1$/.test(a)) continue;
        add(
          m.index,
          `\`${(m[1] ?? "eval").replace(/\s+/g, " ")}\` runs a dynamic string as code. If any part of it comes from a user, they can run arbitrary JavaScript on your server.`,
          "Remove the eval. Use `JSON.parse` for data, a lookup table for dynamic behaviour, or a sandboxed expression parser.",
          0.85,
        );
      }

      // Shell commands built from strings.
      for (const m of codeMatches(
        /\b(exec|execSync)\s*\(\s*(`[^`]*\$\{|(['"])[^'"]*\3\s*\+)/g,
        code,
      )) {
        add(
          m.index,
          "Shell command built with string interpolation. Input containing `;` or `$(...)` runs extra commands.",
          "Use `execFile`/`spawn` with an argument array instead of a command string.",
          0.8,
        );
      }

      // SQL built from template literals or concatenation.
      const sqlVars = new Set<string>();
      for (const m of codeMatches(
        /(?:const|let|var)\s+(\w+)\s*=\s*(`[^`]*\$\{[^`]*`|(['"])[^'"]*\3\s*\+)/g,
        code,
      )) {
        if (SQL_WORDS.test(m[2] ?? "") && m[1]) sqlVars.add(m[1]);
      }
      for (const m of codeMatches(
        /\.(query|execute|raw|unsafe|\$queryRawUnsafe|\$executeRawUnsafe|exec)\s*\(/g,
        code,
      )) {
        const args = extractParenArgs(code, m.index + m[0].length - 1);
        if (args === undefined) continue;
        const first = args.trim();
        const interpolated =
          (/^`[^`]*\$\{/.test(first) || /^(['"])[^'"]*\1\s*\+/.test(first)) &&
          SQL_WORDS.test(first);
        const viaVar = /^\w+/.exec(first)?.[0];
        const unsafeApi = /Unsafe|unsafe/.test(m[1] ?? "");
        if (
          interpolated ||
          (viaVar !== undefined && sqlVars.has(viaVar) && /^\w+\s*(,|$)/.test(first))
        ) {
          add(
            m.index,
            "SQL query built by inserting values into the string. A value containing a quote changes the query (SQL injection).",
            "Pass values as parameters (`$1`, `?`) or use a tagged template the driver escapes (`sql\\`...\\``, Prisma `$queryRaw\\`...\\``).",
            unsafeApi ? 0.9 : 0.8,
          );
        }
      }

      // dangerouslySetInnerHTML fed with request or user data.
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
          0.75,
        );
      }

      // Open redirects: redirect target taken from the request.
      const tainted = new Set<string>();
      for (const m of codeMatches(/(?:const|let|var)\s+(\w+)\s*=\s*([^;\n]+)/g, code)) {
        if (m[1] && REQUEST_SOURCE.test(m[2] ?? "")) tainted.add(m[1]);
      }
      const isChecked = (name: string): boolean =>
        new RegExp(
          String.raw`\b${name}\??\.startsWith\s*\(\s*['"]\/|(safe|allowed|valid|trusted)\w*\s*\([^)]*\b${name}\b|\b${name}\b[^;\n]*\b(includes|has)\s*\(|new\s+URL\s*\(\s*${name}[^)]*\)\.(origin|host)`,
          "i",
        ).test(code);
      const redirectCall =
        /\b(redirect|permanentRedirect|NextResponse\.redirect|Response\.redirect|res\.redirect|location\.assign|location\.replace|router\.push|router\.replace)\s*\(/g;
      for (const m of codeMatches(redirectCall, code)) {
        const args = extractParenArgs(code, m.index + m[0].length - 1);
        if (args === undefined) continue;
        const target = args.split(/,(?![^(]*\))/)[0] ?? "";
        if (/^\s*['"`]\//.test(target)) continue; // fixed relative path
        const direct = REQUEST_SOURCE.test(target);
        const viaVar = [...tainted].find((v) =>
          new RegExp(String.raw`(^|[^\w.])${v}\b`).test(target),
        );
        if (!direct && viaVar === undefined) continue;
        if (viaVar !== undefined && isChecked(viaVar)) continue;
        add(
          m.index,
          "Redirect target comes from the request. An attacker can link to your site with `?next=https://evil.example` and your domain forwards the victim there.",
          "Only redirect to relative paths you control: check `target.startsWith('/') && !target.startsWith('//')`, or map an allowlisted key to a URL.",
          0.8,
        );
      }
      for (const m of codeMatches(/\b(?:window\.)?location(?:\.href)?\s*=\s*([^;\n]+)/g, code)) {
        const rhs = m[1] ?? "";
        const viaVar = [...tainted].find((v) => new RegExp(String.raw`(^|[^\w.])${v}\b`).test(rhs));
        if (!REQUEST_SOURCE.test(rhs) && (viaVar === undefined || isChecked(viaVar))) continue;
        add(
          m.index,
          "`location` is set from a URL parameter. That is an open redirect, and with `javascript:` URLs it is XSS.",
          "Accept only relative paths (`startsWith('/') && !startsWith('//')`) before navigating.",
          0.8,
        );
      }
    }
    return findings;
  },
};
