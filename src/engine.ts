import { parseDiff, type ParseDiffOptions } from "./diff.js";
import { rules as allRules } from "./rules/index.js";
import { SEVERITIES, type Finding, type Rule, type RuleInput, type Severity } from "./types.js";

export interface RunOptions {
  /** Only run these rule ids. Default: all. */
  rules?: readonly string[];
  /** Drop findings below this confidence (0..1). Default 0. */
  minConfidence?: number;
}

export function severityRank(s: Severity): number {
  return SEVERITIES.length - SEVERITIES.indexOf(s);
}

export function isSeverity(value: string): value is Severity {
  return (SEVERITIES as readonly string[]).includes(value);
}

/** True when `s` is at or above `threshold` (critical > high > medium > low > info). */
export function atLeast(s: Severity, threshold: Severity): boolean {
  return severityRank(s) >= severityRank(threshold);
}

export function selectRules(ids?: readonly string[]): readonly Rule[] {
  if (!ids || ids.length === 0) return allRules;
  const unknown = ids.filter((id) => !allRules.some((r) => r.id === id));
  if (unknown.length > 0) throw new Error(`Unknown rule id(s): ${unknown.join(", ")}`);
  return allRules.filter((r) => ids.includes(r.id));
}

/** Run rules over parsed diff input. Findings are sorted by severity, file, line. */
export function runRules(input: RuleInput, options: RunOptions = {}): Finding[] {
  const minConfidence = options.minConfidence ?? 0;
  const findings: Finding[] = [];
  for (const rule of selectRules(options.rules)) {
    for (const f of rule.detect(input)) {
      if (f.confidence >= minConfidence) findings.push(f);
    }
  }
  const seen = new Set<string>();
  return findings
    .filter((f) => {
      const key = `${f.ruleId}|${f.file}|${f.startLine}|${f.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort(
      (a, b) =>
        severityRank(b.severity) - severityRank(a.severity) ||
        a.file.localeCompare(b.file) ||
        a.startLine - b.startLine,
    );
}

/** Parse a unified diff and run rules over it. */
export function checkDiff(
  diffText: string,
  options: RunOptions & ParseDiffOptions = {},
): Finding[] {
  const files = parseDiff(diffText, options);
  return runRules({ files }, options);
}
