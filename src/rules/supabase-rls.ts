import type { Finding, Rule } from "../types.js";
import { addedView, matchAll } from "../text.js";
import { makeFinding } from "./shared.js";

const ID = "supabase-rls";

/** Normalise `"public"."Profiles"` / public.profiles / profiles to `profiles`. */
function tableKey(raw: string): { schema: string; name: string } {
  const parts = raw
    .split(".")
    .map((p) => p.trim().replace(/^"|"$/g, "").toLowerCase())
    .filter(Boolean);
  const name = parts[parts.length - 1] ?? raw.toLowerCase();
  const schema = parts.length > 1 ? (parts[0] ?? "public") : "public";
  return { schema, name };
}

const IDENT = String.raw`(?:"[^"]+"|[\w$]+)(?:\s*\.\s*(?:"[^"]+"|[\w$]+))?`;

export const supabaseRls: Rule = {
  id: ID,
  severity: "critical",
  title: "Supabase table without row level security",
  whyItMatters:
    "Supabase exposes every table in the public schema through its REST API using the anon key that ships in your frontend. A table without RLS, or with a policy of `using (true)`, can be read or changed by anyone who opens the browser console.",
  fixExample: {
    bad: `create table public.profiles (\n  id uuid primary key references auth.users,\n  email text\n);`,
    good: `create table public.profiles (\n  id uuid primary key references auth.users,\n  email text\n);\nalter table public.profiles enable row level security;\ncreate policy "own profile" on public.profiles\n  for select using (auth.uid() = id);`,
  },
  docsSlug: "supabase-rls",
  detect(input) {
    const findings: Finding[] = [];
    const sqlFiles = input.files.filter((f) => /\.sql$/i.test(f.path));
    if (sqlFiles.length === 0) return findings;

    // RLS may be enabled in any SQL file in the same diff.
    const rlsEnabled = new Set<string>();
    for (const file of sqlFiles) {
      const text = addedView(file).text;
      const re = new RegExp(
        String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${IDENT})\s+enable\s+row\s+level\s+security`,
        "gi",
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
        "gi",
      );
      for (const m of matchAll(create, text)) {
        const t = tableKey(m[1] ?? "");
        if (t.schema !== "public") continue; // only the public schema is exposed by default
        if (rlsEnabled.has(`${t.schema}.${t.name}`)) continue;
        const line = view.lineAt(m.index);
        findings.push(
          makeFinding(
            this,
            file.path,
            line,
            `Table \`${t.name}\` is created in the public schema without \`enable row level security\` in this change. Anyone with your anon key can read and write it through the Supabase API.`,
            `Add \`alter table public.${t.name} enable row level security;\` and a policy scoped to the owner, e.g. \`using (auth.uid() = user_id)\`.`,
            file.isNew ? 0.85 : 0.75,
          ),
        );
      }

      const disable = new RegExp(
        String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${IDENT})\s+disable\s+row\s+level\s+security`,
        "gi",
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
            0.9,
          ),
        );
      }

      // Permissive policies: using (true) / with check (true).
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
          // Public read is sometimes intended (blog posts, product catalogs).
          findings.push(
            makeFinding(
              this,
              file.path,
              line,
              `Policy ${m[1] ?? ""} lets anyone read every row of \`${t.name}\` (\`using (true)\`). Fine for public content, a leak for anything per-user.`,
              "If rows belong to users, scope the policy: `using (auth.uid() = user_id)`. If the data is public on purpose, ignore this.",
              0.6,
              line,
              "medium",
            ),
          );
        } else {
          findings.push(
            makeFinding(
              this,
              file.path,
              line,
              `Policy ${m[1] ?? ""} allows ${action === "all" ? "any operation" : action} on \`${t.name}\` for every caller (\`${permissive[0]}\`). RLS is on but does nothing.`,
              "Replace `true` with a real condition, e.g. `auth.uid() = user_id`, and restrict the role with `to authenticated`.",
              0.9,
            ),
          );
        }
      }
    }
    return findings;
  },
};
