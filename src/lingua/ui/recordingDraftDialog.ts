import { selectedSpan } from "../text/selection";
import { createEdgePreview } from "../capture/edgePreview";
import Dialog from "../../ui/components/dialog";
import { createShadowMount } from "../../ui/shadowMount";
import { assessAudio } from "../capture/audioQuality";
import { selectedGap } from "../capture/cloze";
import { deliveryNotice, type RecordingDraft, type RecordingDraftStore } from "../capture/drafts";
import { readClipWav, trimDraftCapture, validateTrim } from "../capture/trim";
import type { LinguaAddOutcome, LinguaMediaBlob } from "../types";
import { createCropEditor } from "./cropEditor";
import { createWaveformEditor } from "./waveformEditor";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function button(text: string, action: () => void): HTMLButtonElement {
  const result = el("button", text);
  result.type = "button";
  result.className = "vot-lingua-check-button";
  result.addEventListener("click", action);
  return result;
}

function mountedDialog(title: string, onClose: () => void): Dialog {
  const mount = createShadowMount({
    parent: (document.fullscreenElement ?? document.body) as HTMLElement,
    hostStyles: {
      position: "fixed",
      inset: "0",
      "z-index": "2147483647",
      "pointer-events": "none",
    },
  });
  const dialog = new Dialog({ titleHtml: title, isTemp: true });
  dialog.container.style.pointerEvents = "auto";
  dialog.box.style.setProperty("--vot-dialog-width", "700px");
  dialog.container.addEventListener("keydown", (event) =>
    event.stopPropagation(),
  );
  mount.root.append(dialog.container);
  const reparent = () =>
    (document.fullscreenElement ?? document.body).append(mount.host);
  document.addEventListener("fullscreenchange", reparent);
  dialog.addEventListener("close", () => {
    document.removeEventListener("fullscreenchange", reparent);
    mount.host.remove();
    onClose();
  });
  dialog.bodyContainer.classList.add("vot-lingua-draft-editor");
  return dialog;
}

