/**
 * Minimal glob matcher: `**` matches any number of path segments, `*` matches
 * within a segment, `?` matches one character. A pattern without a slash
 * matches the basename anywhere in the tree. A trailing slash matches
 * everything under that directory.
 */
export function globToRegExp(pattern: string): RegExp {
  let p = pattern.trim().replace(/\\/g, "/");
  if (p.startsWith("./")) p = p.slice(2);
  if (p.endsWith("/")) p = `${p}**`;
  if (!p.includes("/")) p = `**/${p}`;
  let re = "";
  for (let i = 0; i < p.length; i++) {
    const c = p.charAt(i);
    if (c === "*") {
      if (p.charAt(i + 1) === "*") {
        i++;
        if (p.charAt(i + 1) === "/") {
          i++;
          re += "(?:.*/)?";
        } else {
          re += ".*";
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}

export function matchesAny(path: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => globToRegExp(pattern).test(path));
}
