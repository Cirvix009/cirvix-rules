/**
 * Precision / recall over the fixture set.
 *
 * Each fixture is labelled by its directory (the rule it targets) and prefix:
 *   tp-*  the rule must report at least one finding  -> TP if it does, FN if not
 *   tn-*  the rule must report nothing               -> FP for each finding
 *
 * Findings from *other* rules on a fixture are unlabelled; they are listed
 * separately so they can be reviewed, but they do not count either way.
 *
 * Usage: pnpm bench [--verbose]
 */
import { checkDiff, rules } from "../src/index.js";
import { loadFixtures } from "../test/fixtures.js";

const verbose = process.argv.includes("--verbose");
const fixtures = loadFixtures();

interface Row {
  id: string;
  tp: number;
  fn: number;
  fp: number;
  fixtures: number;
}

const rows: Row[] = [];
const misses: string[] = [];
const unlabelled: string[] = [];

for (const rule of rules) {
  const row: Row = { id: rule.id, tp: 0, fn: 0, fp: 0, fixtures: 0 };
  for (const fx of fixtures) {
    const findings = checkDiff(fx.diff, { rules: [rule.id] });
    if (fx.ruleId !== rule.id) {
      for (const f of findings) {
        unlabelled.push(`${rule.id} on ${fx.ruleId}/${fx.name}: ${f.file}:${f.startLine}`);
      }
      continue;
    }
    row.fixtures++;
    if (fx.kind === "tp") {
      if (findings.length > 0) row.tp++;
      else {
        row.fn++;
        misses.push(`FN ${fx.ruleId}/${fx.name}`);
      }
    } else {
      row.fp += findings.length;
      for (const f of findings)
        misses.push(`FP ${fx.ruleId}/${fx.name}: ${f.file}:${f.startLine} ${f.message}`);
    }
  }
  rows.push(row);
}

const pct = (n: number, d: number): string =>
  d === 0 ? "  n/a" : `${((100 * n) / d).toFixed(1)}%`.padStart(6);
const width = Math.max(...rows.map((r) => r.id.length), 5);
const header = `${"rule".padEnd(width)}  fixtures  TP  FP  FN  precision  recall`;
console.log(header);
console.log("-".repeat(header.length));
for (const r of rows) {
  console.log(
    `${r.id.padEnd(width)}  ${String(r.fixtures).padStart(8)}  ${String(r.tp).padStart(2)}  ${String(r.fp).padStart(2)}  ${String(r.fn).padStart(2)}  ${pct(r.tp, r.tp + r.fp).padStart(9)}  ${pct(r.tp, r.tp + r.fn).padStart(6)}`,
  );
}
const total = rows.reduce(
  (acc, r) => ({ tp: acc.tp + r.tp, fp: acc.fp + r.fp, fn: acc.fn + r.fn, n: acc.n + r.fixtures }),
  { tp: 0, fp: 0, fn: 0, n: 0 },
);
console.log("-".repeat(header.length));
console.log(
  `${"all".padEnd(width)}  ${String(total.n).padStart(8)}  ${String(total.tp).padStart(2)}  ${String(total.fp).padStart(2)}  ${String(total.fn).padStart(2)}  ${pct(total.tp, total.tp + total.fp).padStart(9)}  ${pct(total.tp, total.tp + total.fn).padStart(6)}`,
);
console.log(
  "\nCounted per fixture: a TP fixture counts once however many findings it produces; every finding on a TN fixture is a false positive.",
);
if (misses.length > 0) console.log(`\n${misses.join("\n")}`);
if (unlabelled.length > 0) {
  console.log(
    `\n${unlabelled.length} unlabelled finding(s) from rules on other rules' fixtures${verbose ? ":" : " (--verbose to list)"}`,
  );
  if (verbose) console.log(unlabelled.map((u) => `  ${u}`).join("\n"));
}
process.exitCode = total.fp > 0 || total.fn > 0 ? 1 : 0;
