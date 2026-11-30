/**
 * GitHub Action entry point. Bundled to action/index.mjs and run by action.yml.
 * Fetches the pull request (or push) diff from the GitHub API, runs the rules,
 * prints workflow annotations, and writes a job summary.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { checkDiff, atLeast, isSeverity } from "./engine.js";
import { formatGithubAnnotations, formatMarkdownSummary, formatText } from "./format.js";
import type { Severity } from "./types.js";

function input(name: string): string {
  return (process.env[`INPUT_${name.toUpperCase().replace(/-/g, "_")}`] ?? "").trim();
}

function list(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

interface EventPayload {
  pull_request?: { number: number; head?: { sha?: string } };
  before?: string;
  after?: string;
}

async function fetchDiff(url: string, token: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      Accept: "application/vnd.github.v3.diff",
      Authorization: `Bearer ${token}`,
      "User-Agent": "cirvix-rules-action",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API ${res.status} for ${url}: ${body.slice(0, 300)}`);
  }
  return res.text();
}

async function run(): Promise<number> {
  const failOnRaw = input("fail-on") || "high";
  if (failOnRaw !== "none" && !isSeverity(failOnRaw)) {
    console.log(`::error::Unknown fail-on value "${failOnRaw}"`);
    return 2;
  }
  const failOn: Severity | "none" = failOnRaw;
  const ignore = list(input("ignore"));
  const rulesFilter = list(input("rules"));
  const token = input("github-token") || process.env.GITHUB_TOKEN || "";
  const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const diffFile = input("diff-file");

  let diff: string;
  let headSha = process.env.GITHUB_SHA ?? "";
  if (diffFile) {
    diff = readFileSync(diffFile, "utf8");
  } else {
    if (!eventPath || !repo) throw new Error("Not running in GitHub Actions (no event payload).");
    const event = JSON.parse(readFileSync(eventPath, "utf8")) as EventPayload;
    if (event.pull_request) {
      headSha = event.pull_request.head?.sha ?? headSha;
      diff = await fetchDiff(`${api}/repos/${repo}/pulls/${event.pull_request.number}`, token);
    } else if (event.before && event.after && !/^0+$/.test(event.before)) {
      diff = await fetchDiff(
        `${api}/repos/${repo}/compare/${event.before}...${event.after}`,
        token,
      );
    } else {
      console.log("No pull request or push range in this event; nothing to check.");
      return 0;
    }
  }

  const findings = checkDiff(diff, { ignore, rules: rulesFilter });
  const failed = failOn !== "none" && findings.some((f) => atLeast(f.severity, failOn));

  const annotations = formatGithubAnnotations(findings);
  if (annotations) console.log(annotations);
  console.log(formatText(findings));

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(
      summaryPath,
      formatMarkdownSummary(findings, {
        ...(failOn !== "none" ? { failOn } : {}),
        failed,
        ...(repo && headSha ? { blobUrl: `${server}/${repo}/blob/${headSha}` } : {}),
      }),
    );
  }
  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath) {
    appendFileSync(outputPath, `findings=${findings.length}\nfailed=${failed}\n`);
  }
  return failed ? 1 : 0;
}

run().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.log(`::error::cirvix-rules: ${message.replace(/\n/g, "%0A")}`);
    process.exitCode = 2;
  },
);
