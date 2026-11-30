import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  atLeast,
  checkDiff,
  formatGithubAnnotations,
  formatMarkdownSummary,
  formatText,
  parseDiff,
  runRules,
  shannonEntropy,
} from "../src/index.js";
import { FIXTURES_DIR, expandFakes } from "./fixtures.js";
import { readFileSync } from "node:fs";

const stripeFixture = expandFakes(
  readFileSync(join(FIXTURES_DIR, "webhook-signature", "tp-stripe-json.diff"), "utf8"),
);

describe("engine", () => {
  it("orders severities", () => {
    expect(atLeast("critical", "high")).toBe(true);
    expect(atLeast("high", "high")).toBe(true);
    expect(atLeast("medium", "high")).toBe(false);
    expect(atLeast("info", "info")).toBe(true);
  });

  it("filters by rule id and rejects unknown ids", () => {
    expect(checkDiff(stripeFixture, { rules: ["leaked-secret"] })).toEqual([]);
    expect(() => checkDiff(stripeFixture, { rules: ["nope"] })).toThrow(/Unknown rule/);
  });

  it("drops findings below minConfidence", () => {
    expect(checkDiff(stripeFixture).length).toBeGreaterThan(0);
    expect(checkDiff(stripeFixture, { minConfidence: 0.99 })).toEqual([]);
  });

  it("uses caller-supplied full content for missing-X rules on modified files", () => {
    const diff = `diff --git a/app/api/items/route.ts b/app/api/items/route.ts
index 1111111..2222222 100644
--- a/app/api/items/route.ts
+++ b/app/api/items/route.ts
@@ -1,1 +1,4 @@
 import { db } from "@/lib/db";
+export async function DELETE(req: Request) {
+  await db.item.deleteMany();
+}
`;
    const files = parseDiff(diff);
    expect(runRules({ files }, { rules: ["missing-auth"] })).toEqual([]);
    const first = files[0];
    if (!first) throw new Error("no file");
    first.content = `import { db } from "@/lib/db";\nexport async function DELETE(req: Request) {\n  await db.item.deleteMany();\n}\n`;
    const findings = runRules({ files }, { rules: ["missing-auth"] });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.startLine).toBe(2);
  });

  it("computes Shannon entropy", () => {
    expect(shannonEntropy("aaaa")).toBe(0);
    expect(shannonEntropy("abcd")).toBe(2);
  });
});

describe("formatters", () => {
  const findings = checkDiff(stripeFixture);

  it("text output names file, line and rule", () => {
    const out = formatText(findings);
    expect(out).toContain("app/api/webhooks/stripe/route.ts:3");
    expect(out).toContain("webhook-signature");
    expect(out).toMatch(/1 finding/);
    expect(formatText([])).toBe("No findings.\n");
  });

  it("github annotations escape newlines and commas", () => {
    const out = formatGithubAnnotations(findings);
    expect(out).toMatch(
      /^::error file=app\/api\/webhooks\/stripe\/route.ts,line=3,endLine=3,title=/,
    );
    expect(out.split("\n")).toHaveLength(findings.length);
    expect(out).toContain("%0A");
  });

  it("markdown summary has a table row per finding", () => {
    const md = formatMarkdownSummary(findings, { failOn: "high", failed: true });
    expect(md).toContain("| critical | `webhook-signature` |");
    expect(md).toContain("Failing");
    expect(formatMarkdownSummary([])).toContain("No findings");
  });
});

describe("cli", () => {
  const cli = join(import.meta.dirname, "..", "src", "cli.ts");
  const tsx = join(import.meta.dirname, "..", "node_modules", "tsx", "dist", "cli.mjs");
  const run = (args: string[], stdin?: string) =>
    spawnSync(process.execPath, [tsx, cli, ...args], {
      input: stdin ?? "",
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1" },
    });

  it("exits 1 when a finding is at or above --fail-on", () => {
    const res = run(["check", "-"], stripeFixture);
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("webhook-signature");
  });

  it("exits 0 when findings are below --fail-on", () => {
    const res = run(["check", "--fail-on", "none"], stripeFixture);
    expect(res.status).toBe(0);
  });

  it("prints JSON", () => {
    const res = run(["check", "--format=json", "--fail-on", "none"], stripeFixture);
    const parsed = JSON.parse(res.stdout) as { findings: { ruleId: string }[] };
    expect(parsed.findings[0]?.ruleId).toBe("webhook-signature");
  });

  it("exits 2 on bad usage", () => {
    expect(run(["check", "--fail-on", "urgent"], stripeFixture).status).toBe(2);
    expect(run(["frobnicate"]).status).toBe(2);
  });

  it("lists rules", () => {
    const res = run(["rules"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("supabase-rls");
  });
}, 30_000);
