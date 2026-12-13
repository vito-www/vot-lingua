import fs from "node:fs/promises";
import path from "node:path";
import { zipDir } from "../../../scripts/zip/utils";
import type { BuildConfig } from "../env";
import { distExtDir, rootDir, srcDir } from "../paths";

export async function finalizeChromeBuild(): Promise<void> {
  const chromeDir = path.join(distExtDir, "chrome");

  const zipPath = path.join(distExtDir, "vot-extension-chrome.zip");
  const longVideoDir = path.join(srcDir, "longVideo");
  await fs.mkdir(path.join(chromeDir, "tools"), { recursive: true });
  await fs.copyFile(path.join(longVideoDir, "START.txt"), path.join(chromeDir, "START.txt"));
  await fs.copyFile(path.join(longVideoDir, "prepare_parts.py"), path.join(chromeDir, "tools", "prepare_parts.py"));
  await fs.copyFile(path.join(rootDir, "LICENSE"), path.join(chromeDir, "LICENSE"));
  await zipDir(chromeDir, zipPath);

  console.log(`Chrome package: ${zipPath}`);
}

export async function getChromeExtensionBuildEnv(config: BuildConfig): Promise<{
  headers: { version?: string; author?: string };
  locales: string[];
  branch: string;
}> {
  const { getExtensionHeaders, getLocaleCodes } = await import(
    "./firefox-pipeline"
  );
  const [headers, locales] = await Promise.all([
    getExtensionHeaders(),
    getLocaleCodes(),
  ]);
  return { headers, locales, branch: config.REPO_BRANCH };
}
