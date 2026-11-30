import type { DiffFile, Finding, Rule } from "../types.js";
import { matchAll, type TextView } from "../text.js";

export const CODE_FILE = /\.(c|m)?(t|j)sx?$/;

/** Next.js App Router route handler: app/**\/route.ts */
export function isAppRoute(path: string): boolean {
  return /(^|\/)app\/(.*\/)?route\.(c|m)?(t|j)sx?$/.test(path);
}

/** Next.js Pages Router API route: pages/api/** */
export function isPagesApiRoute(path: string): boolean {
  return /(^|\/)pages\/api\/.+\.(c|m)?(t|j)sx?$/.test(path);
}

/** File-level "use server" directive (must come before any other statement). */
export function isServerActionFile(text: string): boolean {
  const stripped = text.replace(/^(\s*(\/\/[^\n]*|\/\*[\s\S]*?\*\/))*\s*/, "");
  return /^['"]use server['"]/.test(stripped);
}

const MUTATING = "POST|PUT|PATCH|DELETE";

export interface HandlerSite {
  /** HTTP method, "default" for pages/api, "action" for server actions, or the express verb. */
  kind: string;
  name: string;
  offset: number;
}

/**
 * Find request handlers that change state: App Router POST/PUT/PATCH/DELETE
 * exports, pages/api default exports, exported server actions, and Express
 * style `app.post(...)` / `router.delete(...)` registrations.
 */
export function findMutatingHandlers(file: DiffFile, view: TextView): HandlerSite[] {
  const sites: HandlerSite[] = [];
  const text = view.text;
  if (isAppRoute(file.path)) {
    const re = new RegExp(
      `export\\s+(?:async\\s+)?function\\s+(${MUTATING})\\b|export\\s+const\\s+(${MUTATING})\\s*=`,
      "g",
    );
    for (const m of matchAll(re, text)) {
      const method = m[1] ?? m[2] ?? "POST";
      sites.push({ kind: method, name: method, offset: m.index });
    }
  } else if (isPagesApiRoute(file.path)) {
    // Pages Router handlers serve every method; only treat them as mutating
    // when they read a body or branch on a mutating method.
    const mutates =
      /\breq\.body\b/.test(text) ||
      new RegExp(`\\breq\\.method\\s*[!=]==?\\s*['"](${MUTATING})['"]`).test(text);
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

export function makeFinding(
  rule: Pick<Rule, "id" | "severity">,
  file: string,
  startLine: number,
  message: string,
  fix: string,
  confidence: number,
  endLine = startLine,
  severity = rule.severity,
): Finding {
  return { ruleId: rule.id, severity, file, startLine, endLine, message, fix, confidence };
}

/** Text with // and /* *\/ comments blanked out (offsets preserved). */
export function stripComments(text: string): string {
  return text.replace(
    /\/\*[\s\S]*?\*\/|(^|[^:\\])\/\/[^\n]*/g,
    (match, pre: string | undefined) => {
      const keep = match.startsWith("/*") ? "" : (pre ?? "");
      return keep + match.slice(keep.length).replace(/[^\n]/g, " ");
    },
  );
}
