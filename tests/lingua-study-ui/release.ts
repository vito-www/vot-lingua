import { copyPhraseUrl } from "../../src/lingua/ui/phraseActions";
import { lingua } from "../../src/lingua/runtime";
import { LINGUA_DEFAULTS } from "../../src/lingua/settings";
import { openConnectionDialog } from "../../src/lingua/ui/connectionDialog";
import { createLinguaSettingsSection } from "../../src/lingua/ui/settingsSection";
import { SubtitlesWidget } from "../../src/subtitles/widget";
import { IntervalIdleChecker } from "../../src/utils/intervalIdleChecker";
import { votStorage } from "../../src/utils/storage";

export async function checkLinguaRelease(
  check: (ok: unknown, label: string) => void,
  until: (ok: () => boolean) => Promise<void>,
  dialog: () => HTMLElement,
) {
  const close = () =>
    (dialog().getRootNode() as ShadowRoot)
      .querySelector<HTMLElement>(".vot-dialog-close-button")!
      .click();
  const nextTask = () => new Promise((resolve) => setTimeout(resolve, 30));
  const requests: {
    url: string;
    data?: string;
    onload: (r: unknown) => void;
  }[] = [];
  const previous = Reflect.get(globalThis, "GM_xmlhttpRequest");
  Reflect.set(
    globalThis,
    "GM_xmlhttpRequest",
    (request: (typeof requests)[number]) => {
      requests.push(request);
      return { abort() {} };
    },
  );
  const reply = async (json: unknown) => {
    await until(() => requests.length > 0);
    const request = requests.shift()!;
    request.onload({ status: 200, response: new Blob([JSON.stringify(json)]) });
    return request;
  };
  const saved: any[] = [];
  const open = (kind: "ai" | "anki") => {
    openConnectionDialog(kind, { ...LINGUA_DEFAULTS }, async (patch) => {
      saved.push(patch);
    });
    const [url, key, model] = dialog().querySelectorAll("input");
    const button = dialog().querySelector("button")!;
    return { url, key, model, button };
  };
  try {
    const { button, model, key, url } = open("ai");
    for (const [ids, pinned] of [
      [[], ""],
      [["embedding-1"], ""],
      [["chat"], "missing"],
      [["chat", "whisper"], "whisper"],
    ] as const) {
      model.value = pinned;
      button.click();
      await reply({ data: ids.map((id) => ({ id })) });
      await until(() => !button.disabled);
      check(
        !saved.length && !requests.length,
        "do not connect with empty, incompatible or missing model: " + pinned,
      );
    }
    model.value = "";
    button.click();
    await reply({ data: [{ id: "chat" }] });
    await reply({ choices: [] });
    await until(() => !button.disabled);
    check(
      !saved.length && dialog().textContent?.includes("пустой ответ"),
      "empty completion is not success",
    );
    key.value = "fixture";
    button.click();
    check(
      [url, key, model].every((field) => field.disabled),
      "connection form locked while checking",
    );
    key.value = "late";
    model.value = "untested";
    url.value = "https://invalid.invalid";
    await reply({ data: [{ id: "embed" }, { id: "chat" }] });
    const request = await reply({ choices: [{ message: { content: "1" } }] });
    await until(() => !button.disabled);
    const body = JSON.parse(request.data!);
    check(
      body.model === "chat" &&
        body.messages[1].content === "1" &&
        request.url === LINGUA_DEFAULTS.linguaAiBaseUrl + "/chat/completions",
      "test only the selected chat endpoint without subtitle context",
    );
    check(
      saved.length === 1 &&
        saved[0].linguaAiApiKey === "fixture" &&
        saved[0].linguaAiBaseUrl === LINGUA_DEFAULTS.linguaAiBaseUrl &&
        saved[0].linguaAiModel === "",
      "only the tested snapshot persists, retaining automatic mode",
    );
    close();
    const cancelled = open("ai");
    cancelled.button.click();
    close();
    await reply({ data: [{ id: "chat" }] });
    await nextTask();
    check(
      saved.length === 1 && !requests.length,
      "closing during model discovery prevents completion and save",
    );
    const anki = open("anki");
    anki.model.value = "Deck";
    anki.button.click();
    anki.model.value = "wrong";
    await reply({ result: 6, error: null });
    await reply({ result: ["Deck"], error: null });
    await reply({ result: ["Basic"], error: null });
    await until(() => !anki.button.disabled);
    check(
      saved[1]?.linguaAnkiDeck === "Deck",
      "Anki also persists only the tested snapshot",
    );
    close();
    const settings = createLinguaSettingsSection();
    const test = [...settings.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Проверить модель",
    )!;
    const server = [...settings.container.querySelectorAll("input")].find(
      (field) => field.value === LINGUA_DEFAULTS.linguaAiBaseUrl,
    )!;
    const embed = "text-embedding-nomic-embed-text-v1.5";
    const advertised = { object: "model", id: embed };
    const status = (state: string) =>
      settings.container.querySelector<HTMLElement>(
        '[data-state="' + state + '"]',
      )?.textContent ?? "";
    server.value = "http://localhost:1234/v1";
    server.dispatchEvent(new Event("input"));
    test.click();
    const discover = await reply({ data: [advertised] });
    await until(() => Boolean(status("fail")));
    check(
      discover.url === "http://localhost:1234/v1/models" &&
        status("fail").includes("только модели эмбеддингов") &&
        status("fail").includes("LM Studio") &&
        status("fail").includes("оставьте пустым") &&
        !requests.length,
      "settings: embeddings-only server gives a setup hint without a chat request",
    );
    test.click();
    await reply({
      data: [
        advertised,
        { id: "vector-only", type: "embedding" },
        { id: "local-chat" },
      ],
    });
    const auto = await reply({ choices: [{ message: { content: "1" } }] });
    await until(() => Boolean(status("ok")));
    check(
      JSON.parse(auto.data!).model === "local-chat" &&
        status("ok").includes("local-chat") &&
        !requests.length,
      "settings: auto skips embedding ids and typed embedding models, then tests the chat model",
    );
    const name =
      [...settings.container.querySelectorAll("input")].find(
        (field) =>
          field !== server &&
          field.parentElement?.textContent?.includes("выбрать автоматически"),
      ) ??
      server.closest("vot-block")?.nextElementSibling?.querySelector("input");
    if (!name) throw Error("model input missing");
    name.value = embed;
    name.dispatchEvent(new Event("input"));
    test.click();
    await reply({ data: [advertised, { id: "local-chat" }] });
    await until(() => Boolean(status("fail")));
    check(
      status("fail").includes("Указанная модель") && !requests.length,
      "settings: manual embedding model fails instead of silently switching",
    );
    name.value = "local-chat";
    name.dispatchEvent(new Event("input"));
    test.click();
    await reply({ data: [{ id: "other-chat" }, { id: "local-chat" }] });
    const manual = await reply({ choices: [{ message: { content: "1" } }] });
    await until(() => Boolean(status("ok")));
    check(
      JSON.parse(manual.data!).model === "local-chat" && !requests.length,
      "settings: manual chat model wins over first candidate",
    );
    name.value = "";
    name.dispatchEvent(new Event("input"));
    test.click();
    server.value = "https://invalid.invalid";
    server.dispatchEvent(new Event("input"));
    await reply({ data: [{ id: "chat" }] });
    await nextTask();
    check(
      !requests.length &&
        !settings.container.querySelector('[data-state="ok"]'),
      "editing the server invalidates an in-flight settings check",
    );
  } finally {
    Reflect.set(globalThis, "GM_xmlhttpRequest", previous);
  }

  const clipboardDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "clipboard",
  );
  const safe = "https://www.youtube.com/watch?v=gmuTjeQUbTM&t=19344s";
  const copied: string[] = [];
  try {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          copied.push(value);
        },
      },
    });
    check(
      (await copyPhraseUrl(safe)) && copied.length === 1 && copied[0] === safe,
      "copy writes only the canonical URL to the fake clipboard",
    );
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    check(
      !(await copyPhraseUrl(safe)) &&
        dialog().querySelector("input")?.value === safe &&
        dialog().querySelector("input")?.readOnly,
      "blocked clipboard presents a read-only manual fallback",
    );
    close();
  } finally {
    if (clipboardDescriptor)
      Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
    else Reflect.deleteProperty(navigator, "clipboard");
  }

  const root = document.createElement("div");
  root.style.cssText = "width:800px;height:450px;position:relative";
  const video = document.createElement("video");
  root.append(video);
  document.body.append(root);
  const oldFetch = globalThis.fetch;
  const oldGet = votStorage.get;
  const oldRaw = votStorage.getRaw;
  const state = {
    settingsLoaded: true,
    settings: { ...LINGUA_DEFAULTS, linguaDualSubtitles: true },
    firstRunChecked: true,
    ensureTap: () => {},
    nativeLanguage: "ru",
  };
  const original = Object.fromEntries(
    Object.keys(state).map((k) => [k, Reflect.get(lingua, k)]),
  );
  Object.assign(lingua, state);
  Object.assign(votStorage, {
    get: async (_key: string, fallback: unknown) => fallback,
    getRaw: async () => undefined,
  });
  const batches: { lang: string; send: (lines: string[]) => void }[] = [];
  let manual = 0;
  globalThis.fetch = async (_url, init) => {
    if (init?.method !== "POST") {
      manual++;
      return Response.json({ translations: ["Second"] });
    }
    const { lang, text } = JSON.parse(String(init.body));
    if (text.length === 1 && text[0] === "Second") {
      manual++;
      return Response.json({ translations: ["Ручной перевод"] });
    }
    return new Promise((resolve) =>
      batches.push({
        lang,
        send: (lines) => resolve(Response.json({ translations: lines })),
      }),
    );
  };
  const track = () => ({
    format: "srt" as const,
    subtitles: ["First", "Second"].map((text, i) => {
      const timing = { text, startMs: 1000 * (i + 1), durationMs: 900 };
      return {
        ...timing,
        speakerId: "0",
        tokens: [{ ...timing, isWordLike: true }],
      };
    }),
  });
  const checker = new IntervalIdleChecker();
  checker.start();
  const widget = new SubtitlesWidget(video, root, checker);
  const dual = () =>
    root.querySelector(".vot-lingua-dual")?.textContent?.trim();
  try {
    video.currentTime = 1.2;
    widget.setContent(track(), "en");
    await until(() => batches.length === 1);
    check(
      batches[0].lang === "en-ru" && !dual(),
      "first request uses the actual track language",
    );
    video.currentTime = 2.2;
    video.dispatchEvent(new Event("seeked"));
    await until(() =>
      Boolean(
        root.querySelector(".vot-subtitles")?.textContent?.includes("Second"),
      ),
    );
    batches[0].send(["First", "Вторая"]);
    await until(() => dual() === "Вторая");
    check(
      video.paused,
      "late translation renders after seek without another frame",
    );
    lingua.setRecordingSettings({ linguaAutoPause: true });
    widget.update();
    await nextTask();
    check(
      batches.length === 1 && dual() === "Вторая",
      "unrelated settings retain an unchanged-first-line cache",
    );
    widget.setContent(track(), "de");
    await until(() => batches.length === 2);
    widget.setContent(track(), "fr");
    await until(() => batches.length === 3);
    batches[1].send(["Alt", "Старая дорожка"]);
    await nextTask();
    check(
      !dual() && batches[2].lang === "fr-ru",
      "late results from a replaced track stay hidden",
    );
    batches[2].send(["Un", "Новая дорожка"]);
    await until(() => dual() === "Новая дорожка");
    lingua.setRecordingSettings({ linguaDualSubtitles: false });
    check(!dual(), "turning off dual subtitles clears the paused overlay");
    lingua.setRecordingAnchor(root);
    const translate = [...root.querySelectorAll("button")].find(
      (b) => b.textContent === "Перевод",
    )!;
    translate.click();
    await until(() => !!dialog()?.querySelector("button:not([hidden])"));
    const retry = dialog().querySelector("button")!;
    check(
      retry.textContent === "Повторить перевод" && manual === 1,
      "an untranslated echo offers a manual retry only",
    );
    retry.click();
    await until(() =>
      Boolean(dialog().textContent?.includes("Ручной перевод")),
    );
    check(
      manual === 2 && retry.hidden && video.currentTime === 2.2,
      "manual retry translates only the selected phrase without seeking",
    );
    close();
    widget.setContent(track(), "ru");
    lingua.setRecordingSettings({ linguaDualSubtitles: true });
    await nextTask();
    check(
      batches.length === 3 && !dual(),
      "same-language track does not send batches",
    );
    widget.setContent(track(), "es");
    await until(() => batches.length === 4);
    widget.release();
    batches[3].send(["Uno", "Не показывать"]);
    await nextTask();
    check(
      !dual() && !root.querySelector(".vot-subtitles"),
      "released overlay cannot be resurrected by a late batch",
    );
  } finally {
    lingua.clearRecordingAnchor(root);
    widget.release();
    checker.destroy();
    root.remove();
    globalThis.fetch = oldFetch;
    Object.assign(votStorage, { get: oldGet, getRaw: oldRaw });
    Object.assign(lingua, original);
  }
}
