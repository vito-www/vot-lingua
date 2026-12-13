import { render, svg } from "lit-html";
import {
  ASBPLAYER_EXPORT,
  ASBPLAYER_READ_TRACK,
} from "../../extension/shared/asbplayer";
import { MODE_LABELS, type StudyMode } from "../study/profiles";
import { action, element } from "./studyDialog";

export function createStudyToolbar(
  anchor: HTMLElement,
  handlers: {
    mode: (mode: StudyMode) => void;
    replay: () => void;
    practice: () => void;
    translate: () => void;
    capture: () => void;
    drafts: () => void;
    ask: () => void;
    setup: () => void;
    ruleNote: () => void;
    phraseLink?: () => void;
    subtitleFile?: () => { name: string; text: string } | null;
  },
) {
  const bar = element("section");
  bar.className = "vot-lingua-study-toolbar";
  bar.setAttribute("aria-label", "Обучение с Lingua");
  const mode = element("select");
  mode.setAttribute("aria-label", "Режим обучения");
  const custom = element("option", "Свой режим");
  custom.value = "";
  mode.append(custom);
  for (const [value, text] of Object.entries(MODE_LABELS)) {
    const option = element("option", text);
    option.value = value;
    mode.append(option);
  }
  mode.addEventListener("change", () => {
    if (mode.value) handlers.mode(mode.value as StudyMode);
  });
  const replay = action("↶ Повторить", handlers.replay);
  replay.title = "Повторить фразу · Alt+C";
  const translate = action("Перевод", handlers.translate);
  translate.title = "Показать перевод текущей фразы";
  const capture = action("Сохранить", handlers.capture);
  capture.classList.add("vot-lingua-action-primary");
  const main = element("div");
  main.className = "vot-lingua-toolbar-main";
  const more = element("details");
  more.className = "vot-lingua-toolbar-more";
  more.name = "vot-lingua-actions";
  const toggle = element("summary");
  toggle.title = "Обучение";
  toggle.setAttribute("aria-label", toggle.title);
  const icon = element("span");
  icon.className = "vot-lingua-study-icon";
  render(
    svg`<svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"
        fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>`,
    icon,
  );
  toggle.append(icon, element("span", toggle.title));
  const panel = element("div");
  panel.className = "vot-lingua-toolbar-panel";
  const modeLabel = element("label", "Режим обучения");
  modeLabel.append(mode);
  const secondary = (text: string, run: () => void) =>
    action(text, () => {
      more.open = false;
      run();
    });
  const practice = secondary("Тренировка на слух", handlers.practice);
  const ruleNote = secondary("К правилу в Obsidian", handlers.ruleNote);
  practice.title = "Собрать английские реплики из видео · Alt+N";
  panel.append(
    modeLabel,
    practice,
    ruleNote,
    secondary("Очередь", handlers.drafts),
    secondary("Настроить", handlers.setup),
  );
  const link = handlers.phraseLink
    ? secondary("Скопировать ссылку на реплику", handlers.phraseLink)
    : null;
  if (link) {
    link.title = "Ссылка YouTube с начала реплики, без текста и списка воспроизведения";
    link.hidden = true;
    ruleNote.after(link);
  }
  const sendTrack = element("button", "Передать субтитры в asbplayer");
  if (handlers.subtitleFile) {
    sendTrack.type = "button";
    sendTrack.className = "vot-lingua-check-button";
    sendTrack.dataset.votAction = ASBPLAYER_EXPORT;
    sendTrack.addEventListener(ASBPLAYER_READ_TRACK, () => {
      const file = handlers.subtitleFile?.();
      sendTrack.value = file ? JSON.stringify(file) : "";
    });
    const transferStatus = element("output");
    transferStatus.setAttribute("aria-live", "polite");
    panel.append(sendTrack, transferStatus);
  }
  more.append(toggle, panel);
  main.append(
    replay,
    translate,
    capture,
    action("Спросить AI", handlers.ask),
  );
  const hint = element("p");
  hint.className = "vot-lingua-toolbar-hint";
  hint.setAttribute("role", "status");
  panel.prepend(main, hint);
  bar.append(more);
  main.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("button:enabled")) more.open = false;
  });
  const dismiss = (event: Event) => {
    if (!event.composedPath().includes(bar)) more.open = false;
  };
  document.addEventListener("pointerdown", dismiss, true);
  bar.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && more.open) {
      event.preventDefault();
      more.open = false;
      toggle.focus();
    }
  });
  for (const type of ["pointerdown", "click", "keydown"])
    bar.addEventListener(type, (event) => event.stopPropagation());
  anchor.append(bar);
  return {
    update(
      selected: StudyMode | "",
      available: boolean,
      busy: boolean,
      hotkey: string,
      linkAvailable = false,
    ) {
      mode.value = selected;
      bar.setAttribute("aria-busy", String(busy));
      hint.textContent = busy
        ? "Готовлю карточку…"
        : available
          ? "Shift + клик — выделить выражение"
          : "Для работы с фразами включите субтитры";
      hint.title = available
        ? "Зажмите Shift и нажмите на первое и последнее слово выражения"
        : "Выберите дорожку субтитров в меню расширения";
      replay.disabled = translate.disabled = !available || busy;
      practice.disabled = !available || busy;
      ruleNote.disabled = !available || busy;
      if (link) {
        link.hidden = !linkAvailable;
        link.disabled = !linkAvailable || !available || busy;
      }
      sendTrack.disabled = !available || busy;
      capture.disabled = !available || busy;
      capture.title = `Сохранить фразу · ${hotkey}`;
    },
    dispose() {
      document.removeEventListener("pointerdown", dismiss, true);
      bar.remove();
    },
  };
}
