export const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** A line that exists in the new version of a file and was added by the diff. */
export interface AddedLine {
  /** 1-based line number in the new file. */
  line: number;
  content: string;
}

export interface HunkLine {
  type: "add" | "del" | "context";
  content: string;
  /** Line number in the new file (add and context lines). */
  newLine?: number;
  /** Line number in the old file (del and context lines). */
  oldLine?: number;
}

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: HunkLine[];
}

export interface DiffFile {
  /** Path in the new version (forward slashes, no a/ or b/ prefix). */
  path: string;
  /** Previous path when the file was renamed. */
  oldPath?: string;
  /** True when the file did not exist before this diff. */
  isNew: boolean;
  hunks: Hunk[];
  addedLines: AddedLine[];
  /**
   * Optional full content of the file after the change. The diff parser never
   * sets this. Callers that have the full file can set it so the "missing X"
   * rules also run on modified files. Without it, those rules only run on
   * newly added files, where the diff is the whole file.
   */
  content?: string;
}

export interface RuleInput {
  files: DiffFile[];
}

export interface Finding {
  ruleId: string;
  severity: Severity;
  file: string;
  startLine: number;
  endLine: number;
  message: string;
  fix: string;
  /** 0..1. How sure the rule is that this is a real problem. */
  confidence: number;
}

export interface FixExample {
  bad: string;
  good: string;
}

export interface Rule {
  id: string;
  severity: Severity;
  title: string;
  whyItMatters: string;
  fixExample: FixExample;
  docsSlug: string;
  detect(input: RuleInput): Finding[];
}
