import { createEdgePreview } from "../capture/edgePreview";
import { deliveryNotice, type RecordingDraft, type RecordingDraftStore } from "../capture/drafts";
import type { LinguaAddOutcome, LinguaMediaBlob } from "../types";
import { action, element, studyDialog } from "./studyDialog";
import { selectedSpan } from "../text/selection";
import { trimDraftCapture, validateTrim } from "../capture/trim";

export function openCapturePreview(options: {
  draft: RecordingDraft;
  store: RecordingDraftStore;
  send: (draft: RecordingDraft) => Promise<LinguaAddOutcome>;
  editAudio: (draft: RecordingDraft) => void;
  setupAnki: () => void;
  onClose: () => void;
  extend?: (
    draft: RecordingDraft,
    direction: -1 | 1,
  ) => Promise<RecordingDraft>;
  openSource?: (draft: RecordingDraft) => void;
  ask?: (sentence: string, word: string, start?: number) => void;
  translateExpression?: (word: string) => Promise<string>;
}) {
  let draft = structuredClone(options.draft);
  const urls: string[] = [];
  let audioUrl = "";
  let busy = false;
  const audio = element("audio");
  const edgePreview = createEdgePreview(audio, (error) => {
    status.textContent = String(error);
  });
  const dialog = studyDialog("Карточка — быстрая проверка", () => {
    edgePreview.dispose();
    for (const url of urls) URL.revokeObjectURL(url);
    options.onClose();
  });
  const close = dialog.close.bind(dialog);
  dialog.close = () => (busy ? dialog : close());
  const body = dialog.bodyContainer;
  const url = (media: LinguaMediaBlob) => {
    const bytes = Uint8Array.from(atob(media.data), (c) => c.charCodeAt(0));
    const result = URL.createObjectURL(new Blob([bytes], { type: media.mime }));
    urls.push(result);
    return result;
  };
  const sentence = element("textarea");
  sentence.value = draft.capture.sentence;
  sentence.setAttribute("aria-label", "Предложение");
  const translation = element("textarea");
  translation.value = draft.capture.sentenceTranslation;
  translation.placeholder = "Перевод предложения";
  translation.setAttribute("aria-label", "Перевод");
  const word = element("input");
  word.value = draft.capture.word;
  word.setAttribute("aria-label", "Выбранное слово или выражение");
  word.placeholder = "Выбранное слово (необязательно)";
  const wordTranslation = element("input");
  wordTranslation.value = draft.capture.wordTranslation;
  wordTranslation.setAttribute("aria-label", "Перевод выражения");
  wordTranslation.placeholder = "Перевод выражения";
  sentence.readOnly = translation.readOnly = word.readOnly = true;
  const field = (title: string, input: HTMLElement) => {
    const label = element("label", title);
    label.append(input);
    return label;
  };
  const sourceTitle = element("p", draft.capture.source.title);
  sourceTitle.className = "vot-lingua-source-title";
  const expression = element("div");
  expression.className = "vot-lingua-expression-fields";
  expression.append(
    field("Выражение", word),
    field("Значение", wordTranslation),
  );
  body.append(
    sourceTitle,
    field("Фраза из видео", sentence),
    field("Перевод фразы", translation),
    expression,
  );
  const audioStatus = element("p");
  const refreshAudio = () => {
    edgePreview.cancel();
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      const index = urls.indexOf(audioUrl);
      if (index >= 0) urls.splice(index, 1);
      audioUrl = "";
    }
    audio.hidden = !draft.capture.audio;
    audioStatus.textContent = draft.capture.audio
      ? ""
      : "Звук отсутствует. Карточка сохранится с текстом и доступным кадром.";
    if (!draft.capture.audio) {
      audio.removeAttribute("src");
      return;
    }
    audio.controls = true;
    try {
      audioUrl = url(trimDraftCapture(draft).audio);
      audio.src = audioUrl;
    } catch (error) {
      audioStatus.textContent =
        "Нельзя подрезать этот звук: " +
        String(error) +
        ". Добавьте соседнюю реплику или откройте полный редактор.";
      try {
        audioUrl = url(draft.capture.audio);
        audio.src = audioUrl;
      } catch {
        audio.hidden = true;
      }
    }
  };
  refreshAudio();
  body.append(audio, audioStatus);
  if (draft.capture.picture) {
    const image = element("img");
    image.alt = "Кадр карточки";
    image.src = url(draft.capture.picture);
    body.append(image);
  }
  const status = element(
    "p",
    deliveryNotice(draft) || "Карточка сохранена в очереди на этом устройстве.",
  );
  status.setAttribute("role", "status");
  const controls = element("div");
  const acknowledge = action("Проверил Anki: разрешить новую отправку", () => {
    if (busy || !draft.delivery) return;
    if (!window.confirm("Проверили колоду? Подтвердите, что повторная отправка нужна. Сейчас ничего не отправится.")) return;
    setBusy(true);
    void persist().then(() => options.store.acknowledge(draft)).then(() => {
      status.textContent = "Повтор разрешён. Для отправки нажмите «Отправить в Anki».";
    }).catch(error => { status.textContent = String(error); }).finally(() => setBusy(false));
  });
  const discard = action("Удалить локальный черновик", () => {
    if (busy || !window.confirm("Удалить этот черновик вместе со звуком и кадром? Карточки Anki не изменятся.")) return;
    setBusy(true);
    void options.store.remove(draft).then(() => {
      setBusy(false);
      dialog.close();
    }).catch(error => {
      status.textContent = String(error);
      setBusy(false);
    });
  });
  const updateReceiptActions = () => {
    const receipt = draft.delivery;
    discard.hidden = !receipt;
    acknowledge.hidden = !receipt || Boolean(receipt.result &&
      receipt.result.status !== "uncertain" && receipt.revision === draft.revision);
  };
  updateReceiptActions();
  const setBusy = (value: boolean) => {
    updateReceiptActions();
    busy = value;
    for (const button of body.querySelectorAll<HTMLButtonElement>("button")) {
      const direction = button.dataset.cueDirection;
      button.disabled =
        value ||
        (button.dataset.needsAudio === "1" && !draft.capture.audio) ||
        (direction === "previous" && (!draft.cues || draft.cues.first === 0)) ||
        (direction === "next" &&
          (!draft.cues || draft.cues.last >= draft.cues.lines.length - 1));
    }
    for (const input of body.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement
    >("input,textarea"))
      input.disabled = value;
  };
  async function persist() {
    if (!sentence.value.trim()) throw new Error("Введите предложение");
    const selected = word.value.trim();
    const { start, end } = selectedSpan(
      sentence.value,
      selected,
      draft.capture.wordStart,
    );
    if (draft.capture.sentence !== sentence.value)
      draft.capture.cloze = undefined;
    Object.assign(draft.capture, {
      sentence: sentence.value,
      sentenceTranslation: translation.value,
      word: selected,
      wordTranslation: wordTranslation.value,
      kind: selected ? "word" : "sentence",
      wordStart: start,
      wordEnd: end,
      wordKey:
        selected === draft.capture.word && selected
          ? draft.capture.wordKey
          : selected.toLowerCase() || sentence.value.trim(),
    });
    await options.store.save(draft);
  }
  async function run(send: boolean) {
    if (busy) return;
    setBusy(true);
    sentence.readOnly = translation.readOnly = word.readOnly = true;
    try {
      await persist();
      if (!send) {
        setBusy(false);
        dialog.close();
        return;
      }
      const result = await options.store.send(draft, options.send);
      status.textContent =
        result.status === "added" || result.status === "merged"
          ? "Сохранено в Anki"
          : `${result.reason}. Карточка остаётся в очереди.`;
      if (result.status === "added" || result.status === "merged") {
        setBusy(false);
        dialog.close();
      }
    } catch (error) {
      status.textContent =
        error instanceof Error ? error.message : String(error);
    } finally {
      setBusy(false);
    }
  }
  controls.append(
    action("Отправить в Anki", () => void run(true)),
    action("Исправить", () => {
      sentence.readOnly = translation.readOnly = word.readOnly = false;
      sentence.focus();
    }),
    action("Сохранить в очереди", () => void run(false)),
    action("Выбрать выражение", () => {
      if (busy) return;
      const from = sentence.selectionStart,
        to = sentence.selectionEnd;
      const text = sentence.value.slice(from, to);
      if (!text.trim()) {
        status.textContent =
          "Выделите слово или несколько слов в поле предложения.";
        return;
      }
      const start = from + text.length - text.trimStart().length;
      word.value = text.trim();
      draft.capture.wordStart = start;
      draft.capture.wordEnd = start + word.value.length;
      const selected = word.value;
      wordTranslation.value = "";
      status.textContent = "Выбрано: " + selected;
      setBusy(true);
      void persist()
        .then(async () => {
          if (options.translateExpression) {
            const translated = await options.translateExpression(selected);
            if (word.value === selected) {
              wordTranslation.value = translated;
              await persist();
            }
          }
        })
        .catch((error) => {
          status.textContent =
            "Выражение выбрано; перевод можно вписать вручную. " +
            String(error);
        })
        .finally(() => {
          setBusy(false);
        });
    }),
  );
  const editAudio = action("Обрезать звук и кадр", () => {
    if (busy) return;
    setBusy(true);
    void persist()
      .then(() => {
        setBusy(false);
        dialog.close();
        options.editAudio(draft);
      })
      .catch((error) => {
        setBusy(false);
        status.textContent = String(error);
      });
  });
  editAudio.dataset.needsAudio = "1";
  editAudio.disabled = !draft.capture.audio;
  controls.append(editAudio);
  const edgeControls = element("div");
  edgeControls.className = "vot-lingua-edge-controls";
  const nudge = async (edge: "start" | "end", delta: number) => {
    if (busy || !draft.capture.audio) return;
    setBusy(true);
    try {
      await persist();
      const next = structuredClone(draft);
      if (edge === "start")
        next.trimStartMs = Math.round(next.trimStartMs + delta);
      else next.trimEndMs = Math.round(next.trimEndMs + delta);
      validateTrim(next.trimStartMs, next.trimEndMs, next.durationMs);
      next.quietAudioAccepted = false;
      await options.store.save(next);
      draft = next;
      refreshAudio();
      edgePreview.play((draft.trimEndMs - draft.trimStartMs) / 1000, edge);
      status.textContent =
        "Граница сохранена. Прослушайте изменённый край фразы.";
    } catch (error) {
      status.textContent = String(error);
    } finally {
      setBusy(false);
    }
  };
  for (const [edge, label] of [
    ["start", "Начало"],
    ["end", "Конец"],
  ] as const) {
    edgeControls.append(
      action(label + " −0,2 с", () => void nudge(edge, -200)),
      action(label + " +0,2 с", () => void nudge(edge, 200)),
      action("Послушать " + label.toLowerCase(), () => {
        if (draft.capture.audio && !busy)
          edgePreview.play((draft.trimEndMs - draft.trimStartMs) / 1000, edge);
      }),
    );
  }
  edgeControls.hidden = !draft.capture.audio;
  const audioDetails = element("details");
  audioDetails.className = "vot-lingua-audio-details";
  audioDetails.append(
    element("summary", "Настроить границы звука"),
    edgeControls,
  );
  audioDetails.hidden = !draft.capture.audio;
  body.append(audioDetails);
  const expandDraft = options.extend;
  if (expandDraft && draft.cues) {
    const neighbors = element("div");
    const extend = async (direction: -1 | 1) => {
      if (busy) return;
      setBusy(true);
      audio.pause();
      status.textContent =
        "Добавляю реплику со звуком. При необходимости видео будет проиграно заново…";
      try {
        await persist();
        const next = await expandDraft(draft, direction);
        draft = next;
        sentence.value = draft.capture.sentence;
        translation.value = draft.capture.sentenceTranslation;
        word.value = draft.capture.word;
        wordTranslation.value = draft.capture.wordTranslation;
        refreshAudio();
        edgeControls.hidden = audioDetails.hidden = !draft.capture.audio;
        status.textContent = draft.capture.sentenceTranslation
          ? "Реплики объединены, звук и перевод обновлены."
          : "Реплики и звук объединены. Перевод недоступен — его можно вписать вручную.";
      } catch (error) {
        status.textContent = `Не удалось добавить реплику: ${error instanceof Error ? error.message : String(error)}. Прежняя карточка сохранена.`;
      } finally {
        setBusy(false);
      }
    };
    const previous = action("Добавить предыдущую", () => void extend(-1));
    const next = action("Добавить следующую", () => void extend(1));
    previous.dataset.cueDirection = "previous";
    next.dataset.cueDirection = "next";
    previous.disabled = draft.cues.first === 0;
    next.disabled = draft.cues.last >= draft.cues.lines.length - 1;
    neighbors.append(previous, next);
    body.append(neighbors);
  }
  if (options.ask)
    controls.append(
      action("Спросить AI о выражении", () => {
        if (busy) return;
        const text = sentence.value,
          selected = word.value.trim();
        setBusy(true);
        void persist()
          .then(() => {
            setBusy(false);
            dialog.close();
            options.ask?.(text, selected, draft.capture.wordStart);
          })
          .catch((error) => {
            setBusy(false);
            status.textContent = String(error);
          });
      }),
    );
  if (options.openSource)
    controls.append(
      action("К сцене", () => {
        if (busy) return;
        try {
          options.openSource?.(draft);
          dialog.close();
        } catch (error) {
          status.textContent = String(error);
        }
      }),
    );
  controls.append(
    action("Подключить Anki", () => {
      dialog.close();
      options.setupAnki();
    }),
  );
  controls.className = "vot-lingua-preview-actions";
  controls.firstElementChild?.classList.add("vot-lingua-action-primary");
  controls.append(acknowledge, discard);
  body.append(controls, status);
  dialog.open();
}
