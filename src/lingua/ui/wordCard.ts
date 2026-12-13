import UI from "../../ui";
import type { DictionaryEntry, RegisterCode } from "../ai/types";
import type { GrammarMatch } from "../grammar";
import type { LinguaContext } from "../types";

/**
 * The enrichment block appended under VOT's existing word tooltip.
 *
 * It is deliberately built with the same `UI.createEl` idiom as the rest of the
 * interface rather than a template library: the tooltip content is handed over
 * as a detached node, and plain elements keep the update path (fill a field,
 * re-set the content) trivial.
 *
 * Nothing here blocks on the model. The tooltip already shows the word and
 * sentence translation instantly; this block fills in when — and if — the local
 * server answers.
 */

export type WordCardStatus = "hidden" | "loading" | "ready" | "error";

export type AnkiButtonState =
  | "idle"
  | "busy"
  /** Asking before it does something the user probably did not mean. */
  | "confirm"
  | "added"
  | "merged"
  | "duplicate"
  | "error";

export type WordCardHandlers = {
  onAsk?: () => void;
  onExplain: () => void;
  onAddToAnki: () => void;
  /** Jump the player to another occurrence of the word. */
  onSeek: (startMs: number) => void;
};

export type WordCardLabels = {
  explain: string;
  addToAnki: string;
  contexts: string;
  synonyms: string;
  grammar: string;
  loading: string;
  /** Register code -> label in the learner's language. */
  register: Partial<Record<RegisterCode, string>>;
};

export const DEFAULT_LABELS_RU: WordCardLabels = {
  explain: "Объяснить",
  addToAnki: "Сохранить",
  contexts: "Ещё в этом видео",
  synonyms: "Синонимы",
  grammar: "Грамматика",
  loading: "Разбираю…",
  register: {
    colloquial: "разговорное",
    slang: "сленг",
    formal: "формальное",
    dated: "устаревшее",
    vulgar: "грубое",
    technical: "термин",
  },
};

export type WordCardElements = {
  root: HTMLElement;
  setStatus(status: WordCardStatus, message?: string): void;
  setEntry(entry: DictionaryEntry): void;
  setContexts(contexts: LinguaContext[]): void;
  setGrammar(matches: GrammarMatch[]): void;
  setExplanation(text: string): void;
  setAnkiState(state: AnkiButtonState, message?: string): void;
};

