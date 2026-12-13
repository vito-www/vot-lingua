import UI from "../../ui";
import Checkbox from "../../ui/components/checkbox";
import Textfield from "../../ui/components/textfield";
import debug from "../../utils/debug";
import { votStorage } from "../../utils/storage";
import { LocalAiClient } from "../ai/client";
import { AnkiConnectClient } from "../anki/client";
import { browseNotes, checkDeckHealth } from "../anki/health";
import { installLadder } from "../anki/ladder";
import { ensureLinguaModel } from "../anki/noteModel";
import {
  bindingFromEvent,
  formatRecordingBinding,
  sameRecordingBinding,
  validateRecordingBinding,
} from "../capture/manualRecording";
import { lingua } from "../runtime";
import { LINGUA_DEFAULTS, type LinguaSettings } from "../settings";
import { openHealthDialog } from "./healthDialog";

/**
 * The VOT Lingua block inside VOT's settings dialog.
 *
 * Built as one self-contained node with a single insertion point, rather than
 * fifteen fields threaded through the existing settings class: the learning
 * layer stays removable, and the host file gains two lines instead of sixty.
 *
 * The diagnostics are the point of this panel. Both backends fail in ways whose
 * raw error says nothing useful — AnkiConnect answers 403 when it dislikes the
 * Origin, LM Studio answers 400 when the model will not fit — so each check
 * ends in an instruction rather than a status code.
 */

export type LinguaSettingsSection = {
  container: HTMLElement;
  /** Re-reads storage; call when the dialog is reopened. */
  refresh(): Promise<void>;
};

type CheckState = "idle" | "busy" | "ok" | "warn" | "fail";

function createStatusLine(): {
  el: HTMLElement;
  set(state: CheckState, text: string): void;
} {
  const el = UI.createEl("vot-block", ["vot-lingua-check-status"]);
  el.hidden = true;

  return {
    el,
    set(state, text) {
      el.hidden = state === "idle";
      el.textContent = text;
      el.dataset.state = state;
    },
  };
}

function createSubheader(text: string): HTMLElement {
  return UI.createEl("vot-block", ["vot-lingua-subheader"], text);
}

function createHint(text: string): HTMLElement {
  return UI.createEl("vot-block", ["vot-lingua-hint"], text);
}

function createButton(text: string): HTMLElement {
  return UI.createEl("button", ["vot-lingua-check-button"], text);
}

/**
 * The extension's own origin, which is what AnkiConnect must be told to allow.
 * Unavailable when the script runs in the page world, where we can only point
 * the user at chrome://extensions.
 */
function resolveExtensionOrigin(): string | null {
  try {
    const id = (globalThis as { chrome?: { runtime?: { id?: string } } }).chrome
      ?.runtime?.id;
    return id ? `chrome-extension://${id}` : null;
  } catch {
    return null;
  }
}

