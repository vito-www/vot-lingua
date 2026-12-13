import { defineConfig } from "vite";
export default defineConfig({
  define: {
    DEBUG_MODE: "true",
    IS_EXTENSION: "false",
    CRXJS_BUILD: "false",
    REPO_BRANCH: '"master"',
    VERSION: '"test"',
    AUTHORS: '""',
    AVAILABLE_LOCALES: "[]",
  },
  build: {
    outDir: ".smoke/study",
    emptyOutDir: false,
    minify: false,
    lib: {
      entry: "tests/lingua-study-ui/entry.ts",
      name: "studyTest",
      formats: ["iife"],
      fileName: () => "study.js",
    },
  },
});