export function openRecordingDraft(options: {
  draft: RecordingDraft;
  store: RecordingDraftStore;
  send: (draft: RecordingDraft) => Promise<LinguaAddOutcome>;
  translate: (text: string) => Promise<string>;
  checkDuplicate: (draft: RecordingDraft) => Promise<string | null>;
  rerecord?: (draft: RecordingDraft) => Promise<RecordingDraft>;
  framePicker?: {
    endMs: number;
    capture: (timeMs: number) => Promise<LinguaMediaBlob>;
  };
  onClose: () => void;
  onChanged: () => void;
}): void {
  let draft = structuredClone(options.draft);
  let closed = false;
  let busy = false;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let audioUrl = "";
  let pictureUrl = "";
  let duplicateTimer: ReturnType<typeof setTimeout> | undefined;
  let duplicateVersion = 0;
  let revision = 0;
  let selectedQuality: "silent" | "quiet" | "ok" = "silent";
  const dialog = mountedDialog("Запись — предпросмотр", () => {
    closed = true;
    clearTimeout(timer);
    clearTimeout(duplicateTimer);
    duplicateVersion++;
    cropEditor.dispose();
    edgePreview.dispose();
    URL.revokeObjectURL(audioUrl);
    URL.revokeObjectURL(pictureUrl);
    options.onChanged();
    options.onClose();
  });
  const body = dialog.bodyContainer;
  const source = el(
    "p",
    `${draft.capture.source.title} · ${(draft.durationMs / 1000).toFixed(1)} с`,
  );
  const audio = el("audio");
  audio.controls = true;
  audio.preload = "metadata";
  audio.setAttribute("aria-label", "Прослушать выбранный фрагмент");
  const frame = el("section");
  frame.className = "vot-lingua-draft-frame";
  frame.setAttribute("aria-label", "Скрин для карточки");
  const frameImage = el("img");
  frameImage.alt = "Кадр из видео для карточки Anki";
  const frameCaption = el("p");
  const renderFrame = () => {
    URL.revokeObjectURL(pictureUrl);
    pictureUrl = "";
    frameImage.removeAttribute("src");
    frameImage.hidden = true;
    const picture = draft.capture.picture;
    if (!picture) {
      frameCaption.textContent =
        "Скрин не сохранён. Можно выбрать кадр из видео.";
      return;
    }
    try {
      const bytes = Uint8Array.from(atob(picture.data), (char) =>
        char.charCodeAt(0),
      );
      pictureUrl = URL.createObjectURL(
        new Blob([bytes], { type: picture.mime }),
      );
      frameImage.src = pictureUrl;
      frameImage.hidden = false;
      const timeMs = draft.capture.pictureTimeMs;
      frameCaption.textContent =
        timeMs === undefined
          ? "Скрин для карточки"
          : `Скрин · ${Math.floor(timeMs / 60000)}:${((timeMs / 1000) % 60).toFixed(1).padStart(4, "0")}`;
    } catch {
      frameCaption.textContent =
        "Не удалось показать сохранённый скрин. Попробуйте заменить кадр.";
    }
  };
  frameImage.addEventListener("error", () => {
    frameImage.hidden = true;
    frameCaption.textContent =
      "Браузер не смог показать скрин на этой странице. Картинка остаётся в черновике.";
  });
  const frameSelection = el("div");
  frameSelection.className = "vot-lingua-draft-frame-picker";
  frameSelection.hidden = true;
  const replaceFrameButton = button("Заменить кадр", () => {
    frameSelection.hidden = !frameSelection.hidden;
    if (!frameSelection.hidden) frameTime.focus();
  });
  replaceFrameButton.disabled = !options.framePicker;
  const frameTime = el("input");
  frameTime.type = "number";
  frameTime.step = "0.2";
  frameTime.min = "0";
  frameTime.max = String(
    (options.framePicker?.endMs ?? draft.capture.source.endMs) / 1000,
  );
  frameTime.value = String(
    Math.min(
      Number(frameTime.max),
      (draft.capture.pictureTimeMs ?? draft.capture.source.startMs) / 1000,
    ),
  );
  const frameSlider = el("input");
  frameSlider.type = "range";
  frameSlider.min = "0";
  frameSlider.max = frameTime.max;
  frameSlider.step = "0.1";
  frameSlider.value = frameTime.value;
  frameSlider.setAttribute("aria-label", "Выбрать момент видео для скрина");
  frameSlider.addEventListener("input", () => {
    frameTime.value = frameSlider.value;
  });
  frameTime.addEventListener("input", () => {
    frameSlider.value = frameTime.value;
  });
  const frameControls = el("div");
  frameControls.className = "vot-lingua-draft-actions";
  const moveFrame = (delta: number) => {
    frameTime.value = String(
      Math.max(
        0,
        Math.min(
          Number(frameTime.max),
          Math.round((frameTime.valueAsNumber + delta) * 1000) / 1000,
        ),
      ),
    );
    frameSlider.value = frameTime.value;
  };
  frameControls.append(
    button("−0,2 с", () => moveFrame(-0.2)),
    button("+0,2 с", () => moveFrame(0.2)),
    button("Снять кадр", () => {
      if (busy || !options.framePicker) return;
      const timeMs = frameTime.valueAsNumber * 1000;
      if (
        !Number.isFinite(timeMs) ||
        timeMs < 0 ||
        timeMs > options.framePicker.endMs
      ) {
        report(new Error("Выберите момент внутри видео"));
        return;
      }
      setBusy(true);
      clearTimeout(timer);
      audio.pause();
      status.textContent = "Снимаю выбранный кадр…";
      void options.framePicker
        .capture(timeMs)
        .then(async (picture) => {
          if (closed) return;
          draft = {
            ...draft,
            capture: { ...draft.capture, picture, pictureTimeMs: timeMs },
          };
          draft.originalPicture = undefined;
          cropEditor.reset();
          dirty = true;
          renderFrame();
          await persist();
          frameSelection.hidden = true;
          status.textContent = "Скрин обновлён и сохранён в черновике";
        })
        .catch((error) => {
          if (!closed) report(error);
        })
        .finally(() => {
          if (!closed) setBusy(false);
        });
    }),
    button("Отмена", () => {
      frameSelection.hidden = true;
    }),
  );
  const status = el("p", deliveryNotice(draft));
  status.setAttribute("role", "status");
  const persistence = el(
    "p",
    "Черновик сохраняется локально. Закрытие окна не отправляет его в Anki.",
  );
  const sentence = el("textarea");
  sentence.value = draft.capture.sentence;
  sentence.rows = 3;
  const translation = el("textarea");
  translation.value = draft.capture.sentenceTranslation;
  translation.rows = 3;
  const qualityStatus = el("p");
  qualityStatus.setAttribute("role", "status");
  const quietAccepted = el("input");
  quietAccepted.type = "checkbox";
  quietAccepted.checked = draft.quietAudioAccepted ?? false;
  const quietLabel = el("label", "Прослушал тихую запись — сохранить её");
  quietLabel.className = "vot-lingua-draft-check";
  quietLabel.prepend(quietAccepted);
  quietLabel.hidden = true;
  quietAccepted.addEventListener("change", () => {
    schedule();
    setBusy(busy);
  });
  const gapStatus = el("p");
  const renderGap = () => {
    const gap = draft.capture.cloze;
    gapStatus.textContent = gap
      ? `Пропуск: «${sentence.value.slice(gap.start, gap.end)}»`
      : "Обычная карточка с репликой";
  };
  const gapActions = el("div");
  gapActions.className = "vot-lingua-draft-actions";
  gapActions.append(
    button("Сделать пропуск из выделенного", () => {
      try {
        draft.capture.cloze = selectedGap(
          sentence.value,
          sentence.selectionStart,
          sentence.selectionEnd,
        );
        renderGap();
        schedule();
        scheduleDuplicate();
      } catch (error) {
        report(error);
      }
    }),
    button("Убрать пропуск", () => {
      draft.capture.cloze = undefined;
      renderGap();
      schedule();
      scheduleDuplicate();
    }),
  );
  const duplicateStatus = el("p");
  duplicateStatus.setAttribute("role", "status");
  const scheduleDuplicate = () => {
    const version = ++duplicateVersion;
    clearTimeout(duplicateTimer);
    duplicateStatus.textContent = "Проверяю, есть ли такая реплика в Anki…";
    duplicateTimer = setTimeout(() => {
      try {
        const selected = read();
        void options
          .checkDuplicate(selected)
          .then((reason) => {
            if (!closed && version === duplicateVersion)
              duplicateStatus.textContent =
                reason ?? "Такой карточки в Anki не найдено";
          })
          .catch(() => {
            if (!closed && version === duplicateVersion)
              duplicateStatus.textContent =
                "Дубли не проверены: Anki недоступен. Проверка повторится при отправке.";
          });
      } catch {
        duplicateStatus.textContent =
          "Проверка дублей доступна после выбора границ записи";
      }
    }, 500);
  };
  const label = (title: string, field: HTMLElement) => {
    const wrapper = el("label", title);
    wrapper.append(field);
    return wrapper;
  };
  frameSelection.append(
    el(
      "p",
      "Выберите момент и нажмите «Снять кадр». Звук записи сохранится, видео вернётся на прежнее место.",
    ),
    label("Момент видео, с", frameTime),
    frameSlider,
    frameControls,
  );
  frame.append(frameImage, frameCaption, replaceFrameButton, frameSelection);
  if (!options.framePicker)
    frame.append(
      el("p", "Для замены кадра откройте исходное видео этой записи."),
    );
  const start = el("input");
  const end = el("input");
  for (const input of [start, end]) {
    input.type = "number";
    input.min = "0";
    input.max = String(draft.durationMs / 1000);
    input.step = "0.2";
  }
  start.value = String(draft.trimStartMs / 1000);
  end.value = String(draft.trimEndMs / 1000);
  const read = (): RecordingDraft => {
    const startMs = start.valueAsNumber * 1000;
    const endMs = end.valueAsNumber * 1000;
    validateTrim(startMs, endMs, draft.durationMs);
    return {
      ...draft,
      trimStartMs: startMs,
      trimEndMs: endMs,
      quietAudioAccepted: quietAccepted.checked,
      capture: {
        ...draft.capture,
        sentence: sentence.value,
        wordKey:
          draft.capture.kind === "word"
            ? draft.capture.wordKey
            : sentence.value.trim(),
        ...(draft.capture.kind === "word"
          ? (() => {
              const span = selectedSpan(
                sentence.value,
                draft.capture.word,
                draft.capture.wordStart,
              );
              return { wordStart: span.start, wordEnd: span.end };
            })()
          : {}),
        sentenceTranslation: translation.value.trim(),
      },
    };
  };
  const cropEditor = createCropEditor({
    source: () => draft.originalPicture ?? draft.capture.picture,
    save: async (picture) => {
      draft.originalPicture ??= draft.capture.picture;
      draft.capture.picture = picture;
      dirty = true;
      renderFrame();
      await persist();
      status.textContent = "Область скрина сохранена";
    },
    restore: async () => {
      if (draft.originalPicture) {
        draft.capture.picture = draft.originalPicture;
        draft.originalPicture = undefined;
        dirty = true;
        renderFrame();
        await persist();
      }
    },
    isBusy: () => busy,
    setBusy: (value) => setBusy(value),
    report: (error) => report(error),
  });
  frame.append(cropEditor.root);
  const originalAudio = draft.capture.audio
    ? readClipWav(draft.capture.audio)
    : { samples: new Int16Array(), sampleRate: 24000 };
  let waveform = createWaveformEditor({
    samples: originalAudio.samples,
    durationMs: draft.durationMs,
    getRange: () => [start.valueAsNumber * 1000, end.valueAsNumber * 1000],
    change: (startMs, endMs) => {
      start.value = String(startMs / 1000);
      end.value = String(endMs / 1000);
      quietAccepted.checked = false;
      updateAudio();
      schedule();
    },
    isBusy: () => busy,
  });
  const report = (error: unknown) => {
    status.textContent = error instanceof Error ? error.message : String(error);
  };
  const edgePreview = createEdgePreview(audio, report);
  let lastSave: Promise<void> = Promise.resolve();
  const persist = () => {
    clearTimeout(timer);
    lastSave = lastSave.catch(() => {}).then(saveCurrent);
    return lastSave;
  };
  const saveCurrent = async () => {
    const snapshot = read();
    const snapshotRevision = revision;
    persistence.textContent = "Сохраняю черновик…";
    try {
      await options.store.save(snapshot);
      if (revision === snapshotRevision) draft = snapshot;
      else {
        draft.revision = snapshot.revision;
        draft.stamp = snapshot.stamp;
        draft.delivery = snapshot.delivery;
      }
      persistence.textContent = "Черновик сохранён локально";
      options.onChanged();
    } catch (error) {
      persistence.textContent =
        "Не удалось сохранить локально. Не закрывайте страницу; скачайте черновик или освободите место.";
      throw error;
    }
  };
  const updateAudio = () => {
    edgePreview.cancel();
    try {
      const capture = trimDraftCapture(read());
      const quality = assessAudio(readClipWav(capture.audio).samples, 32768);
      selectedQuality = quality.state;
      qualityStatus.textContent = quality.message;
      qualityStatus.dataset.state = quality.state;
      quietLabel.hidden = quality.state !== "quiet";
      saveButton.disabled =
        busy ||
        selectedQuality === "silent" ||
        (selectedQuality === "quiet" && !quietAccepted.checked);
      const bytes = Uint8Array.from(atob(capture.audio.data), (char) =>
        char.charCodeAt(0),
      );
      audio.pause();
      URL.revokeObjectURL(audioUrl);
      audioUrl = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
      audio.src = audioUrl;
      status.textContent = `Выбрано ${(Number(end.value) - Number(start.value)).toFixed(2)} с. Текст при подрезке проверьте вручную.`;
    } catch (error) {
      report(error);
    }
  };
  audio.addEventListener("timeupdate", () =>
    waveform.setCursor(start.valueAsNumber * 1000 + audio.currentTime * 1000),
  );
  audio.addEventListener("ended", () => waveform.setCursor(-1));
  audio.addEventListener("error", () => {
    status.textContent =
      "Браузер не смог воспроизвести звук на этой странице. Черновик сохранён; можно скачать WAV.";
  });
  const schedule = () => {
    revision++;
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => void persist().catch(report), 600);
  };
  sentence.addEventListener("input", () => {
    draft.capture.cloze = undefined;
    renderGap();
    schedule();
    scheduleDuplicate();
  });
  translation.addEventListener("input", schedule);
  for (const input of [start, end])
    input.addEventListener("change", () => {
      quietAccepted.checked = false;
      updateAudio();
      waveform.update();
      schedule();
    });
  const trimRow = (title: string, input: HTMLInputElement) => {
    const row = el("div");
    row.className = "vot-lingua-draft-trim";
    const move = (delta: number) => {
      const before = input.value;
      input.value = String(
        Math.max(
          0,
          Math.min(
            draft.durationMs / 1000,
            Math.round((Number(before) + delta) * 1000) / 1000,
          ),
        ),
      );
      try {
        read();
        quietAccepted.checked = false;
        updateAudio();
        waveform.update();
        schedule();
        edgePreview.play(
          Number(end.value) - Number(start.value),
          input === start ? "start" : "end",
        );
      } catch (error) {
        input.value = before;
        report(error);
      }
    };
    row.append(
      label(title, input),
      button(title + " −0,2 с", () => move(-0.2)),
      button(title + " +0,2 с", () => move(0.2)),
      button("Послушать " + title.toLowerCase(), () =>
        edgePreview.play(
          Number(end.value) - Number(start.value),
          input === start ? "start" : "end",
        ),
      ),
    );
    return row;
  };
  const setBusy = (value: boolean) => {
    busy = value;
    for (const control of body.querySelectorAll<
      HTMLInputElement | HTMLButtonElement | HTMLTextAreaElement
    >("button,input,textarea"))
      control.disabled = value;
    replaceFrameButton.disabled = value || !options.framePicker;
    rerecordButton.disabled = value || !options.rerecord;
    saveButton.disabled =
      value ||
      selectedQuality === "silent" ||
      (selectedQuality === "quiet" && !quietAccepted.checked);
  };
  const rerecordButton = button("Записать звук ещё раз", () => {
    if (busy || !options.rerecord) return;
    setBusy(true);
    clearTimeout(timer);
    audio.pause();
    status.textContent = "Повторяю выбранный фрагмент видео и записываю звук…";
    void Promise.resolve()
      .then(() => options.rerecord(read()))
      .then(async (updated) => {
        if (closed) return;
        draft = updated;
        start.value = "0";
        end.value = String(draft.durationMs / 1000);
        start.max = end.max = end.value;
        quietAccepted.checked = false;
        if (!draft.capture.audio) throw new Error("В новой записи нет звука");
        const decoded = readClipWav(draft.capture.audio);
        const next = createWaveformEditor({
          samples: decoded.samples,
          durationMs: draft.durationMs,
          getRange: () => [
            start.valueAsNumber * 1000,
            end.valueAsNumber * 1000,
          ],
          change: (a, b) => {
            start.value = String(a / 1000);
            end.value = String(b / 1000);
            quietAccepted.checked = false;
            updateAudio();
            schedule();
          },
          isBusy: () => busy,
        });
        waveform.root.replaceWith(next.root);
        waveform = next;
        dirty = true;
        updateAudio();
        await persist();
        status.textContent = "Звук записан заново. Прослушайте результат.";
      })
      .catch(report)
      .finally(() => {
        if (!closed) setBusy(false);
      });
  });
  rerecordButton.disabled = !options.rerecord;
  const translate = async () => {
    const original = sentence.value;
    const before = translation.value;
    const requestedRevision = revision;
    translateButton.disabled = true;
    status.textContent = "Получаю перевод…";
    try {
      const text = await options.translate(original);
      if (
        !closed &&
        !busy &&
        requestedRevision === revision &&
        original === sentence.value &&
        before === translation.value
      ) {
        translation.value = text;
        schedule();
        status.textContent = "Перевод готов — проверьте перед отправкой";
      }
    } catch (error) {
      if (!closed) report(error);
    } finally {
      if (!closed && !busy) translateButton.disabled = false;
    }
  };
  const translateButton = button("Получить перевод", () => void translate());
  const originalClose = dialog.close.bind(dialog);
  dialog.close = () => {
    if (busy) return dialog;
    setBusy(true);
    audio.pause();
    void persist()
      .then(originalClose)
      .catch((error) => {
        setBusy(false);
        report(error);
      });
    return dialog;
  };
  const download = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const link = el("a");
    link.href = url;
    link.download = name;
    body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const saveButton = button("Сохранить в Anki", () => {
    if (busy) return;
    try {
      const selected = read();
      if (!selected.capture.sentence) throw new Error("Введите текст реплики");
      setBusy(true);
      clearTimeout(timer);
      audio.pause();
      status.textContent = "Отправляю в Anki…";
      void persist()
        .then(() => options.send(draft))
        .then((outcome) => {
          if (outcome.status === "added" || outcome.status === "merged") {
            status.textContent = "Сохранено в Anki";
            originalClose();
          } else {
            status.textContent =
              outcome.status === "duplicate"
                ? `Уже в Anki: ${outcome.reason}. Черновик оставлен — его можно удалить.`
                : outcome.reason + (draft.delivery
                    ? " Откройте запись через очередь, чтобы сверить отправку."
                    : " Черновик остаётся в очереди.");
            saveButton.textContent = draft.delivery
              ? "Проверить состояние отправки"
              : "Отправить снова";
            setBusy(false);
          }
        })
        .catch((error) => {
          setBusy(false);
          report(error);
        });
    } catch (error) {
      report(error);
    }
  });
  let deleteArmed = false;
  const deleteButton = button("Удалить черновик", () => {
    if (!deleteArmed) {
      deleteArmed = true;
      deleteButton.textContent = "Подтвердить удаление";
      return;
    }
    setBusy(true);
    clearTimeout(timer);
    void lastSave.catch(() => {}).then(() => options.store.remove(draft))
      .then(originalClose)
      .catch((error) => {
        setBusy(false);
        report(error);
      });
  });
  const actions = el("div");
  actions.className = "vot-lingua-draft-actions";
  actions.append(
    saveButton,
    button("Оставить в черновиках", () => dialog.close()),
    deleteButton,
  );
  body.append(
    source,
    frame,
    audio,
    waveform.root,
    qualityStatus,
    quietLabel,
    rerecordButton,
    trimRow("Начало, с", start),
    trimRow("Конец, с", end),
    button("Вернуть весь звук", () => {
      start.value = "0";
      end.value = String(draft.durationMs / 1000);
      quietAccepted.checked = false;
      updateAudio();
      waveform.update();
      schedule();
    }),
    label("Реплика", sentence),
    el(
      "p",
      "Для карточки с пропуском выделите слово или фразу в реплике и нажмите кнопку ниже.",
    ),
    gapActions,
    gapStatus,
    label("Перевод", translation),
    translateButton,
    duplicateStatus,
    status,
    persistence,
    actions,
    button("Скачать WAV", () => {
      try {
        const media = trimDraftCapture(read()).audio;
        download(
          new Blob(
            [Uint8Array.from(atob(media.data), (char) => char.charCodeAt(0))],
            { type: "audio/wav" },
          ),
          media.filename,
        );
      } catch (error) {
        report(error);
      }
    }),
    button("Скачать черновик", () => {
      try {
        download(
          new Blob([JSON.stringify(read())], { type: "application/json" }),
          `lingua-${draft.id}.json`,
        );
      } catch (error) {
        report(error);
      }
    }),
  );
  updateAudio();
  renderFrame();
  renderGap();
  scheduleDuplicate();
  dialog.open();
  // Persist before any network work, including translation.
  void persist()
    .then(() => {
      if (!closed && !busy && !dirty && !draft.delivery && !translation.value) void translate();
    })
    .catch(report);
}

