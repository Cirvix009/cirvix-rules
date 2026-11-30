import type { Finding, Severity } from "./types.js";
import { rules } from "./rules/index.js";

const COLORS: Record<Severity, string> = {
  critical: "\x1b[1;31m",
  high: "\x1b[31m",
  medium: "\x1b[33m",
  low: "\x1b[36m",
  info: "\x1b[2m",
};
const RESET = "\x1b[0m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";

export interface TextFormatOptions {
  color?: boolean;
}

export function summarize(findings: readonly Finding[]): string {
  const counts = new Map<Severity, number>();
  for (const f of findings) counts.set(f.severity, (counts.get(f.severity) ?? 0) + 1);
  const parts = [...counts.entries()].map(([s, n]) => `${n} ${s}`);
  const files = new Set(findings.map((f) => f.file)).size;
  return `${findings.length} finding${findings.length === 1 ? "" : "s"} (${parts.join(", ")}) in ${files} file${files === 1 ? "" : "s"}`;
}

export function formatText(findings: readonly Finding[], options: TextFormatOptions = {}): string {
  const c = (code: string, s: string): string => (options.color ? `${code}${s}${RESET}` : s);
  if (findings.length === 0) return "No findings.\n";
  const out: string[] = [];
  for (const f of findings) {
    const loc = f.startLine === f.endLine ? `${f.startLine}` : `${f.startLine}-${f.endLine}`;
    out.push(
      `${c(COLORS[f.severity], f.severity.toUpperCase().padEnd(8))} ${c(BOLD, `${f.file}:${loc}`)}  ${c(DIM, f.ruleId)}`,
    );
    out.push(`  ${f.message}`);
    out.push(`  ${c(DIM, "fix:")} ${f.fix}`);
    out.push("");
  }
  out.push(summarize(findings));
  return out.join("\n") + "\n";
}

export function formatJson(findings: readonly Finding[]): string {
  return JSON.stringify({ findings }, null, 2) + "\n";
}

function escapeData(s: string): string {
  return s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}
function escapeProperty(s: string): string {
  return escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
}

/** GitHub Actions workflow commands: one ::error/::warning/::notice per finding. */
export function formatGithubAnnotations(findings: readonly Finding[]): string {
  return findings
    .map((f) => {
      const level =
        f.severity === "critical" || f.severity === "high"
          ? "error"
          : f.severity === "medium"
            ? "warning"
            : "notice";
      const title = rules.find((r) => r.id === f.ruleId)?.title ?? f.ruleId;
      const props = [
        `file=${escapeProperty(f.file)}`,
        `line=${f.startLine}`,
        `endLine=${f.endLine}`,
        `title=${escapeProperty(`[${f.severity}] ${title}`)}`,
      ].join(",");
      return `::${level} ${props}::${escapeData(`${f.message}\n\nFix: ${f.fix}`)}`;
    })
    .join("\n");
}

function mdCell(s: string): string {
  return s.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

export interface SummaryOptions {
  failOn?: Severity;
  failed?: boolean;
  /** Base URL for file links, e.g. https://github.com/o/r/blob/<sha> */
  blobUrl?: string;
}

/** Markdown for $GITHUB_STEP_SUMMARY. */
export function formatMarkdownSummary(
  findings: readonly Finding[],
  options: SummaryOptions = {},
): string {
  const lines: string[] = ["## Cirvix rules", ""];
  if (findings.length === 0) {
    lines.push("No findings in this diff.", "");
    return lines.join("\n");
  }
  lines.push(summarize(findings) + ".");
  if (options.failOn) {
    lines.push(
      "",
      options.failed
        ? `Failing: at least one finding is \`${options.failOn}\` or worse.`
        : `Not failing: nothing at \`${options.failOn}\` or worse.`,
    );
  }
  lines.push("", "| Severity | Rule | Location | Finding |", "| --- | --- | --- | --- |");
  for (const f of findings) {
    const loc = `${f.file}:${f.startLine}`;
    const link = options.blobUrl
      ? `[\`${mdCell(loc)}\`](${options.blobUrl}/${f.file.split("/").map(encodeURIComponent).join("/")}#L${f.startLine})`
      : `\`${mdCell(loc)}\``;
    lines.push(`| ${f.severity} | \`${f.ruleId}\` | ${link} | ${mdCell(f.message)} |`);
  }
  lines.push("", "<details><summary>How to fix</summary>", "");
  for (const f of findings) {
    lines.push(`- **${mdCell(f.file)}:${f.startLine}** (\`${f.ruleId}\`): ${mdCell(f.fix)}`);
  }
  lines.push("", "</details>", "");
  return lines.join("\n");
}
