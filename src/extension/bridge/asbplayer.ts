import { blobToLinguaMedia } from "../../lingua/capture/mediaBlob";
import { ASBPLAYER_EXPORT, ASBPLAYER_READ_TRACK } from "../shared/asbplayer";
import { runtimeSendMessage } from "../shared/webext";

export function registerAsbplayerExport(): void {
  // Listen in the isolated world. A page message cannot initiate a transfer.
  document.addEventListener(
    "click",
    async (event) => {
      if (!event.isTrusted) return;
      const button = event.composedPath()[0];
      if (
        !(button instanceof HTMLButtonElement) ||
        button.dataset.votAction !== ASBPLAYER_EXPORT ||
        button.disabled ||
        button.hasAttribute("aria-busy")
      )
        return;
      const status = button.nextElementSibling;
      if (!(status instanceof HTMLOutputElement)) return;

      button.setAttribute("aria-busy", "true");
      status.textContent =
        "Подключение… При первом запуске разреши доступ в asbplayer.";
      try {
        // The page-world widget supplies the current track synchronously on demand.
        button.dispatchEvent(new Event(ASBPLAYER_READ_TRACK));
        const payload = button.value;
        button.value = "";
        if (!payload) throw new Error("Выбери дорожку субтитров в VOT Lingua.");
        const { name, text } = JSON.parse(payload);
        if (
          typeof name !== "string" ||
          typeof text !== "string" ||
          !text.trim()
        ) {
          throw new Error("Дорожка субтитров пуста.");
        }
        const file = await blobToLinguaMedia(new Blob([text]), name);
        const reply = await runtimeSendMessage<{ ok: boolean; error?: string }>(
          {
            type: ASBPLAYER_EXPORT,
            file: { name, base64: file.data },
          },
        );
        if (!reply?.ok)
          throw new Error(reply?.error || "Ошибка передачи субтитров.");
        status.textContent = "Субтитры переданы в asbplayer.";
      } catch (error) {
        status.textContent =
          error instanceof Error ? error.message : String(error);
      } finally {
        button.removeAttribute("aria-busy");
      }
    },
    true,
  );
}
