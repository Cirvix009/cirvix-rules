#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { checkDiff, atLeast, isSeverity, selectRules } from "./engine.js";
import { formatGithubAnnotations, formatJson, formatText } from "./format.js";
import { rules } from "./rules/index.js";
import type { Severity } from "./types.js";

const VERSION = "0.1.0";

const HELP = `cirvix-rules ${VERSION}
Deterministic security checks for pull-request diffs.

Usage:
  cirvix-rules check [diff-file]      Check a unified diff (file, or stdin if omitted or "-")
  cirvix-rules rules                  List the rules
  cirvix-rules --version

Examples:
  git diff main...HEAD | npx @cirvix/rules check
  npx @cirvix/rules check changes.diff --fail-on critical

Options for check:
  --fail-on <severity>   Exit 1 if any finding is at or above this severity.
                         critical | high | medium | low | info | none   (default: high)
  --format <fmt>         text | json | github   (default: text)
  --rules <ids>          Comma-separated rule ids to run (default: all)
  --ignore <glob>        Skip matching paths. Repeatable, or comma-separated.
  --min-confidence <n>   Drop findings below this confidence, 0..1 (default: 0)
  --no-color             Disable colours (also respects NO_COLOR)

Exit codes: 0 no failing findings, 1 failing findings, 2 usage or input error.
`;

interface CheckArgs {
  file?: string;
  failOn: Severity | "none";
  format: "text" | "json" | "github";
  rules: string[];
  ignore: string[];
  minConfidence: number;
  color: boolean;
}

class UsageError extends Error {}

function parseCheckArgs(argv: readonly string[]): CheckArgs {
  const args: CheckArgs = {
    failOn: "high",
    format: "text",
    rules: [],
    ignore: [],
    minConfidence: 0,
    color: process.stdout.isTTY && !process.env.NO_COLOR,
  };
  const value = (i: number, flag: string): string => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new UsageError(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    const flag = eq === -1 ? a : a.slice(0, eq);
    const inline = eq === -1 ? undefined : a.slice(eq + 1);
    const take = (): string => {
      if (inline !== undefined) return inline;
      const v = value(i, flag);
      i++;
      return v;
    };
    switch (flag) {
      case "--fail-on": {
        const v = take();
        if (v !== "none" && !isSeverity(v)) throw new UsageError(`Unknown severity: ${v}`);
        args.failOn = v;
        break;
      }
      case "--format": {
        const v = take();
        if (v !== "text" && v !== "json" && v !== "github")
          throw new UsageError(`Unknown format: ${v}`);
        args.format = v;
        break;
      }
      case "--rules":
        args.rules.push(
          ...take()
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        );
        break;
      case "--ignore":
        args.ignore.push(
          ...take()
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        );
        break;
      case "--min-confidence": {
        const n = Number(take());
        if (!Number.isFinite(n) || n < 0 || n > 1)
          throw new UsageError("--min-confidence must be between 0 and 1");
        args.minConfidence = n;
        break;
      }
      case "--no-color":
        args.color = false;
        break;
      default:
        if (a.startsWith("--")) throw new UsageError(`Unknown option: ${a}`);
        if (args.file !== undefined) throw new UsageError("Only one diff file can be checked");
        args.file = a;
    }
  }
  return args;
}

function readInput(file: string | undefined): string {
  if (file === undefined || file === "-") {
    if (process.stdin.isTTY) {
      throw new UsageError(
        "No diff given. Pass a file, or pipe one in: git diff | cirvix-rules check",
      );
    }
    return readFileSync(0, "utf8");
  }
  return readFileSync(file, "utf8");
}

function listRules(): string {
  const width = Math.max(...rules.map((r) => r.id.length));
  return (
    rules.map((r) => `${r.id.padEnd(width)}  ${r.severity.padEnd(8)}  ${r.title}`).join("\n") + "\n"
  );
}

export function main(argv: readonly string[]): number {
  const [command, ...rest] = argv;
  try {
    if (command === undefined || command === "--help" || command === "-h" || command === "help") {
      process.stdout.write(HELP);
      return command === undefined ? 2 : 0;
    }
    if (command === "--version" || command === "-v") {
      process.stdout.write(`${VERSION}\n`);
      return 0;
    }
    if (command === "rules") {
      process.stdout.write(listRules());
      return 0;
    }
    if (command !== "check") throw new UsageError(`Unknown command: ${command}`);

    const args = parseCheckArgs(rest);
    selectRules(args.rules); // throws on unknown ids
    const diff = readInput(args.file);
    const findings = checkDiff(diff, {
      rules: args.rules,
      ignore: args.ignore,
      minConfidence: args.minConfidence,
    });

    if (args.format === "json") process.stdout.write(formatJson(findings));
    else if (args.format === "github") {
      const out = formatGithubAnnotations(findings);
      if (out) process.stdout.write(out + "\n");
    } else process.stdout.write(formatText(findings, { color: args.color }));

    const failOn = args.failOn;
    if (failOn === "none") return 0;
    return findings.some((f) => atLeast(f.severity, failOn)) ? 1 : 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`cirvix-rules: ${message}\n`);
    if (err instanceof UsageError) process.stderr.write("Run `cirvix-rules --help` for usage.\n");
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
