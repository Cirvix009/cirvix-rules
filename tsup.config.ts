import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts", cli: "src/cli.ts" },
    format: ["esm"],
    target: "node18",
    platform: "node",
    dts: { entry: { index: "src/index.ts" } },
    clean: true,
    sourcemap: true,
    outDir: "dist",
  },
  {
    // Self-contained bundle for the GitHub Action. Committed to the repo so
    // `uses: Cirvix009/cirvix-rules@v0` works without an install step.
    entry: { index: "src/action.ts" },
    format: ["esm"],
    target: "node18",
    platform: "node",
    outDir: "action",
    outExtension: () => ({ js: ".mjs" }),
    splitting: false,
    sourcemap: false,
    clean: true,
    noExternal: [/.*/],
  },
]);
