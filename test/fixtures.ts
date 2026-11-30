import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

/**
 * Fixtures that need a realistic-looking credential use a {{FAKE_*}} marker.
 * The value is assembled here at load time so no secret-shaped string is ever
 * committed (GitHub push protection and other scanners would rightly block it).
 * None of these are real keys.
 */
function b64url(s: string): string {
  return Buffer.from(s)
    .toString("base64")
    .replace(/=+$/, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

const FAKES: Record<string, string> = {
  FAKE_STRIPE_LIVE: ["sk", "live", "51NzQpRkW7d3fHq9Lm2Xv8cTb6YgJ0aE4sPu1oKiD5rM"].join("_"),
  // An obvious placeholder in a live-key shape: the rule must skip it.
  FAKE_STRIPE_LIVE_PLACEHOLDER: ["sk", "live", "x".repeat(28)].join("_"),
  // Test-mode key: low risk, the rule must skip it.
  FAKE_STRIPE_TEST: ["sk", "test", "4eC39HqLyjWDarjtT1zdp7dc"].join("_"),
  FAKE_AWS_KEY_ID: "AKIA" + "Q3VZ7NWX2PLM5RTB",
  FAKE_SUPABASE_SERVICE_JWT: [
    b64url(JSON.stringify({ alg: "HS256", typ: "JWT" })),
    b64url(
      JSON.stringify({
        iss: "supabase",
        ref: "qwertyuiopasdfgh",
        role: "service_role",
        iat: 1700000000,
        exp: 2000000000,
      }),
    ),
    "Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5",
  ].join("."),
};

export function expandFakes(text: string): string {
  return text.replace(
    /\{\{(FAKE_[A-Z0-9_]+)\}\}/g,
    (marker, name: string) => FAKES[name] ?? marker,
  );
}

export interface Fixture {
  ruleId: string;
  name: string;
  kind: "tp" | "tn";
  diff: string;
  expectLines: number[];
}

export function loadFixtures(): Fixture[] {
  const out: Fixture[] = [];
  for (const ruleId of readdirSync(FIXTURES_DIR).sort()) {
    for (const file of readdirSync(join(FIXTURES_DIR, ruleId)).sort()) {
      if (!file.endsWith(".diff")) continue;
      const kind = file.startsWith("tp-") ? "tp" : file.startsWith("tn-") ? "tn" : undefined;
      if (!kind) throw new Error(`Fixture ${ruleId}/${file} must start with tp- or tn-`);
      const diff = expandFakes(readFileSync(join(FIXTURES_DIR, ruleId, file), "utf8"));
      const expectLines = [...diff.matchAll(/^# expect-line: (\d+)$/gm)].map((m) => Number(m[1]));
      out.push({ ruleId, name: file.replace(/\.diff$/, ""), kind, diff, expectLines });
    }
  }
  return out;
}
