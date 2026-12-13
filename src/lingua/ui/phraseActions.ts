import { action, element, studyDialog } from "./studyDialog";

/** The dialog owns its pending state; the runtime owns track identity. */
export function openPhraseTranslation(
  text: string,
  current: () => boolean,
  translate: (retry: boolean) => Promise<{ text: string; failure: string }>,
): void {
  let closed = false;
  const dialog = studyDialog("Перевод фразы", () => {
    closed = true;
  });
  const result = element("p");
  result.setAttribute("role", "status");
  const retry = action("Повторить перевод", () => void run(true));
  const isCurrent = () => {
    if (closed) return false;
    if (current()) return true;
    result.textContent =
      "Субтитры или язык изменились. Откройте реплику заново.";
    return false;
  };
  async function run(fresh: boolean) {
    if (retry.disabled) return;
    retry.disabled = true;
    retry.hidden = true;
    if (!isCurrent()) return;
    result.textContent = "Перевожу…";
    try {
      const translated = await translate(fresh);
      if (!isCurrent()) return;
      result.textContent = translated.text || translated.failure;
      retry.hidden = Boolean(translated.text);
    } catch {
      if (!isCurrent()) return;
      result.textContent = "Не удалось получить перевод.";
      retry.hidden = false;
    } finally {
      retry.disabled = false;
    }
  }
  dialog.bodyContainer.append(element("blockquote", text), result, retry);
  dialog.open();
  void run(false);
}

/** Called synchronously on the user's menu action; never read the clipboard. */
export async function copyPhraseUrl(link: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(link);
    return true;
  } catch {
    const dialog = studyDialog("Ссылка на реплику");
    const field = element("input");
    field.readOnly = true;
    field.setAttribute("aria-label", "Ссылка на реплику");
    field.value = link;
    dialog.bodyContainer.append(
      element(
        "p",
        "Браузер не разрешил копирование. Скопируйте ссылку вручную.",
      ),
      field,
    );
    dialog.open();
    field.select();
    return false;
  }
}
