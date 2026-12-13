import { defineConfig } from "vite";
export default defineConfig({
  define: {
    DEBUG_MODE: "true",
    IS_EXTENSION: "true",
    CRXJS_BUILD: "false",
    REPO_BRANCH: '"master"',
    VERSION: '"test"',
    AUTHORS: '""',
    AVAILABLE_LOCALES: "[]",
  },
  build: {
    outDir: ".smoke/resume",
    emptyOutDir: false,
    minify: false,
    lib: {
      entry: "tests/long-video-ui/entry.js",
      name: "resumeTest",
      formats: ["iife"],
      fileName: () => "resume.js",
    },
  },
});
