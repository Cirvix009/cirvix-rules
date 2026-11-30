import type { DiffFile } from "./types.js";

/** A searchable block of text that maps character offsets back to file lines. */
export interface TextView {
  text: string;
  lineAt(offset: number): number;
}

function makeView(rows: readonly { line: number; content: string }[]): TextView {
  const starts: number[] = [];
  const lineNos: number[] = [];
  let text = "";
  for (const row of rows) {
    starts.push(text.length);
    lineNos.push(row.line);
    text += row.content + "\n";
  }
  return {
    text,
    lineAt(offset: number): number {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if ((starts[mid] ?? 0) <= offset) lo = mid;
        else hi = mid - 1;
      }
      return lineNos[lo] ?? 1;
    },
  };
}

/** Only the lines the diff added, joined, with their real line numbers. */
export function addedView(file: DiffFile): TextView {
  return makeView(file.addedLines);
}

/**
 * The whole post-change file, when we know it: the caller supplied `content`,
 * or the file is new, so the added lines are the whole file. Undefined for
 * modified files without `content`. Rules that look for something *missing*
 * use this so they never judge a file from a fragment.
 */
export function fullView(file: DiffFile): TextView | undefined {
  if (file.content !== undefined) {
    return makeView(
      file.content.split(/\r?\n/).map((content, idx) => ({ line: idx + 1, content })),
    );
  }
  if (file.isNew) return addedView(file);
  return undefined;
}

/** True when `line` (new-file numbering) was added by the diff. */
export function isAddedLine(file: DiffFile, line: number): boolean {
  return file.addedLines.some((l) => l.line === line);
}

/**
 * Given the index of an opening parenthesis, return the text between it and
 * its matching close paren. Skips strings, template literals and comments.
 * Returns undefined if the call is not closed within `text`.
 */
export function extractParenArgs(text: string, openIdx: number): string | undefined {
  if (text.charAt(openIdx) !== "(") return undefined;
  let depth = 0;
  let i = openIdx;
  while (i < text.length) {
    const c = text.charAt(i);
    if (c === "'" || c === '"' || c === "`") {
      i = skipString(text, i);
      continue;
    }
    if (c === "/" && text.charAt(i + 1) === "/") {
      const nl = text.indexOf("\n", i);
      i = nl === -1 ? text.length : nl;
      continue;
    }
    if (c === "/" && text.charAt(i + 1) === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") {
      depth--;
      if (depth === 0) return c === ")" ? text.slice(openIdx + 1, i) : undefined;
    }
    i++;
  }
  return undefined;
}

function skipString(text: string, start: number): number {
  const quote = text.charAt(start);
  let i = start + 1;
  while (i < text.length) {
    const c = text.charAt(i);
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (quote === "`" && c === "$" && text.charAt(i + 1) === "{") {
      let depth = 1;
      i += 2;
      while (i < text.length && depth > 0) {
        const d = text.charAt(i);
        if (d === "'" || d === '"' || d === "`") {
          i = skipString(text, i);
          continue;
        }
        if (d === "{") depth++;
        else if (d === "}") depth--;
        i++;
      }
      continue;
    }
    if (c === quote) return i + 1;
    if (c === "\n" && quote !== "`") return i + 1;
    i++;
  }
  return i;
}

/**
 * Returns a predicate telling whether an offset falls inside a string literal
 * or a comment. Rules use it to ignore code-shaped text in docs strings,
 * prompt templates and comments. The scan is lexical and approximate: a regex
 * literal containing a quote can hide the rest of its line, which only ever
 * causes a miss, never a false positive.
 */
export function literalChecker(text: string): (offset: number) => boolean {
  const starts: number[] = [];
  const ends: number[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text.charAt(i);
    let end = -1;
    if (c === "'" || c === '"' || c === "`") end = skipString(text, i);
    else if (c === "/" && text.charAt(i + 1) === "/") {
      const nl = text.indexOf("\n", i);
      end = nl === -1 ? text.length : nl;
    } else if (c === "/" && text.charAt(i + 1) === "*") {
      const close = text.indexOf("*/", i + 2);
      end = close === -1 ? text.length : close + 2;
    }
    if (end === -1) {
      i++;
      continue;
    }
    starts.push(i);
    ends.push(end);
    i = end;
  }
  return (offset: number): boolean => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const s = starts[mid] ?? 0;
      const e = ends[mid] ?? 0;
      if (offset < s) hi = mid - 1;
      else if (offset >= e) lo = mid + 1;
      else return true;
    }
    return false;
  };
}

/** Shannon entropy in bits per character. */
export function shannonEntropy(value: string): number {
  if (value.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / value.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/** Iterate regex matches. The regex must have the g flag. */
export function* matchAll(re: RegExp, text: string): Generator<RegExpExecArray> {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    yield m;
    if (m[0].length === 0) re.lastIndex++;
  }
}
