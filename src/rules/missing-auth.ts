import type { Finding, Rule } from "../types.js";
import { fullView, isAddedLine } from "../text.js";
import { findMutatingHandlers, makeFinding, stripComments } from "./shared.js";

/** Calls and identifiers that show the handler checks who the caller is. */
const AUTH_SIGNALS: readonly RegExp[] = [
  /\bauth\s*\(\s*\)/, // Clerk / Auth.js v5
  /\bgetServerSession\s*\(/,
  /\bcurrentUser\s*\(/,
  /\.auth\.(getUser|getSession|getClaims)\s*\(/, // Supabase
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
  /\bwithApiAuthRequired\b|\bgetAccessToken\s*\(/, // Auth0
];

/** Path segments for endpoints that are public by design. */
const PUBLIC_PATH =
  /(^|\/|\[)(webhooks?|auth|login|log-in|signin|sign-in|signup|sign-up|register|logout|sign-out|callback|oauth|health|healthz|status|og|contact|newsletter|subscribe|waitlist|feedback|public|track|telemetry)(\/|\]|\.|$)/i;

const ID = "missing-auth";

export const missingAuth: Rule = {
  id: ID,
  severity: "high",
  title: "API route or server action without an auth check",
  whyItMatters:
    "Route handlers and server actions are public HTTP endpoints. Hiding the button in the UI does not stop anyone from calling them with curl. Every handler that changes data has to check who is calling.",
  fixExample: {
    bad: `export async function POST(req: Request) {\n  const { id } = await req.json();\n  await db.project.delete({ where: { id } });\n  return Response.json({ ok: true });\n}`,
    good: `export async function POST(req: Request) {\n  const { userId } = await auth();\n  if (!userId) return new Response("Unauthorized", { status: 401 });\n  const { id } = await req.json();\n  await db.project.delete({ where: { id, ownerId: userId } });\n  return Response.json({ ok: true });\n}`,
  },
  docsSlug: "missing-auth",
  detect(input) {
    const findings: Finding[] = [];
    for (const file of input.files) {
      if (PUBLIC_PATH.test(file.path)) continue;
      const view = fullView(file);
      if (!view) continue; // never judge a file from a fragment
      const code = stripComments(view.text);
      const sites = findMutatingHandlers(file, { ...view, text: code });
      if (sites.length === 0) continue;
      if (AUTH_SIGNALS.some((re) => re.test(code))) continue;

      for (const site of sites) {
        // Express-style handlers can carry auth middleware in the call itself.
        if (/^[A-Z]+$/.test(site.kind) && PUBLIC_PATH.test(site.name)) continue;
        const line = view.lineAt(site.offset);
        if (!isAddedLine(file, line)) continue;
        const what =
          site.kind === "action"
            ? `Server action \`${site.name}\``
            : site.kind === "default"
              ? "This API route"
              : `\`${site.kind}\` handler${site.name !== site.kind ? ` for \`${site.name}\`` : ""}`;
        findings.push(
          makeFinding(
            this,
            file.path,
            line,
            `${what} changes state but nothing in the file checks who the caller is. Anyone can call it directly.`,
            "Get the current user at the top of the handler (`auth()`, `getServerSession()`, `supabase.auth.getUser()`) and return 401 when there is none. If middleware already protects this path, you can ignore this.",
            0.65,
          ),
        );
      }
    }
    return findings;
  },
};
