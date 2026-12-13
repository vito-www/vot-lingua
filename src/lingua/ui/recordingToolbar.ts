import {
  formatRecordingBinding,
  type RecordingBindings,
} from "../capture/manualRecording";

export type RecordingToolbarState = {
  status: string;
  anki: string;
  recording: boolean;
  busy: boolean;
  canRecord: boolean;
  fromCueStart: boolean;
  bindings: RecordingBindings;
};

export function createRecordingToolbar(
  anchor: HTMLElement,
  actions: {
    start: () => void;
    stop: () => void;
    cancel: () => void;
    drafts: () => void;
    checkAnki: () => void;
    fromCueStart: (value: boolean) => void;
  },
) {
  const bar = document.createElement("section");
  bar.className = "vot-lingua-recording-toolbar";
  bar.setAttribute("aria-label", "Запись реплик");
  const status = document.createElement("div");
  status.setAttribute("role", "status");
  const details = document.createElement("details");
  details.name = "vot-lingua-actions";
  const summary = document.createElement("summary");
  summary.setAttribute(
    "aria-label",
    "Состояние записи и дополнительные действия",
  );
  summary.append(status);
  const panel = document.createElement("div");
  panel.className = "vot-lingua-recording-panel";
  const reason = document.createElement("div");
  const anki = document.createElement("div");
  const controls = document.createElement("div");
  const button = (text: string, action: () => void) => {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = text;
    el.className = "vot-lingua-check-button";
    el.addEventListener("click", action);
    controls.append(el);
    return el;
  };
  let recording = false;
  const start = button("● Запись", () =>
    recording ? actions.stop() : actions.start(),
  );
  bar.append(start);
  const panelStart = button("● Запись", () => {
    details.open = false;
    actions.start();
  });
  panelStart.classList.add("vot-lingua-panel-start");
  const stop = button("■ Стоп", actions.stop);
  const cancel = button("Отмена", actions.cancel);
  const drafts = button("Черновики", actions.drafts);
  button("Проверить Anki", actions.checkAnki);
  const label = document.createElement("label");
  const fromCue = document.createElement("input");
  fromCue.type = "checkbox";
  fromCue.addEventListener("change", () =>
    actions.fromCueStart(fromCue.checked),
  );
  label.append(fromCue, " Захватывать с начала реплики");
  button("Свернуть", () => {
    details.open = false;
    summary.focus();
  });
  panel.append(reason, anki, controls, label);
  details.append(summary, panel);
  bar.append(details);
  anchor.append(bar);
  bar.addEventListener("pointerdown", (event) => event.stopPropagation());
  bar.addEventListener("click", (event) => event.stopPropagation());
  bar.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && details.open) {
      details.open = false;
      summary.focus();
      event.stopPropagation();
    }
  });
  const outside = (event: Event) => {
    if (!event.composedPath().includes(bar)) details.open = false;
  };
  document.addEventListener("pointerdown", outside, true);
  return {
    update(state: RecordingToolbarState) {
      recording = state.recording;
      const text = state.recording
        ? "Идёт запись"
        : state.status.includes("предпросмотр")
          ? "Подготовка…"
          : !state.canRecord
            ? "Нет субтитров"
            : state.status.startsWith("Звук")
              ? "Звук недоступен"
              : state.anki.includes("проверяю") ||
                  state.anki.includes("ещё не проверен")
                ? "Проверка Anki…"
                : !state.anki.startsWith("Anki подключён")
                  ? "Anki не подключён"
                  : "Готово";
      if (status.textContent !== text) {
        status.textContent = text;
        summary.setAttribute("aria-label", `Запись: ${text}. Дополнительные действия`);
      }
      summary.title = `${state.status}. ${state.anki}. Нажмите для действий`;
      reason.textContent = state.status;
      bar.dataset.state = state.recording
        ? "recording"
        : text === "Готово"
          ? "ready"
          : "waiting";
      if (anki.textContent !== state.anki) anki.textContent = state.anki;
      start.disabled = !state.canRecord || (!state.recording && state.busy);
      start.textContent = state.recording ? "■" : "●";
      panelStart.disabled = start.disabled || state.recording;
      stop.disabled = !state.recording;
      cancel.disabled = !state.recording;
      drafts.disabled = state.recording || state.busy;
      fromCue.disabled = state.recording || state.busy;
      fromCue.checked = state.fromCueStart;
      start.title = `${state.recording ? "Остановить запись" : "Начать запись"} (${formatRecordingBinding(state.recording ? state.bindings.stop : state.bindings.start)})`;
      start.setAttribute("aria-label", start.title);
      stop.title = formatRecordingBinding(state.bindings.stop);
      cancel.title = formatRecordingBinding(state.bindings.cancel);
    },
    dispose() {
      document.removeEventListener("pointerdown", outside, true);
      bar.remove();
    },
  };
}
