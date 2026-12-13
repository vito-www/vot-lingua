import { defineConfig } from "vite";
export default defineConfig({
  define: { DEBUG_MODE: "true", IS_EXTENSION: "false", CRXJS_BUILD: "false", REPO_BRANCH: '"master"', VERSION: '"test"', AUTHORS: '""', AVAILABLE_LOCALES: "[]" },
  build: { outDir: "desktop/.smoke/editor", emptyOutDir: false, minify: false, lib: { entry: "tests/lingua-editor-ui/entry.ts", name: "editorTest", formats: ["iife"], fileName: () => "editor.js" } },
});
