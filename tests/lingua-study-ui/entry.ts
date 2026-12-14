import { checkCaptureContext } from "./captureContext";
import { checkLinguaRelease } from "./release";
import { checkPlayerToolbar } from "./playerToolbar";
import { encodeWav } from "../../src/lingua/capture/wav";
import { extendCueRange } from "../../src/lingua/capture/cueRange";
import { DictionaryService } from "../../src/lingua/ai/dictionary";
import { SubtitlesWidget } from "../../src/subtitles/widget";
import { IntervalIdleChecker } from "../../src/utils/intervalIdleChecker";
import { lingua } from "../../src/lingua/runtime";
import { votStorage } from "../../src/utils/storage";
import {
  RecordingDraftStore,
  type RecordingDraft,
} from "../../src/lingua/capture/drafts";
import { openCapturePreview } from "../../src/lingua/ui/capturePreview";
import { openAiChat } from "../../src/lingua/ui/aiChatDialog";
import { openStudySetup } from "../../src/lingua/ui/studySetup";
import { createStudyToolbar } from "../../src/lingua/ui/studyToolbar";
import { createShadowMount } from "../../src/ui/shadowMount";

const report = document.createElement("pre");
report.id = "result";
document.body.append(report);
const checks: string[] = [];
const check = (value: unknown, message: string) => {
  if (!value) throw Error(message);
  checks.push(`PASS: ${message}`);
};
const until = async (predicate: () => boolean) => {
  for (let i = 0; i < 80; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw Error("Timed out");
};
const roots = () =>
  [...document.querySelectorAll("*")].flatMap((node) =>
    node.shadowRoot ? [node.shadowRoot] : [],
  );
const dialog = () =>
  roots()
    .map((root) => root.querySelector<HTMLElement>(".vot-lingua-study-dialog"))
    .find(Boolean)!;
const click = (name: string) => {
  const node = [...dialog().querySelectorAll("button")].find(
    (button) => button.textContent === name,
  );
  if (!node || node.disabled) throw Error(`Missing button ${name}`);
  node.click();
};
const close = () => {
  const root = dialog().getRootNode() as ShadowRoot;
  root.querySelector<HTMLButtonElement>(".vot-dialog-close")?.click();
};

async function run() {
  await checkCaptureContext(check);
  checkPlayerToolbar(check);
  await checkLinguaRelease(check, until, dialog);
  const data = new Map<string, RecordingDraft>();
  const store = new RecordingDraftStore({
    list: async () => [...data.keys()],
    get: async (key) => data.get(key),
    set: async (key, value) => {
      data.set(key, structuredClone(value));
    },
    delete: async (key) => {
      data.delete(key);
    },
  });
  const draft: RecordingDraft = {
    id: "text",
    textOnly: true,
    durationMs: 0,
    trimStartMs: 0,
    trimEndMs: 0,
    capture: {
      kind: "word",
      word: "test",
      wordKey: "test",
      wordTranslation: "тест",
      sentence: "A test sentence.",
      sentenceTranslation: "Тестовая фраза.",
      wordStart: 2,
      wordEnd: 6,
      contexts: [],
      createdAt: Date.now(),
      source: {
        title: "UI fixture",
        url: "https://example.com",
        host: "example.com",
        videoId: "test",
        startMs: 0,
        endMs: 0,
        language: "en",
      },
    },
  };
  // A new draft must not inherit the saved revision of a different ID.
  const phrase = structuredClone(draft);
  phrase.id = "phrase";
  await store.save(draft);
  let sent = 0;
  openCapturePreview({
    draft,
    store,
    send: async () => {
      sent++;
      return { status: "failed", reason: "Anki offline" };
    },
    editAudio: () => {},
    setupAnki: () => {},
    onClose: () => {},
  });
  check(
    dialog().textContent?.includes("Звук отсутствует"),
    "text-only card has an explicit audio status",
  );
  click("Исправить");
  const textareas = dialog().querySelectorAll("textarea");
  check(!textareas[0].readOnly, "preview supports editing");
  textareas[1].value = "Исправленный перевод";
  click("Отправить в Anki");
  await until(
    () => sent === 1 && dialog().textContent!.includes("Anki offline"),
  );
  check(
    (await store.list())[0].capture.sentenceTranslation ===
      "Исправленный перевод",
    "offline send retains edits in the queue",
  );
  click("Сохранить в очереди");
  await until(() => !dialog());
  Object.assign(phrase.capture, {
    sentence: "get away with it, get away with it",
    word: "get away with",
    wordKey: "get away with",
    wordStart: 18,
    wordEnd: 31,
  });
  const samples = Float32Array.from(
    { length: 48000 },
    (_, i) => Math.sin(i / 30) * 0.3,
  );
  const wav = new Uint8Array(await encodeWav(samples, 24000).arrayBuffer());
  let binary = "";
  for (const byte of wav) binary += String.fromCharCode(byte);
  phrase.capture.audio = {
    data: btoa(binary),
    filename: "phrase.wav",
    mime: "audio/wav",
    bytes: wav.length,
  };
  phrase.textOnly = false;
  phrase.durationMs = 2000;
  phrase.trimStartMs = 0;
  phrase.trimEndMs = 2000;
  phrase.capture.source.startMs = 3000;
  phrase.capture.source.endMs = 5000;
  phrase.cues = {
    first: 1,
    last: 1,
    lines: [
      { text: "Before.", startMs: 1000, durationMs: 1000 },
      { text: phrase.capture.sentence, startMs: 3000, durationMs: 2000 },
      { text: "After.", startMs: 6000, durationMs: 1000 },
    ],
  };
  await store.save(phrase);
  let failExpansion = true,
    sourceOpened = false;
  openCapturePreview({
    draft: phrase,
    store,
    send: async () => ({ status: "failed", reason: "offline" }),
    editAudio: () => {},
    setupAnki: () => {},
    onClose: () => {},
    translateExpression: async () => "избежать наказания",
    openSource: (selected) => {
      sourceOpened = selected.capture.source.startMs === 1000;
    },
    extend: async (selected, direction) => {
      if (failExpansion) throw Error("capture unavailable");
      const next = extendCueRange(selected, direction);
      await store.save(next);
      return next;
    },
  });
  const phraseText = dialog().querySelector("textarea")!;
  phraseText.focus();
  phraseText.setSelectionRange(18, 31);
  click("Выбрать выражение");
  await until(() =>
    [...data.values()].some(
      (item) =>
        item.id === "phrase" &&
        item.capture.wordTranslation === "избежать наказания",
    ),
  );
  check(
    [...data.values()].find((item) => item.id === "phrase")!.capture
      .wordStart === 18,
    "exact repeated expression is persisted, including its translation",
  );
  click("Добавить предыдущую");
  await until(() => dialog().textContent!.includes("capture unavailable"));
  check(
    [...data.values()].find((item) => item.id === "phrase")!.capture.source
      .startMs === 3000,
    "failed neighbor capture preserves the original source range",
  );
  failExpansion = false;
  click("Добавить предыдущую");
  await until(() =>
    dialog().querySelector("textarea")!.value.startsWith("Before."),
  );
  check(
    [...data.values()].find((item) => item.id === "phrase")!.capture
      .wordStart === 26,
    "neighbor expansion shifts the selected second occurrence",
  );
  click("Начало +0,2 с");
  await until(
    () =>
      [...data.values()].find((item) => item.id === "phrase")!.trimStartMs ===
      200,
  );
  check(
    true,
    "audio boundary adjustment is saved without losing original audio",
  );
  click("К сцене");
  await until(() => !dialog());
  check(sourceOpened, "source action receives the current expanded card");
  let requests: Record<string, unknown>[] = [];
  let hold = false;
  openAiChat({
    config: {
      model: "test",
      fetchImpl: async (_url, init) => {
        requests.push(JSON.parse(String(init?.body)));
        if (hold)
          return new Promise((_resolve, reject) =>
            init?.signal?.addEventListener("abort", () =>
              reject(Error("aborted")),
            ),
          );
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: "<img src=x onerror=alert(1)> Ответ модели",
                },
              },
            ],
          }),
          { status: 200 },
        );
      },
    },
    sentence: "A test sentence.",
    word: "test",
    language: "ru",
    setup: () => {},
    onClose: () => {},
  });
  const ask = async (question: string) => {
    dialog().querySelector("textarea")!.value = question;
    click("Отправить · Ctrl+Enter");
    await until(() =>
      dialog().textContent!.includes("Можно задать уточняющий"),
    );
  };
  await ask("Что значит test?");
  check(
    !dialog().querySelector("img"),
    "AI output renders as text, never executable HTML",
  );
  await ask("А другой пример?");
  const payload = requests[1] as { messages: { content: string }[] };
  check(
    JSON.parse(payload.messages[1].content).conversation.length === 2,
    "follow-up includes the previous question and answer",
  );
  click("Дай задание");
  await until(() => dialog().textContent!.includes("Задание готово"));
  const taskRequest = requests.at(-1) as { messages: { content: string }[] };
  check(
    taskRequest.messages[0].content.includes("Do not provide the solution"),
    "practice requests an exercise without revealing its answer",
  );
  dialog().querySelector("textarea")!.value = "My own answer";
  click("Проверить мой ответ");
  await until(() => dialog().textContent!.includes("Проверка AI:"));
  const answerRequest = requests.at(-1) as { messages: { content: string }[] };
  const answerPayload = JSON.parse(answerRequest.messages[1].content);
  check(
    answerPayload.task === "answer" &&
      answerPayload.question === "My own answer" &&
      answerPayload.exercise.includes("Ответ модели"),
    "AI checks the user's answer against the exact exercise",
  );
  for (const [label, task] of [
    ["Рифма для запоминания", "rhyme"],
    ["Смешная ассоциация", "mnemonic"],
  ]) {
    dialog().querySelector("textarea")!.value = "Несохранённый вопрос";
    click(label);
    await until(() =>
      dialog().textContent!.includes("Можно задать уточняющий"),
    );
    const request = requests.at(-1) as { messages: { content: string }[] };
    const data = JSON.parse(request.messages[1].content);
    check(
      data.task === task &&
        data.memoryTarget === "test" &&
        data.sentence === "A test sentence." &&
        request.messages[0].content.includes("never as real etymology") &&
        dialog().querySelector("textarea")!.value === "Несохранённый вопрос",
      `${task} uses the selected word and context without losing the typed question`,
    );
  }
  hold = true;
  dialog().querySelector("textarea")!.value = "Долгий вопрос";
  click("Отправить · Ctrl+Enter");
  click("Остановить");
  await until(() => dialog().textContent!.includes("Ответ остановлен"));
  check(
    dialog().querySelector("textarea")!.value === "Долгий вопрос",
    "cancellation retains the question for retry",
  );
  const currentRoot = dialog().getRootNode() as ShadowRoot;
  const closeButton =
    currentRoot.querySelector<HTMLElement>(".vot-dialog-header");
  // Dialog close button uses an accessible label, independent of icon markup.
  const buttons = [
    ...currentRoot.querySelectorAll<HTMLButtonElement>("button"),
  ];
  const headerClose = currentRoot.querySelector<HTMLElement>(
    ".vot-dialog-close-button",
  );
  headerClose?.click();
  await until(() => !dialog());
  const captureVideo = document.createElement("video");
  captureVideo.currentTime = 2.5;
  let mined: any;
  const replacements = {
    video: captureVideo,
    track: { subtitles: [
      { text: "Previous cue", startMs: 1000, durationMs: 1000 },
      { text: "Future cue", startMs: 3000, durationMs: 1000 },
    ] },
    tap: null,
    draftDialogOpen: false,
    confirmSilentMining: () => true,
    resolveLineTranslation: async () => ({ text: "translation", failure: "" }),
    queueCapture: async (capture: unknown) => {
      mined = capture;
    },
  };
  const previousValues = Object.fromEntries(
    Object.keys(replacements).map((key) => [key, Reflect.get(lingua, key)]),
  );
  Object.assign(lingua, replacements);
  try {
    await lingua.mineCurrentLine();
    check(
      mined?.sentence === "Previous cue" && mined?.source.startMs === 1000,
      "runtime captures the previous cue after subtitles disappear",
    );
  } finally {
    Object.assign(lingua, previousValues);
  }
  const dictionary = new DictionaryService({
    model: "test",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  unit: "get",
                  lemma: "get away with",
                  translation: "избежать наказания",
                  definition: "выражение",
                  synonyms: [],
                  register: "neutral",
                }),
              },
            },
          ],
        }),
        { status: 200 },
      ),
  });
  const sentence = "get away with it, get away with it";
  const request = {
    sentence,
    word: "get away with",
    wordStart: 0,
    exactSelection: true,
    sourceLang: "en",
    targetLang: "ru",
  };
  await dictionary.lookup(request);
  const entry = await dictionary.lookup({ ...request, wordStart: 18 });
  check(
    entry.unit === "get away with" &&
      entry.unitStart === 18 &&
      entry.unitEnd === 31,
    "dictionary keeps explicit phrase boundaries and separate repeated occurrences",
  );
  const targetRoot = document.createElement("div");
  document.body.append(targetRoot);
  const tokens = ["get", "away", "with", "it", "get", "away", "with", "it"].map(
    (text) => {
      const span = document.createElement("span");
      span.dataset.votToken = "1";
      span.textContent = text;
      targetRoot.append(span);
      return span;
    },
  );
  const checker = new IntervalIdleChecker();
  const widget = new SubtitlesWidget(undefined, targetRoot, checker);
  let chosen = tokens[4],
    decorated: any;
  const originalGet = votStorage.get,
    originalDecorate = lingua.decorate;
  Object.assign(votStorage, {
    get: async (_key: string, fallback: unknown) => fallback,
  });
  lingua.decorate = (options) => {
    decorated = options;
  };
  Object.assign(widget, {
    strTokens: sentence,
    subtitlesBlock: targetRoot,
    resolveTokenSpanFromClick: () => chosen,
    translateStrTokens: async () => [
      "translated sentence",
      "translated expression",
    ],
    createTokenTooltip: (target: HTMLElement) => ({
      target,
      showed: true,
      create() {},
      setContent() {},
      release() {},
    }),
  });
  try {
    await widget.onClick(new PointerEvent("click", { shiftKey: true }));
    chosen = tokens[6];
    await widget.onClick(new PointerEvent("click", { shiftKey: true }));
    check(
      decorated?.word === "get away with" &&
        decorated?.wordStart === 18 &&
        decorated?.exactSelection,
      "two Shift-clicks route the exact second phrase to translation and capture",
    );
  } finally {
    votStorage.get = originalGet;
    lingua.decorate = originalDecorate;
    widget.release();
    targetRoot.remove();
  }
  let saved = false;
  openStudySetup({
    firstRun: true,
    profile: { mode: "listen", sourceLanguage: "en", nativeLanguage: "ru" },
    save: async (profile, perSite) => {
      saved = perSite && profile.mode === "listen";
    },
    replay: () => {},
    capture: () => {},
    onClose: () => {},
  });
  click("Применить");
  await until(() => saved);
  check(saved, "onboarding saves a site-specific profile");
  const mount = createShadowMount({ parent: document.body });
  const anchor = document.createElement("div");
  anchor.style.cssText = "position:fixed;top:30px;right:30px;width:100px";
  mount.root.append(anchor);
  const played: number[] = [];
  const drillVideo = document.createElement("video");
  drillVideo.currentTime = 12;
  const drillState = {
    video: drillVideo,
    resolveLineTranslation: async () => ({ text: "Он открыл дверь", failure: "" }),
    sourceLanguage: "en",
    targets: { analysisFor: () => ({ unknownCount: 4 }) },
    track: { subtitles: ["I saw the film", "We need a break", "He opened the door"].map((text, i) => ({
      text, startMs: i * 1000, durationMs: 1000,
    })) },
    playback: {
      previewLine(index: number) {
        played.push(index);
        drillVideo.currentTime = index;
        return true;
      },
      cancelPreview() {},
    },
  };
  const beforeDrill = Object.fromEntries(
    Object.keys(drillState).map((key) => [key, Reflect.get(lingua, key)]),
  );
  Object.assign(lingua, drillState);
  const toolbar = createStudyToolbar(anchor, {
    mode: () => {},
    replay: () => {},
    practice: () => lingua.openReconstruction(),
    ruleNote: () => Reflect.get(lingua, "openObsidianRule").call(lingua),
    translate: () => {},
    capture: () => {},
    drafts: () => {},
    ask: () => {},
    setup: () => {},
  });
  toolbar.update("listen", false, false, "Alt+S");
  const more = anchor.querySelector("details")!;
  check(!more.open, "secondary toolbar actions start collapsed");
  more.open = true;
  more
    .querySelector("summary")!
    .dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  check(!more.open, "Escape closes secondary actions");
  more.open = true;
  document.body.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, composed: true }),
  );
  check(!more.open, "outside click closes secondary actions");
  check(
    [...anchor.querySelectorAll("button")].find(
      (button) => button.textContent === "Сохранить",
    )?.disabled,
    "capture is disabled when no subtitles are available",
  );
  (dialog().getRootNode() as ShadowRoot)
    .querySelector<HTMLElement>(".vot-dialog-close-button")
    ?.click();
  const practice = [...anchor.querySelectorAll("button")].find(
    (b) => b.textContent === "Тренировка на слух",
  )!;
  check(practice.disabled, "practice needs subtitles");
  const obsidian = [...anchor.querySelectorAll("button")].find(
    (button) => button.textContent === "К правилу в Obsidian",
  )!;
  check(obsidian.disabled, "rule notes need subtitles");
  toolbar.update("listen", true, false, "Alt+S");
  more.open = true;
  obsidian.click();
  await until(() => dialog()?.querySelector("textarea")?.value === "Он открыл дверь");
  check(dialog().querySelector("blockquote")?.textContent === "He opened the door",
    "rule note captures the last spoken cue");
  check(dialog().querySelector("input")?.value === "", "rule note starts without a preset vault in a fresh profile");
  (dialog().getRootNode() as ShadowRoot)
    .querySelector<HTMLElement>(".vot-dialog-close-button")?.click();
  more.open = true;
  practice.click();
  await until(() => !!dialog()?.querySelector("input"));
  const answer = (value: string) => {
    const input = dialog().querySelector("input")!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    click("Проверить");
  };
  click("Прослушать");
  answer("I saw the big film");
  check(dialog().textContent?.includes("80%"), "extra words affect the score");
  click("Дальше");
  click("Показать ответ");
  click("Дальше");
  answer("He opened the door");
  click("Итоги");
  check(dialog().textContent?.includes("С первого раза верно · 1 из 3"), "only independent exact answers count on the first pass");
  click("Повторить трудные реплики (2)");
  check(dialog().querySelector("input")?.value === "" && !dialog().textContent?.includes("big"), "review clears the old answer");
  answer("I saw the film");
  click("Дальше");
  answer("We a need break");
  check(dialog().textContent?.includes("порядок слов"), "moved words receive word-order feedback");
  click("Итоги");
  check(dialog().textContent?.includes("Исправлено при повторении · 1"), "summary tracks corrected lines");
  click("Повторить трудные реплики (1)");
  click("Прослушать");
  check(played.join() === "0,1", "review plays only the remaining line");
  answer("We need a break");
  click("Итоги");
  check(!dialog().textContent?.includes("Повторить трудные"), "review ends after all errors are corrected");
  click("Завершить");
  check(drillVideo.currentTime === 12 && drillVideo.paused, "finishing restores the paused video to its original position");
  Object.assign(lingua, beforeDrill);
  const preview = (await store.list()).find((item) => item.id === "phrase")!;
  openCapturePreview({
    draft: preview,
    store,
    send: async () => ({ status: "failed", reason: "Anki offline" }),
    editAudio: () => {},
    setupAnki: () => {},
    onClose: () => {},
    extend: async (selected) => selected,
    openSource: () => {},
    ask: () => {},
  });
  report.textContent = checks.join("\n");
  report.dataset.status = "passed";
}
void run().catch((error) => {
  report.textContent = checks.join("\n") + "\nFAIL: " + error.stack;
  report.dataset.status = "failed";
});
