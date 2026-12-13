import path from "node:path";
import { crx } from "@crxjs/vite-plugin";
import { defineConfig, type Plugin, type UserConfig } from "vite";
import { buildDefine, getBuildConfig } from "./lib/env";
import {
  finalizeChromeBuild,
  getChromeExtensionBuildEnv,
} from "./lib/extension/chrome-postbuild";
import manifest from "./lib/extension/manifest.config";
import { distExtDir } from "./lib/paths";
import { createBaseViteConfig } from "./lib/vite-base-config";

function chromePackagePlugin(): Plugin {
  return {
    name: "vot-chrome-package",
    apply: "build",
    enforce: "post",
    async closeBundle() {
      await finalizeChromeBuild();
    },
  };
}

export default defineConfig(async ({ mode }) => {
  const buildConfig = getBuildConfig(mode);
  const baseConfig = createBaseViteConfig({ cacheName: "chrome-extension" });
  const { headers, locales, branch } =
    await getChromeExtensionBuildEnv(buildConfig);

  return {
    ...baseConfig,
    plugins: [
      ...(baseConfig.plugins ?? []),
      crx({
        manifest,
        // Chrome injects these directly, including in embedded video frames.
        // Module loaders would fetch extension assets from the frame at startup.
        contentScripts: {
          standaloneFiles: ["src/extension/bridge.ts", "src/index.ts"],
        },
      }),
      chromePackagePlugin(),
    ],
    define: buildDefine({
      debug: false,
      isExtension: true,
      availableLocales: locales,
      repoBranch: branch,
      version: String(headers.version || ""),
      authors: String(headers.author || ""),
      crxjsBuild: true,
    }),
    server: {
      cors: {
        origin: [/chrome-extension:\/\//],
      },
    },
    build: {
      ...baseConfig.build,
      outDir: path.join(distExtDir, "chrome"),
      emptyOutDir: true,
      sourcemap: false,
      minify: "oxc",
    },
  } satisfies UserConfig;
});
