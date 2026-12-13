import { sourcePlaybackUrl } from "./sourceNavigation";

function isValidNoteSegment(value: string): boolean {
  return (
    !!value &&
    !/[<>:"/\\|?*#^\[\]\u0000-\u001f]/u.test(value) &&
    !/[. ]$/u.test(value) &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(value)
  );
}

function markdownText(value: string): string {
  return value
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/[\\`*_\[\]<>|~$#!=]/gu, "\\$&");
}

export function ruleNoteUri(options: {
  vault: string;
  folder?: string;
  rule: string;
  sentence: string;
  translation: string;
  title: string;
  url: string;
  startMs: number;
}): string {
  const vault = options.vault.trim();
  const rule = options.rule.trim();
  if (!vault) throw new Error("Укажи название хранилища Obsidian.");
  if (!rule) throw new Error("Введи название правила.");
  if (!isValidNoteSegment(rule)) {
    throw new Error(
      "Для названия правила используй обычное имя файла без служебных символов.",
    );
  }
  const folder = options.folder?.trim() ?? "";
  if (folder && !folder.split("/").every(isValidNoteSegment)) {
    throw new Error("Укажи путь внутри хранилища, например Грамматика/Английский.");
  }
  const notePath = (folder ? folder + "/" : "") + rule + ".md";
  const seconds = Math.floor(Math.max(0, options.startMs) / 1000);
  const stamp =
    Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  const url = sourcePlaybackUrl(options);
  const content = [
    "> " + markdownText(options.sentence),
    options.translation.trim() && markdownText(options.translation),
    "[" +
      markdownText(options.title || "Видео") +
      " · " +
      stamp +
      "](<" +
      url +
      ">)",
  ]
    .filter(Boolean)
    .join("\n\n");
  // Obsidian uses percent-encoded components, including %20 for spaces.
  return (
    "obsidian://new?vault=" +
    encodeURIComponent(vault) +
    "&file=" +
    encodeURIComponent(notePath) +
    "&append=true&content=" +
    encodeURIComponent(content)
  );
}