export function openRecordingDraftList(options: {
  openSource?: (draft: RecordingDraft) => void;
  store: RecordingDraftStore;
  onSelect: (draft: RecordingDraft) => void;
  onClose: () => void;
  send: (draft: RecordingDraft) => Promise<LinguaAddOutcome>;
}): void {
  let closed = false;
  let sending = false;
  const dialog = mountedDialog("Очередь карточек", () => {
    closed = true;
    options.onClose();
  });
  const status = el("p", "Загружаю черновики…");
  const selected = new Map<string, RecordingDraft>();
  const controls = el("div");
  controls.className = "vot-lingua-draft-actions";
  const rows = el("div");
  rows.className = "vot-lingua-draft-list";
  const send = button("Отправить выбранные", () => {
    if (sending || !selected.size) return;
    sending = true;
    for (const control of dialog.bodyContainer.querySelectorAll<
      HTMLInputElement | HTMLButtonElement
    >("button,input"))
      control.disabled = true;
    let done = 0,
      added = 0;
    const batch = [...selected.values()];
    void options.store
      .sendMany(batch, options.send, (draft, outcome) => {
        done++;
        const row = [...rows.children].find(
          (item) => (item as HTMLElement).dataset.draftId === draft.id,
        );
        if (outcome.status === "added" || outcome.status === "merged") {
          added++;
          selected.delete(draft.id);
          row?.remove();
        } else {
          const detail = row?.querySelector("p");
          if (detail) detail.textContent = outcome.reason;
        }
        status.textContent = `Обработано ${done}/${batch.length} · сохранено ${added}. Ошибки и дубли остаются в черновиках.`;
      })
      .finally(() => {
        sending = false;
        for (const control of dialog.bodyContainer.querySelectorAll<
          HTMLInputElement | HTMLButtonElement
        >("button,input"))
          control.disabled = false;
      });
  });
  controls.append(
    button("Выбрать все", () => {
      for (const check of rows.querySelectorAll<HTMLInputElement>("input")) {
        check.checked = true;
        check.dispatchEvent(new Event("change"));
      }
    }),
    send,
  );
  const close = dialog.close.bind(dialog);
  dialog.close = () => (sending ? dialog : close());
  dialog.bodyContainer.append(status, controls, rows);
  dialog.open();
  void options.store
    .list()
    .then((drafts) => {
      if (closed) return;
      status.textContent = drafts.length
        ? `${drafts.length} записей. Выберите фрагмент для прослушивания и отправки в Anki.`
        : "Черновиков пока нет. Начните запись кнопкой или горячей клавишей.";
      for (const draft of drafts) {
        const container = el("div");
        container.className = "vot-lingua-draft-list-row";
        container.dataset.draftId = draft.id;
        const check = el("input");
        check.type = "checkbox";
        check.setAttribute(
          "aria-label",
          `Выбрать: ${draft.capture.sentence.slice(0, 80)}`,
        );
        check.addEventListener("change", () => {
          if (check.checked) selected.set(draft.id, draft);
          else selected.delete(draft.id);
          send.textContent = `Отправить выбранные (${selected.size})`;
        });
        const row = button(
          `${draft.capture.sentence.slice(0, 140)} · ${new Date(draft.capture.createdAt).toLocaleString()}`,
          () => {
            dialog.close();
            options.onSelect(draft);
          },
        );
        row.title = draft.capture.source.title;
        container.append(check, row, el("p", deliveryNotice(draft)));
        if (options.openSource)
          container.append(
            button("К сцене", () => {
              try {
                options.openSource?.(draft);
                dialog.close();
              } catch (error) {
                status.textContent = String(error);
              }
            }),
          );
        rows.append(container);
      }
    })
    .catch((error) => {
      if (!closed)
        status.textContent = `Не удалось прочитать черновики: ${String(error)}`;
    });
}
