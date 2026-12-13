import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
const meta = JSON.parse(
  readFileSync(new URL("../../src/headers.json", import.meta.url), "utf8"),
);
export default defineConfig({
  plugins: [
    {
      name: "settings-fixture",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "index.html",
          source: readFileSync(new URL("./index.html", import.meta.url)),
        });
      },
    },
  ],
  define: {
    DEBUG_MODE: "true",
    IS_EXTENSION: "false",
    CRXJS_BUILD: "false",
    REPO_BRANCH: '"master"',
    VERSION: '"test"',
    AUTHORS: '""',
    AVAILABLE_LOCALES: '["ru","en"]',
    VOT_VERSION: JSON.stringify(meta.version),
    VOT_AUTHORS: '"Fixture original authors"',
  },
  build: {
    outDir: ".smoke/settings",
    emptyOutDir: false,
    minify: false,
    lib: {
      entry: "tests/settings-ui/entry.ts",
      name: "settingsTest",
      formats: ["iife"],
      fileName: () => "settings.js",
    },
  },
});
