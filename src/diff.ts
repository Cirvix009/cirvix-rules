import type { DiffFile, Hunk } from "./types.js";
import { matchesAny } from "./glob.js";

const LOCKFILES = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "Cargo.lock",
  "Gemfile.lock",
  "poetry.lock",
  "uv.lock",
  "Pipfile.lock",
  "composer.lock",
  "go.sum",
  "flake.lock",
  "deno.lock",
]);

/** Generated and vendored paths that are never worth scanning. */
export const DEFAULT_SKIP_GLOBS: readonly string[] = [
  "**/node_modules/**",
  "**/vendor/**",
  "**/third_party/**",
  "dist/**",
  "build/**",
  "out/**",
  "**/.next/**",
  ".vercel/**",
  ".turbo/**",
  "coverage/**",
  "**/__generated__/**",
  "*.generated.*",
  "*.min.js",
  "*.min.css",
  "*.map",
  "*.snap",
];

const BINARY_EXT =
  /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|pdf|zip|gz|tgz|bz2|xz|7z|rar|woff2?|ttf|otf|eot|mp[34]|mov|webm|wav|ogg|wasm|exe|dll|so|dylib|bin|jar|class|pyc)$/i;

export function isLockfile(path: string): boolean {
  const base = path.split("/").pop() ?? path;
  return LOCKFILES.has(base);
}

export function shouldSkipPath(path: string, extraIgnore: readonly string[] = []): boolean {
  return (
    isLockfile(path) ||
    BINARY_EXT.test(path) ||
    matchesAny(path, DEFAULT_SKIP_GLOBS) ||
    (extraIgnore.length > 0 && matchesAny(path, extraIgnore))
  );
}

export interface ParseDiffOptions {
  /** Extra globs to skip on top of lockfiles and generated/vendored paths. */
  ignore?: readonly string[];
  /** Keep files that would normally be skipped. Default false. */
  includeSkipped?: boolean;
}

function stripPrefix(raw: string): string | undefined {
  let p = raw.trim();
  // Non-git diffs may append a tab and a timestamp.
  const tab = p.indexOf("\t");
  if (tab !== -1) p = p.slice(0, tab);
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
  if (p === "/dev/null") return undefined;
  if (p.startsWith("a/") || p.startsWith("b/")) p = p.slice(2);
  return p.replace(/\\/g, "/");
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * Parse a unified diff (as produced by `git diff` or the GitHub API) into
 * per-file hunks and added lines. Deleted files, lockfiles, binary files, and
 * generated or vendored paths are dropped unless `includeSkipped` is set.
 */
export function parseDiff(diffText: string, options: ParseDiffOptions = {}): DiffFile[] {
  const lines = diffText.replace(/\r\n/g, "\n").split("\n");
  const files: DiffFile[] = [];
  let current: DiffFile | undefined;
  let renameFrom: string | undefined;
  let isNew = false;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";

    if (line.startsWith("diff --git ")) {
      current = undefined;
      renameFrom = undefined;
      isNew = false;
      i++;
      continue;
    }
    if (line.startsWith("new file mode")) {
      isNew = true;
      i++;
      continue;
    }
    if (line.startsWith("rename from ")) {
      renameFrom = line.slice("rename from ".length).trim();
      i++;
      continue;
    }
    if (line.startsWith("--- ") && (lines[i + 1] ?? "").startsWith("+++ ")) {
      const oldPath = stripPrefix(line.slice(4));
      const newPath = stripPrefix((lines[i + 1] ?? "").slice(4));
      if (oldPath === undefined) isNew = true;
      if (newPath === undefined) {
        current = undefined; // deleted file: nothing to scan
      } else {
        current = { path: newPath, isNew, hunks: [], addedLines: [] };
        const from = renameFrom ?? oldPath;
        if (from !== undefined && from !== newPath) current.oldPath = from;
        files.push(current);
      }
      i += 2;
      continue;
    }

    const hm = HUNK_HEADER.exec(line);
    if (hm && current) {
      const hunk: Hunk = {
        oldStart: Number(hm[1]),
        oldLines: hm[2] === undefined ? 1 : Number(hm[2]),
        newStart: Number(hm[3]),
        newLines: hm[4] === undefined ? 1 : Number(hm[4]),
        lines: [],
      };
      current.hunks.push(hunk);
      let oldRemaining = hunk.oldLines;
      let newRemaining = hunk.newLines;
      let oldLine = hunk.oldStart;
      let newLine = hunk.newStart;
      i++;
      while (i < lines.length && (oldRemaining > 0 || newRemaining > 0)) {
        const l = lines[i] ?? "";
        const tag = l.charAt(0);
        if (tag === "\\") {
          i++;
          continue;
        }
        if (tag === "+") {
          hunk.lines.push({ type: "add", content: l.slice(1), newLine });
          current.addedLines.push({ line: newLine, content: l.slice(1) });
          newLine++;
          newRemaining--;
        } else if (tag === "-") {
          hunk.lines.push({ type: "del", content: l.slice(1), oldLine });
          oldLine++;
          oldRemaining--;
        } else if (tag === " " || l === "") {
          hunk.lines.push({ type: "context", content: l.slice(1), oldLine, newLine });
          oldLine++;
          newLine++;
          oldRemaining--;
          newRemaining--;
        } else {
          break;
        }
        i++;
      }
      while ((lines[i] ?? "").startsWith("\\")) i++;
      continue;
    }

    i++;
  }

  if (options.includeSkipped) return files;
  const ignore = options.ignore ?? [];
  return files.filter((f) => !shouldSkipPath(f.path, ignore));
}