export function createLinguaSettingsSection(
  globalPortal?: HTMLElement,
): LinguaSettingsSection {
  const container = UI.createEl("vot-block", ["vot-lingua-settings"]);
  const studySetup = createButton("Режимы и настройки сайта");
  studySetup.addEventListener("click", () => lingua.openStudySettings());
  const askAi = createButton("Спросить AI");
  askAi.addEventListener("click", () => lingua.askAi());
  container.append(studySetup, askAi);
  let settings: LinguaSettings = { ...LINGUA_DEFAULTS };

  // The settings view is the only place that knows the shadow portal, and a
  // dialog mounted anywhere else would render without any of our styles.
  if (globalPortal) {
    lingua.setPortal(globalPortal);
  }

  const persist = <K extends keyof LinguaSettings>(
    key: K,
    value: LinguaSettings[K],
  ): void => {
    settings[key] = value;
    void votStorage
      .set(key, value)
      .then(() => {
        lingua.setRecordingSettings({ [key]: value });
      })
      .catch((error: unknown) => {
        debug.warn("[lingua] failed to persist setting", key, error);
      });
  };

  // --- Anki ---------------------------------------------------------------

  const ankiEnabled = new Checkbox({
    labelHtml: "Синхронизация с Anki",
    checked: settings.linguaAnkiEnabled,
  });
  const ankiUrl = new Textfield({
    labelHtml: "Адрес AnkiConnect",
    placeholder: LINGUA_DEFAULTS.linguaAnkiUrl,
    value: settings.linguaAnkiUrl,
  });
  const ankiDeck = new Textfield({
    labelHtml: "Колода",
    placeholder: LINGUA_DEFAULTS.linguaAnkiDeck,
    value: settings.linguaAnkiDeck,
  });
  const ankiKey = new Textfield({
    labelHtml: "apiKey (только если задан в аддоне)",
    value: settings.linguaAnkiApiKey,
  });
  ankiKey.input.setAttribute("type", "password");
  ankiKey.input.autocomplete = "off";
  const ankiMerge = new Checkbox({
    labelHtml: "Накапливать контексты в одной заметке",
    checked: settings.linguaAnkiMergeContexts,
  });
  const ankiCheckButton = createButton("Проверить Anki");
  const ankiStatus = createStatusLine();

  ankiEnabled.addEventListener("change", (checked) =>
    persist("linguaAnkiEnabled", checked),
  );
  ankiUrl.addEventListener("change", (value) =>
    persist("linguaAnkiUrl", value.trim() || LINGUA_DEFAULTS.linguaAnkiUrl),
  );
  ankiDeck.addEventListener("change", (value) =>
    persist("linguaAnkiDeck", value.trim() || LINGUA_DEFAULTS.linguaAnkiDeck),
  );
  ankiKey.addEventListener("change", (value) =>
    persist("linguaAnkiApiKey", value.trim()),
  );
  ankiMerge.addEventListener("change", (checked) =>
    persist("linguaAnkiMergeContexts", checked),
  );

  ankiCheckButton.addEventListener("click", async (event) => {
    event.preventDefault();
    ankiStatus.set("busy", "Проверяю…");

    const client = new AnkiConnectClient({
      url: ankiUrl.value || LINGUA_DEFAULTS.linguaAnkiUrl,
      apiKey: ankiKey.value,
    });
    const result = await client.probe();

    if (result.status === "ok") {
      const deck = ankiDeck.value || LINGUA_DEFAULTS.linguaAnkiDeck;
      const exists = result.decks.includes(deck);
      ankiStatus.set(
        "ok",
        exists
          ? `AnkiConnect v${result.version}, колода «${deck}» на месте`
          : `AnkiConnect v${result.version}. Колоды «${deck}» нет — создам при первой карточке`,
      );
      return;
    }

    if (result.kind === "forbidden") {
      const origin = resolveExtensionOrigin();
      ankiStatus.set(
        "fail",
        origin
          ? `AnkiConnect отклоняет запросы. Инструменты → Дополнения → AnkiConnect → Настройки, добавьте в webCorsOriginList: ${origin}`
          : "AnkiConnect отклоняет запросы. Добавьте источник расширения в webCorsOriginList (ID видно на chrome://extensions)",
      );
      return;
    }

    if (result.kind === "unreachable") {
      ankiStatus.set(
        "fail",
        "Anki не отвечает. Запущен ли он и стоит ли аддон AnkiConnect (код 2055492159)?",
      );
      return;
    }

    ankiStatus.set("fail", result.message);
  });

  const ladder = new Checkbox({
    labelHtml: "Лестница созревания: узнавание → пропуск → фраза целиком",
    checked: settings.linguaAnkiLadder,
  });
  const ladderStatus = createStatusLine();

  /**
   * Switching this on is what installs the ladder, rather than a separate
   * button next to it. Two controls for one decision invite the state where the
   * checkbox is on and the note type knows nothing about it — and the promotion
   * pass would then fail every night for a reason the user never sees.
   */
  ladder.addEventListener("change", async (checked) => {
    persist("linguaAnkiLadder", checked);

    if (!checked) {
      lingua.setLadder(false);
      ladderStatus.set(
        "ok",
        "Созревание остановлено. Уже открытые карточки остаются — колода про них знает, новые больше не открываются.",
      );
      return;
    }

    ladderStatus.set("busy", "Обновляю тип заметки…");

    const client = new AnkiConnectClient({
      url: ankiUrl.value || LINGUA_DEFAULTS.linguaAnkiUrl,
      apiKey: ankiKey.value,
    });

    try {
      await ensureLinguaModel(client);
      const report = await installLadder(client);

      const parts: string[] = [];
      if (report.addedFields.length) {
        parts.push(`добавлены поля ${report.addedFields.join(", ")}`);
      }
      if (report.filledGaps) {
        parts.push(`пропуски собраны для ${report.filledGaps} заметок`);
      }
      if (report.pendingGaps) {
        parts.push(
          `ещё ${report.pendingGaps} заметок — при следующем включении`,
        );
      }
      if (report.keptProduction) {
        parts.push(
          `${report.keptProduction} уже изучаемых карточек на производство сохранены как есть`,
        );
      }

      const sync = report.addedFields.length
        ? " Anki попросит полную синхронизацию — это цена нового поля в типе заметки."
        : "";

      ladderStatus.set(
        "ok",
        `Готово${parts.length ? `: ${parts.join("; ")}` : ""}.${sync} Дальше карточки открываются сами, по одному слову за раз.`,
      );

      // Only now: the first pass needs the fields it searches on to exist.
      lingua.setLadder(true);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ladderStatus.set(
        "fail",
        // The action is missing on older addon builds, and that is worth
        // saying plainly instead of showing a bare protocol error.
        /unsupported|unknown action/iu.test(message)
          ? "Аддон AnkiConnect слишком старый — обновите его до последней версии"
          : `Не вышло: ${message}`,
      );
    }
  });

  const healthButton = createButton("Проверить колоду");
  const healthStatus = createStatusLine();

  healthButton.addEventListener("click", async (event) => {
    event.preventDefault();
    healthStatus.set("busy", "Читаю колоду…");

    const client = new AnkiConnectClient({
      url: ankiUrl.value || LINGUA_DEFAULTS.linguaAnkiUrl,
      apiKey: ankiKey.value,
    });

    const health = await checkDeckHealth(client);

    if (health.status === "failed") {
      healthStatus.set("fail", `Не вышло: ${health.reason}`);
      return;
    }

    const broken = health.issues.reduce(
      (sum, issue) => sum + issue.noteIds.length,
      0,
    );
    healthStatus.set(
      broken ? "warn" : "ok",
      broken
        ? `Проверено ${health.total}, есть замечания к ${broken}`
        : `Проверено ${health.total}, всё на месте`,
    );

    // The panel has no portal of its own; the settings view is the only place
    // that knows the shadow one, and a dialog mounted anywhere else renders
    // without any of our styles.
    if (!globalPortal) return;

    openHealthDialog({
      health,
      portal: globalPortal,
      onBrowse: (issue) => {
        void browseNotes(client, issue.noteIds).catch((error: unknown) => {
          debug.warn("[lingua] failed to open the Anki browser", error);
        });
      },
    });
  });

  const leechRescue = new Checkbox({
    labelHtml: "Проблемные слова обратно во вход",
    checked: settings.linguaLeechRescue,
  });
  const problemsButton = createButton("Проблемные слова этого ролика");

  leechRescue.addEventListener("change", (checked) => {
    persist("linguaLeechRescue", checked);
    lingua.setLeechRescue(checked);
  });

  problemsButton.addEventListener("click", (event) => {
    event.preventDefault();
    lingua.openProblemWords();
  });

  // --- Local AI -----------------------------------------------------------

  const aiEnabled = new Checkbox({
    labelHtml: "Словарная карточка от локальной модели",
    checked: settings.linguaAiEnabled,
  });
  const aiUrl = new Textfield({
    labelHtml: "Адрес сервера (OpenAI-совместимый)",
    placeholder: LINGUA_DEFAULTS.linguaAiBaseUrl,
    value: settings.linguaAiBaseUrl,
  });
  const aiModel = new Textfield({
    labelHtml: "Модель (пусто — выбрать автоматически)",
    value: settings.linguaAiModel,
  });
  const aiKey = new Textfield({
    labelHtml: "API-ключ (если требуется)",
    value: settings.linguaAiApiKey,
  });
  aiKey.input.setAttribute("type", "password");
  aiKey.input.autocomplete = "off";
  const aiCheckButton = createButton("Проверить модель");
  const aiStatus = createStatusLine();

  aiEnabled.addEventListener("change", (checked) =>
    persist("linguaAiEnabled", checked),
  );
  aiUrl.addEventListener("change", (value) =>
    persist("linguaAiBaseUrl", value.trim() || LINGUA_DEFAULTS.linguaAiBaseUrl),
  );
  aiModel.addEventListener("change", (value) =>
    persist("linguaAiModel", value.trim()),
  );
  aiKey.addEventListener("change", (value) =>
    persist("linguaAiApiKey", value.trim()),
  );

  // A probe that finishes after the user edits the endpoint or starts
  // another check must never turn the replacement configuration green.
  let checking: AbortController | undefined;
  const invalidateCheck = () => {
    checking?.abort();
    aiStatus.set("idle", "");
  };
  for (const field of [aiUrl, aiModel, aiKey]) {
    field.addEventListener("input", invalidateCheck);
    field.addEventListener("change", invalidateCheck);
  }
  aiCheckButton.addEventListener("click", async (event) => {
    event.preventDefault();
    invalidateCheck();
    checking = new AbortController();
    const { signal } = checking;
    aiStatus.set("busy", "Проверяю…");
    const client = new LocalAiClient({
      baseUrl: aiUrl.value.trim() || LINGUA_DEFAULTS.linguaAiBaseUrl,
      apiKey: aiKey.value,
      model: aiModel.value,
    });
    try {
      const selected = await client.verifyChat((id) => {
        aiStatus.set("busy", "Проверяю ответ модели " + id + "…");
      }, signal);
      if (!signal.aborted) aiStatus.set("ok", "Готово: " + selected + " отвечает");
    } catch (error) {
      if (signal.aborted) return;
      const message = error instanceof Error ? error.message : String(error);
      aiStatus.set("fail", "Проверка не пройдена: " + message);
    }
  });

  // --- Study --------------------------------------------------------------

  const nativeLanguage = new Textfield({
    labelHtml: "Язык объяснений (пусто — язык перевода VOT)",
    placeholder: "ru",
    value: settings.linguaNativeLanguage,
  });
  const contextLimit = new Textfield({
    labelHtml: "Сколько контекстов показывать",
    placeholder: String(LINGUA_DEFAULTS.linguaContextLimit),
    value: String(settings.linguaContextLimit),
  });
  const dualSubtitles = new Checkbox({
    labelHtml: "Двойные субтитры (оригинал и перевод)",
    checked: settings.linguaDualSubtitles,
  });
  const listenFirst = new Checkbox({
    labelHtml:
      "Сначала слушай: показывать строку только после того, как она прозвучала",
    checked: settings.linguaListenFirst,
  });
  const highlightKnown = new Checkbox({
    labelHtml: "Приглушать слова, которые уже в колоде",
    checked: settings.linguaHighlightKnown,
  });
  const autoPause = new Checkbox({
    labelHtml: "Пауза в конце каждой реплики",
    checked: settings.linguaAutoPause,
  });
  const searchButton = createButton("Поиск по субтитрам");
  searchButton.addEventListener("click", (event) => {
    event.preventDefault();
    lingua.openSearch();
  });
  const vocabButton = createButton("Словарь этого видео");
  vocabButton.addEventListener("click", (event) => {
    event.preventDefault();
    lingua.openVocabulary();
  });
  const drillButton = createButton("Реконструкция реплики");
  drillButton.addEventListener("click", (event) => {
    event.preventDefault();
    lingua.openReconstruction();
  });
  const mineHotkey = new Textfield({
    labelHtml: "Хоткей «реплика в Anki»",
    placeholder: LINGUA_DEFAULTS.linguaMineHotkey ?? "",
    value: settings.linguaMineHotkey ?? "",
  });
  const recordingStatus = createStatusLine();
  const recordingKeys = [
    ["start", "linguaRecordingStartHotkey", "Начать запись"],
    [
      "stop",
      "linguaRecordingStopHotkey",
      "Остановить запись и открыть предпросмотр",
    ],
    ["cancel", "linguaRecordingCancelHotkey", "Отменить запись"],
  ] as const;
  const currentRecordingBindings = () => ({
    start: settings.linguaRecordingStartHotkey,
    stop: settings.linguaRecordingStopHotkey,
    cancel: settings.linguaRecordingCancelHotkey,
  });
  const recordingFields = recordingKeys.map(([action, key, labelHtml]) => {
    const field = new Textfield({
      labelHtml,
      value: formatRecordingBinding(settings[key]),
    });
    field.input.readOnly = true;
    field.input.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.code === "Tab") return;
      event.preventDefault();
      event.stopPropagation();
      const binding = bindingFromEvent(event);
      if (!binding || event.repeat || event.isComposing) return;
      const error = validateRecordingBinding(
        action,
        binding,
        currentRecordingBindings(),
        settings.linguaMineHotkey ?? "",
      );
      if (error) {
        recordingStatus.set("warn", error);
        return;
      }
      void votStorage
        .set(key, binding)
        .then(() => {
          settings[key] = binding;
          field.value = formatRecordingBinding(binding);
          lingua.setRecordingSettings({ [key]: binding });
          recordingStatus.set("ok", "Сочетание сохранено");
        })
        .catch(() =>
          recordingStatus.set("fail", "Не удалось сохранить сочетание"),
        );
    });
    return field;
  });
  const fromCueStart = new Checkbox({
    labelHtml: "Записывать с начала текущей реплики",
    checked: settings.linguaRecordingFromCueStart,
  });
  fromCueStart.addEventListener("change", (checked) => {
    void votStorage
      .set("linguaRecordingFromCueStart", checked)
      .then(() => {
        settings.linguaRecordingFromCueStart = checked;
        lingua.setRecordingSettings({ linguaRecordingFromCueStart: checked });
      })
      .catch(() =>
        recordingStatus.set("fail", "Не удалось сохранить настройку"),
      );
  });
  const resetRecordingKeys = createButton("Вернуть Ctrl+S / Пробел / Esc");
  resetRecordingKeys.addEventListener("click", () => {
    if (
      recordingKeys.some(([, key]) =>
        sameRecordingBinding(
          LINGUA_DEFAULTS[key],
          settings.linguaMineHotkey ?? "",
        ),
      )
    ) {
      recordingStatus.set(
        "warn",
        "Сначала измените хоткей «реплика в Anki»: он совпадает с одной из клавиш записи",
      );
      return;
    }
    void Promise.all(
      recordingKeys.map(async ([, key], index) => {
        const binding = LINGUA_DEFAULTS[key];
        await votStorage.set(key, binding);
        settings[key] = binding;
        recordingFields[index].value = formatRecordingBinding(binding);
        lingua.setRecordingSettings({ [key]: binding });
      }),
    )
      .then(() =>
        recordingStatus.set("ok", "Горячие клавиши записи восстановлены"),
      )
      .catch(() =>
        recordingStatus.set("fail", "Не удалось восстановить все сочетания"),
      );
  });
  const draftsButton = createButton("Открыть черновики записей");
  draftsButton.addEventListener("click", () => lingua.openRecordingDrafts());

  nativeLanguage.addEventListener("change", (value) =>
    persist("linguaNativeLanguage", value.trim().toLowerCase()),
  );
  dualSubtitles.addEventListener("change", (checked) =>
    persist("linguaDualSubtitles", checked),
  );
  listenFirst.addEventListener("change", (checked) => {
    persist("linguaListenFirst", checked);
    // Applied live: the point is to toggle it mid-video when a scene gets hard.
    lingua.setListenFirst(checked);
  });
  highlightKnown.addEventListener("change", (checked) =>
    persist("linguaHighlightKnown", checked),
  );
  autoPause.addEventListener("change", (checked) => {
    persist("linguaAutoPause", checked);
    // Applied live so the user can toggle it while the video is playing.
    lingua.setAutoPause(checked);
  });
  mineHotkey.addEventListener("change", (value) => {
    const trimmed = value.trim();
    persist("linguaMineHotkey", trimmed || null);
  });

  /**
   * The field records the combination you press instead of asking you to type
   * its name. Requiring `KeyboardEvent.code` spellings was a mistake: typing
   * "alt+`" instead of "alt+Backquote" produced a binding that matched nothing
   * and failed in complete silence.
   */
  mineHotkey.input.addEventListener("keydown", (event: KeyboardEvent) => {
    // Let the field still be cleared by hand.
    if (event.key === "Backspace" || event.key === "Delete") return;

    event.preventDefault();
    event.stopPropagation();

    // A modifier on its own is not a binding yet.
    if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return;

    const parts: string[] = [];
    if (event.ctrlKey) parts.push("ctrl");
    if (event.shiftKey) parts.push("shift");
    if (event.altKey) parts.push("alt");

    if (!parts.length) {
      // A bare key would fire while typing anywhere on the page.
      mineHotkey.value = "";
      persist("linguaMineHotkey", null);
      return;
    }

    parts.push(event.code);
    const binding = parts.join("+");

    if (
      Object.values(currentRecordingBindings()).some((value) =>
        sameRecordingBinding(value, binding),
      )
    ) {
      recordingStatus.set("warn", "Это сочетание занято управлением записью");
      return;
    }

    mineHotkey.value = binding;
    persist("linguaMineHotkey", binding);
  });
  contextLimit.addEventListener("change", (value) => {
    const parsed = Number.parseInt(value, 10);
    const clamped = Number.isFinite(parsed)
      ? Math.min(20, Math.max(1, parsed))
      : LINGUA_DEFAULTS.linguaContextLimit;

    contextLimit.value = String(clamped);
    persist("linguaContextLimit", clamped);
  });

  container.append(
    createSubheader("Anki"),
    ankiEnabled.container,
    ankiUrl.container,
    ankiDeck.container,
    ankiKey.container,
    ankiMerge.container,
    createHint(
      "Повторная встреча слова дописывает новую ситуацию в существующую заметку, а не создаёт вторую карточку.",
    ),
    ankiCheckButton,
    ankiStatus.el,
    healthButton,
    createHint(
      "Смотрит, что уже накопилось: заметки без звука, без перевода, с одним переводом под разными фразами и повторы одной фразы. Клик по строке открывает эти заметки в браузере Anki. Ошибку в моменте расширение назвать умеет — это то же самое, но для того, что уже лежит в колоде.",
    ),
    healthStatus.el,
    ladder.container,
    createHint(
      "Слово поднимается на ступень, когда предыдущая карточка продержала интервал в три недели: сначала пропуск в предложении (фраза дана, набрать нужно одно слово), потом фраза целиком по переводу. Момент выбирают ваши интервалы, а не календарь: повторений становится больше постепенно, по мере того как слова отлёживаются. Переключатель меняет тип заметки в вашей колоде.",
    ),
    ladderStatus.el,
    leechRescue.container,
    createHint(
      "Anki помечает как leech то, что вы забываете раз за разом, и больше ничего с этим сделать не может. Такие слова подчёркиваются волной в субтитрах, а Alt+J показывает места, где они звучат в этом ролике: слово, которое не лезет с карточки, обычно цепляется с третьей живой встречи.",
    ),
    problemsButton,

    createSubheader("Локальная модель"),
    aiEnabled.container,
    aiUrl.container,
    aiModel.container,
    aiKey.container,
    createHint(
      "Карточка со словом работает и без модели: перевод и контексты из субтитров берутся без неё.",
    ),
    aiCheckButton,
    aiStatus.el,

    createSubheader("Разбор"),
    nativeLanguage.container,
    contextLimit.container,

    dualSubtitles.container,
    createHint(
      "Перевод строк подгружается пачками вокруг текущей позиции, а не всей дорожкой сразу — первая строка появляется сразу, а на непросмотренные куски запросы не тратятся.",
    ),
    listenFirst.container,
    createHint(
      "Строка размывается, пока не прозвучит до конца, — глаз быстрее уха, и без этого вы читаете субтитры, а не слушаете речь. Alt+V показывает строку сразу, если не разобрали.",
    ),
    highlightKnown.container,
    createHint(
      "Известные слова приглушаются, а не раскрашиваются незнакомые: подсвечивать полстроки — это шум. Работает от вашей колоды, поэтому требует включённого Anki.",
    ),

    searchButton,
    createHint(
      "Поиск по всему, что сказано в ролике: вводите слово или часть фразы, клик по строке перематывает к ней. Открывается и по Alt+K.",
    ),
    vocabButton,
    createHint(
      "Незнакомые слова ролика по частоте именно в нём: верхние окупаются быстрее всего. Клик по слову перематывает к первому его появлению. Открывается и по Alt+L.",
    ),
    drillButton,
    createHint(
      "Реплика разбирается на знаменательные слова, служебные — артикли, предлоги, вспомогательные глаголы — прячутся. Послушайте и соберите фразу целиком: проверка идёт по оригиналу, посимвольно, и называет, что именно потеряно. Это то, на чём валится письмо: слово depend вы знаете, а depend on — рука. Открывается и по Alt+N, пока только для английского.",
    ),

    createSubheader("Воспроизведение"),
    autoPause.container,
    mineHotkey.container,
    createSubheader("Запись и черновики"),
    fromCueStart.container,
    ...recordingFields.map((field) => field.container),
    resetRecordingKeys,
    recordingStatus.el,
    draftsButton,
    createHint(
      "Запись сначала сохраняется в локальный черновик. В предпросмотре можно прослушать звук, подрезать границы с шагом 0,2 с, поправить текст и перевод, затем отправить в Anki. Закрытие окна оставляет черновик. Anki может быть выключен или недоступен — отправку можно повторить позже. Рядом с видео есть кнопки управления и состояние подключения. Лимит записи — 60 секунд; перемотка отменяет захват. Нажмите поле сочетания и нужные клавиши; при вводе текста хоткеи не срабатывают.",
    ),
    createHint(
      "Хоткей забирает реплику целиком: предложение, перевод, вырезанный из видео звук и кадр. Щёлкните поле и нажмите нужное сочетание — оно запишется само. Хранится как код клавиши, поэтому работает и на кириллической раскладке. Обязателен модификатор, иначе хоткей срабатывал бы при обычном наборе текста.",
    ),
    createHint(
      "Управление репликами: Alt+, и Alt+. — шаг назад и вперёд по субтитрам, Alt+C — переслушать текущую, Alt+G — переслушать медленно, Alt+H — шэдоуинг, Alt+R — зациклить, Alt+P — автопауза. Стрелки с Alt забирает браузер под навигацию по истории, а Alt+Z — оверлей NVIDIA, поэтому они не используются.",
    ),
  );

  return {
    container,

    async refresh() {
      const stored = (await votStorage.getValues({
        ...LINGUA_DEFAULTS,
      })) as unknown as LinguaSettings;
      settings = stored;

      ankiEnabled.checked = stored.linguaAnkiEnabled;
      ankiUrl.value = stored.linguaAnkiUrl;
      ankiDeck.value = stored.linguaAnkiDeck;
      ankiKey.value = stored.linguaAnkiApiKey;
      ankiMerge.checked = stored.linguaAnkiMergeContexts;
      ladder.checked = stored.linguaAnkiLadder;
      leechRescue.checked = stored.linguaLeechRescue;

      aiEnabled.checked = stored.linguaAiEnabled;
      aiUrl.value = stored.linguaAiBaseUrl;
      aiModel.value = stored.linguaAiModel;
      aiKey.value = stored.linguaAiApiKey;

      nativeLanguage.value = stored.linguaNativeLanguage;
      contextLimit.value = String(stored.linguaContextLimit);
      dualSubtitles.checked = stored.linguaDualSubtitles;
      listenFirst.checked = stored.linguaListenFirst;
      highlightKnown.checked = stored.linguaHighlightKnown;
      autoPause.checked = stored.linguaAutoPause;
      mineHotkey.value = stored.linguaMineHotkey ?? "";
      recordingKeys.forEach(([, key], index) => {
        recordingFields[index].value = formatRecordingBinding(stored[key]);
      });
      fromCueStart.checked = stored.linguaRecordingFromCueStart;
    },
  };
}
