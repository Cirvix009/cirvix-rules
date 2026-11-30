import { describe, expect, it } from "vitest";
import { parseDiff, shouldSkipPath } from "../src/index.js";
import { globToRegExp } from "../src/glob.js";

const SAMPLE = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 export { a };
@@ -10,2 +11,2 @@ function x() {
-  return 1;
+  return 2;
 }
diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml
index 1111111..2222222 100644
--- a/pnpm-lock.yaml
+++ b/pnpm-lock.yaml
@@ -1 +1 @@
-lockfileVersion: '6.0'
+lockfileVersion: '9.0'
diff --git a/new.ts b/new.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/new.ts
@@ -0,0 +1,2 @@
+export const x = 1;
+--- not a header, just content
\\ No newline at end of file
diff --git a/gone.ts b/gone.ts
deleted file mode 100644
index 4444444..0000000
--- a/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-export {};
diff --git a/old/name.ts b/new/name.ts
similarity index 90%
rename from old/name.ts
rename to new/name.ts
index 5555555..6666666 100644
--- a/old/name.ts
+++ b/new/name.ts
@@ -1 +1 @@
-export const n = 1;
+export const n = 2;
`;

describe("parseDiff", () => {
  const files = parseDiff(SAMPLE);

  it("skips lockfiles and deleted files", () => {
    expect(files.map((f) => f.path)).toEqual(["src/a.ts", "new.ts", "new/name.ts"]);
  });

  it("tracks added line numbers across hunks", () => {
    const a = files.find((f) => f.path === "src/a.ts");
    expect(a?.isNew).toBe(false);
    expect(a?.addedLines).toEqual([
      { line: 2, content: "const b = 3;" },
      { line: 3, content: "const c = 4;" },
      { line: 11, content: "  return 2;" },
    ]);
    expect(a?.hunks).toHaveLength(2);
  });

  it("marks new files and uses hunk counts, not prefixes, to end a hunk", () => {
    const n = files.find((f) => f.path === "new.ts");
    expect(n?.isNew).toBe(true);
    expect(n?.addedLines.map((l) => l.content)).toEqual([
      "export const x = 1;",
      "--- not a header, just content",
    ]);
  });

  it("records renames", () => {
    const r = files.find((f) => f.path === "new/name.ts");
    expect(r?.oldPath).toBe("old/name.ts");
  });

  it("handles CRLF input", () => {
    const crlf = parseDiff(SAMPLE.replace(/\n/g, "\r\n"));
    expect(crlf.map((f) => f.path)).toEqual(["src/a.ts", "new.ts", "new/name.ts"]);
  });

  it("can keep skipped files", () => {
    const all = parseDiff(SAMPLE, { includeSkipped: true });
    expect(all.map((f) => f.path)).toContain("pnpm-lock.yaml");
  });

  it("applies extra ignore globs", () => {
    const some = parseDiff(SAMPLE, { ignore: ["new/**"] });
    expect(some.map((f) => f.path)).toEqual(["src/a.ts", "new.ts"]);
  });
});

describe("shouldSkipPath", () => {
  it.each([
    ["package-lock.json", true],
    ["apps/web/pnpm-lock.yaml", true],
    ["node_modules/x/index.js", true],
    ["packages/a/node_modules/x/index.js", true],
    ["vendor/lib.go", true],
    ["public/app.min.js", true],
    ["src/__generated__/schema.ts", true],
    ["dist/index.js", true],
    ["apps/web/.next/server/page.js", true],
    ["logo.png", true],
    ["src/app/api/route.ts", false],
    ["supabase/migrations/1_init.sql", false],
    ["src/distance.ts", false],
  ])("%s -> %s", (path, skip) => {
    expect(shouldSkipPath(path)).toBe(skip);
  });
});

describe("globToRegExp", () => {
  it("matches globstar and basename patterns", () => {
    expect(globToRegExp("fixtures/**").test("fixtures/a/b.diff")).toBe(true);
    expect(globToRegExp("fixtures/").test("fixtures/a.diff")).toBe(true);
    expect(globToRegExp("*.test.ts").test("src/deep/x.test.ts")).toBe(true);
    expect(globToRegExp("src/*.ts").test("src/deep/x.ts")).toBe(false);
    expect(globToRegExp("**/migrations/*.sql").test("supabase/migrations/1.sql")).toBe(true);
  });
});
