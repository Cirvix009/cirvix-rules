import { describe, expect, it } from "vitest";
import { checkDiff, rules } from "../src/index.js";
import { loadFixtures } from "./fixtures.js";

const fixtures = loadFixtures();

describe("fixtures", () => {
  it("every rule has at least 2 true-positive and 2 true-negative fixtures", () => {
    for (const rule of rules) {
      const mine = fixtures.filter((f) => f.ruleId === rule.id);
      expect(mine.filter((f) => f.kind === "tp").length, rule.id).toBeGreaterThanOrEqual(2);
      expect(mine.filter((f) => f.kind === "tn").length, rule.id).toBeGreaterThanOrEqual(2);
    }
  });

  it("every fixture directory names a real rule", () => {
    const ids = new Set(rules.map((r) => r.id));
    for (const f of fixtures) expect(ids.has(f.ruleId), f.ruleId).toBe(true);
  });
});

for (const rule of rules) {
  describe(rule.id, () => {
    it("has complete metadata", () => {
      expect(rule.title.length).toBeGreaterThan(0);
      expect(rule.whyItMatters.length).toBeGreaterThan(40);
      expect(rule.fixExample.bad).not.toEqual(rule.fixExample.good);
      expect(rule.docsSlug).toMatch(/^[a-z0-9-]+$/);
    });

    for (const fx of fixtures.filter((f) => f.ruleId === rule.id)) {
      it(`${fx.kind === "tp" ? "flags" : "ignores"} ${fx.name}`, () => {
        const findings = checkDiff(fx.diff, { rules: [rule.id] });
        if (fx.kind === "tn") {
          expect(findings).toEqual([]);
          return;
        }
        expect(findings.length).toBeGreaterThan(0);
        for (const f of findings) {
          expect(f.ruleId).toBe(rule.id);
          expect(f.confidence).toBeGreaterThan(0);
          expect(f.confidence).toBeLessThanOrEqual(1);
          expect(f.endLine).toBeGreaterThanOrEqual(f.startLine);
          expect(f.message.length).toBeGreaterThan(0);
          expect(f.fix.length).toBeGreaterThan(0);
        }
        for (const line of fx.expectLines) {
          expect(
            findings.map((f) => f.startLine),
            `expected a finding on line ${line}`,
          ).toContain(line);
        }
      });
    }
  });
}
