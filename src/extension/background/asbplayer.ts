import { ASBPLAYER_EXPORT } from "../shared/asbplayer";
import { ext, getActiveTab, lastErrorMessage } from "../shared/webext";

const CHROME_ID = "hkledmpjpaehamkiehglnbelcpdflcab";
const FIREFOX_ID = "{e4b27483-2e73-4762-b2ec-8d988a143a40}";
const UNAVAILABLE =
  "Проверь, что в этом браузере включён asbplayer версии 1.23 или новее.";

type Reply = {
  jsonrpc: string;
  id: string;
  result?: { state?: string };
  error?: { message: string };
};

type Port = {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: {
    addListener(listener: (reply: Reply) => void): void;
    removeListener(listener: (reply: Reply) => void): void;
  };
  onDisconnect: { addListener(listener: () => void): void };
};

type SubtitleFile = { name: string; base64: string };
type Tab = { id?: number; url?: string };

export async function sendAsbplayerTrack(
  port: Port,
  version: string,
  file: SubtitleFile,
  checkTab: () => Promise<void>,
): Promise<void> {
  let disconnected = false;
  let rejectPending: ((reason: Error) => void) | undefined;
  port.onDisconnect.addListener(() => {
    lastErrorMessage();
    disconnected = true;
    rejectPending?.(new Error(UNAVAILABLE));
  });

  function call(
    method: string,
    params: object,
  ): Promise<NonNullable<Reply["result"]>> {
    if (disconnected) throw new Error(UNAVAILABLE);
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      function finish() {
        clearTimeout(timer);
        port.onMessage.removeListener(onReply);
        rejectPending = undefined;
      }
      function fail(error: Error) {
        finish();
        reject(error);
      }
      function onReply(reply: Reply) {
        if (reply?.jsonrpc !== "2.0" || reply.id !== id) return;
        finish();
        if (reply.error || !reply.result) {
          reject(
            new Error(reply.error?.message || "Некорректный ответ asbplayer."),
          );
        } else resolve(reply.result);
      }
      const timer = setTimeout(
        () => fail(new Error("asbplayer не ответил. " + UNAVAILABLE)),
        8000,
      );
      rejectPending = fail;
      port.onMessage.addListener(onReply);
      try {
        port.postMessage({ jsonrpc: "2.0", id, method, params });
      } catch {
        fail(new Error(UNAVAILABLE));
      }
    });
  }

  try {
    let { state } = await call("initialize", { name: "VOT Lingua", version });
    const deadline = Date.now() + 90_000;
    while (state === "pending" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 750));
      ({ state } = await call("approval-state", {}));
    }
    if (state !== "approved") {
      throw new Error(
        state === "denied"
          ? "asbplayer отклонил подключение VOT Lingua."
          : "Подтверди подключение в asbplayer и повтори передачу.",
      );
    }
    // Without mediaId asbplayer uses the active tab and handles its video selector.
    await checkTab();
    await call("load-subtitles", { files: [file] });
  } finally {
    if (!disconnected) port.disconnect();
  }
}

export function registerAsbplayer(): void {
  const runtime = ext?.runtime;
  runtime?.onMessage?.addListener?.(
    (
      message: { type?: string; file?: SubtitleFile } | null,
      sender: { tab?: Tab },
      respond: (reply: { ok: boolean; error?: string }) => void,
    ) => {
      if (message?.type !== ASBPLAYER_EXPORT) return;
      const file = message.file;
      const source = sender.tab;
      if (
        typeof source?.id !== "number" ||
        typeof file?.name !== "string" ||
        !file.name.endsWith(".srt") ||
        typeof file.base64 !== "string" ||
        !file.base64
      ) {
        respond({
          ok: false,
          error: "Не удалось прочитать дорожку VOT Lingua.",
        });
        return;
      }
      const checkTab = async () => {
        const active = await getActiveTab();
        if (active?.id !== source.id || (source.url && active?.url && active.url !== source.url)) {
          throw new Error(
            "Вернись на вкладку с исходным видео и повтори передачу.",
          );
        }
      };
      void (async () => {
        await checkTab();
        const id = runtime.getURL?.("").startsWith("moz-extension:")
          ? FIREFOX_ID
          : CHROME_ID;
        const port = runtime.connect?.(id, { name: "asbplayer-external-v1" }) as
          | Port
          | undefined;
        if (!port) throw new Error(UNAVAILABLE);
        const manifest = runtime.getManifest?.() as { version: string };
        await sendAsbplayerTrack(port, manifest.version, file, checkTab);
      })().then(
        () => respond({ ok: true }),
        (error) =>
          respond({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
      );
      return true;
    },
  );
}