function formatTimecode(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${minutes}:${pad(seconds)}`;
}

/** Builds a context line with the matched span emphasised in place. */
function renderContextLine(context: LinguaContext): HTMLElement {
  const line = UI.createEl("vot-block", ["vot-lingua-context-text"]);

  const before = context.text.slice(0, context.matchStart);
  const match = context.text.slice(context.matchStart, context.matchEnd);
  const after = context.text.slice(context.matchEnd);

  if (before) line.append(document.createTextNode(before));
  line.append(UI.createEl("span", ["vot-lingua-context-match"], match));
  if (after) line.append(document.createTextNode(after));

  return line;
}

export function createWordCard(
  handlers: WordCardHandlers,
  labels: WordCardLabels = DEFAULT_LABELS_RU,
): WordCardElements {
  const root = UI.createEl("vot-block", ["vot-lingua-card"]);
  root.hidden = true;

  const status = UI.createEl("vot-block", ["vot-lingua-status"]);
  status.hidden = true;

  const meta = UI.createEl("vot-block", ["vot-lingua-meta"]);
  const pos = UI.createEl("span", ["vot-lingua-pos"]);
  const register = UI.createEl("span", ["vot-lingua-register"]);
  register.hidden = true;
  meta.append(pos, register);

  const definition = UI.createEl("vot-block", ["vot-lingua-definition"]);
  const senseNote = UI.createEl("vot-block", ["vot-lingua-sense-note"]);
  senseNote.hidden = true;

  const synonymsBlock = UI.createEl("vot-block", ["vot-lingua-synonyms"]);
  synonymsBlock.hidden = true;

  const grammarBlock = UI.createEl("vot-block", ["vot-lingua-grammar"]);
  grammarBlock.hidden = true;

  const contextsBlock = UI.createEl("vot-block", ["vot-lingua-contexts"]);
  contextsBlock.hidden = true;

  const explanation = UI.createEl("vot-block", ["vot-lingua-explanation"]);
  explanation.hidden = true;

  const actions = UI.createEl("vot-block", ["vot-lingua-actions"]);
  const explainButton = UI.createEl(
    "button",
    ["vot-lingua-button"],
    labels.explain,
  );
  const ankiButton = UI.createEl(
    "button",
    ["vot-lingua-button", "vot-lingua-button-primary"],
    labels.addToAnki,
  );
  actions.append(explainButton, ankiButton);
  if (handlers.onAsk) {
    const ask = UI.createEl("button", ["vot-lingua-button"], "Спросить AI");
    ask.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); handlers.onAsk?.(); });
    actions.append(ask);
  }

  explainButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    handlers.onExplain();
  });

  ankiButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    handlers.onAddToAnki();
  });

  root.append(
    status,
    meta,
    definition,
    senseNote,
    grammarBlock,
    synonymsBlock,
    contextsBlock,
    explanation,
    actions,
  );

  return {
    root,

    setStatus(next, message) {
      root.hidden = next === "hidden";

      if (next === "loading") {
        status.hidden = false;
        status.textContent = message ?? labels.loading;
        status.classList.remove("vot-lingua-status-error");
        return;
      }

      if (next === "error") {
        status.hidden = false;
        status.textContent = message ?? "";
        status.classList.add("vot-lingua-status-error");
        return;
      }

      status.hidden = true;
      status.classList.remove("vot-lingua-status-error");
    },

    setEntry(entry) {
      root.hidden = false;
      pos.textContent = entry.pos;

      const registerLabel = labels.register[entry.register];
      // "neutral" carries no information worth the visual weight.
      register.hidden = !registerLabel || entry.register === "neutral";
      register.textContent = registerLabel ?? "";

      definition.textContent = entry.definition;

      senseNote.hidden = !entry.senseNote;
      senseNote.textContent = entry.senseNote;

      synonymsBlock.replaceChildren();
      if (entry.synonyms.length) {
        synonymsBlock.hidden = false;
        synonymsBlock.append(
          UI.createEl("span", ["vot-lingua-label"], labels.synonyms),
        );
        for (const synonym of entry.synonyms) {
          synonymsBlock.append(
            UI.createEl("span", ["vot-lingua-chip"], synonym),
          );
        }
      } else {
        synonymsBlock.hidden = true;
      }
    },

    setContexts(contexts) {
      contextsBlock.replaceChildren();

      if (!contexts.length) {
        contextsBlock.hidden = true;
        return;
      }

      contextsBlock.hidden = false;

      // Collapsed by default. Four context lines plus a definition plus an
      // explanation filled half the screen, and the card stopped being a
      // glance and became a page.
      const toggle = UI.createEl("vot-block", ["vot-lingua-disclosure"]);
      const chevron = UI.createEl("span", ["vot-lingua-chevron"], "▾");
      toggle.append(
        chevron,
        UI.createEl(
          "span",
          ["vot-lingua-label"],
          `${labels.contexts} (${contexts.length})`,
        ),
      );

      const list = UI.createEl("vot-block", ["vot-lingua-context-list"]);
      list.hidden = true;

      toggle.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const opening = Boolean(list.hidden);
        list.hidden = !opening;
        chevron.classList.toggle("vot-lingua-chevron-open", opening);
      });

      contextsBlock.append(toggle, list);

      for (const context of contexts) {
        const row = UI.createEl("vot-block", ["vot-lingua-context"]);
        const time = UI.createEl(
          "span",
          ["vot-lingua-context-time"],
          formatTimecode(context.startMs),
        );

        row.append(time, renderContextLine(context));

        if (context.translation) {
          row.append(
            UI.createEl(
              "vot-block",
              ["vot-lingua-context-translation"],
              context.translation,
            ),
          );
        }

        row.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          handlers.onSeek(context.startMs);
        });

        list.append(row);
      }
    },

    setGrammar(matches) {
      grammarBlock.replaceChildren();
      grammarBlock.hidden = !matches.length;
      if (!matches.length) return;

      root.hidden = false;
      grammarBlock.append(
        UI.createEl("span", ["vot-lingua-label"], labels.grammar),
      );

      for (const match of matches) {
        const chip = UI.createEl(
          "span",
          ["vot-lingua-chip", "vot-lingua-grammar-chip"],
          match.title,
        );
        // The rule lives in the tooltip rather than on the chip: the name is
        // what you scan for, the rule is what you read once when it is new.
        chip.title = match.rule;
        grammarBlock.append(chip);
      }
    },

    setExplanation(text) {
      explanation.hidden = !text;
      explanation.textContent = text;
    },

    setAnkiState(state, message) {
      const busy = state === "busy";
      ankiButton.toggleAttribute("disabled", busy);
      ankiButton.classList.toggle("vot-lingua-button-done", state === "added" || state === "merged");
      ankiButton.classList.toggle("vot-lingua-button-error", state === "error");

      switch (state) {
        case "busy":
          ankiButton.textContent = "…";
          break;
        case "added":
          ankiButton.textContent = message ?? "Добавлено";
          break;
        case "merged":
          ankiButton.textContent = message ?? "Контекст добавлен";
          break;
        case "duplicate":
          ankiButton.textContent = message ?? "Уже есть";
          break;
        // The question goes on the button itself: the next click is the answer,
        // so there is nothing else to point at.
        case "confirm":
          ankiButton.textContent = message ?? "Всё равно добавить?";
          break;
        case "error":
          ankiButton.textContent = message ?? "Ошибка";
          break;
        default:
          ankiButton.textContent = labels.addToAnki;
      }
    },
  };
}
