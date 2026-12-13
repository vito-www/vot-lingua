import { LocalAiClient } from "../ai/client";
import { AnkiConnectClient } from "../anki/client";
import type { LinguaSettings } from "../settings";
import { action, element, studyDialog } from "./studyDialog";

export function openConnectionDialog(
  kind: "ai" | "anki",
  settings: LinguaSettings,
  save: (patch: Partial<LinguaSettings>) => Promise<void>,
) {
  const ai = kind === "ai";
  const lifetime = new AbortController();
  const dialog = studyDialog(ai ? "Подключить AI" : "Подключить Anki", () =>
    lifetime.abort(),
  );
  const url = element("input");
  url.value = ai ? settings.linguaAiBaseUrl : settings.linguaAnkiUrl;
  const key = element("input");
  key.type = "password";
  key.autocomplete = "off";
  key.value = ai ? settings.linguaAiApiKey : settings.linguaAnkiApiKey;
  const model = element("input");
  model.value = ai ? settings.linguaAiModel : settings.linguaAnkiDeck;
  const label = (text: string, input: HTMLElement) => {
    const row = element("label", text);
    row.append(input);
    return row;
  };
  const status = element("p");
  status.setAttribute("role", "status");
  dialog.bodyContainer.append(
    element(
      "p",
      ai
        ? "Укажите адрес совместимого сервера (например, http://127.0.0.1:1234/v1). Для проверки отправлю только тест «1». После подключения сюда будут отправляться ваши вопросы и выбранная фраза."
        : "Запустите Anki с AnkiConnect. Черновики доступны и без подключения.",
    ),
    label("Адрес", url),
    label("API-ключ (если нужен)", key),
    label(ai ? "Модель (пусто — выбрать автоматически)" : "Колода", model),
  );
  const fields = [url, key, model];
  for (const field of fields)
    field.addEventListener("input", () => {
      status.textContent = "";
    });

  const apply = action("Проверить и подключить", () => {
    if (apply.disabled) return;
    apply.disabled = true;
    for (const field of fields) field.disabled = true;
    status.textContent = "Проверяю подключение…";
    void (async () => {
      const parsed = new URL(url.value.trim());
      if (!/^https?:$/.test(parsed.protocol))
        throw new Error("Используйте адрес http или https");
      const address = parsed.href;
      const apiKey = key.value.trim();
      const name = model.value.trim();
      const { signal } = lifetime;
      let message: string;
      if (ai) {
        const client = new LocalAiClient({
          baseUrl: address,
          apiKey,
          model: name,
        });
        const selected = await client.verifyChat((id) => {
          status.textContent = "Проверяю ответ модели " + id + "…";
        }, signal);
        signal.throwIfAborted();
        await save({
          linguaAiBaseUrl: address,
          linguaAiApiKey: apiKey,
          linguaAiModel: name,
          linguaAiEnabled: true,
        });
        message = "Модель " + selected + " ответила. AI подключён.";
      } else {
        const client = new AnkiConnectClient({ url: address, apiKey });
        const probe = await client.probe();
        signal.throwIfAborted();
        if (probe.status !== "ok")
          throw new Error(
            "AnkiConnect недоступен. Проверьте адрес, API-ключ и разрешение доступа расширения в AnkiConnect.",
          );
        await save({
          linguaAnkiUrl: address,
          linguaAnkiApiKey: apiKey,
          linguaAnkiDeck: name || "VOT Lingua",
          linguaAnkiEnabled: true,
        });
        message = "Anki подключён. Можно закрыть окно и продолжить.";
      }
      if (!signal.aborted) status.textContent = message;
    })()
      .catch((error) => {
        if (!lifetime.signal.aborted)
          status.textContent =
            error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        apply.disabled = false;
        for (const field of fields) field.disabled = false;
      });
  });
  dialog.bodyContainer.append(apply, status);
  dialog.open();
}
