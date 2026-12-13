import type { SubtitleLine } from "../../types/subtitles";
import UI from "../../ui";
import Dialog from "../../ui/components/dialog";
import Textfield from "../../ui/components/textfield";

/**
 * Find any line in the video by what is said in it.
 *
 * Matching is a plain case-insensitive substring over the line text rather than
 * a lookup in the word index: the index is keyed on whole normalized words, and
 * search is most useful exactly when you only remember part of something — a
 * stem, a phrase across two words, a name you are unsure how to spell.
 * A few thousand lines is nothing to scan on every keystroke.
 */

export type SearchDialogOptions = {
  lines: readonly SubtitleLine[];
  onSeek: (startMs: number) => void;
  portal: HTMLElement;
};

const MAX_RESULTS = 60;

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

/** Renders the line with every occurrence of the query emphasised. */
function renderMatch(text: string, query: string): HTMLElement {
  const holder = UI.createEl("vot-block", ["vot-lingua-search-text"]);
  const haystack = text.toLocaleLowerCase();
  const needle = query.toLocaleLowerCase();

  let cursor = 0;
  let found = haystack.indexOf(needle, cursor);

  while (found >= 0) {
    if (found > cursor) {
      holder.append(document.createTextNode(text.slice(cursor, found)));
    }
    holder.append(
      UI.createEl(
        "span",
        ["vot-lingua-search-hit"],
        text.slice(found, found + needle.length),
      ),
    );
    cursor = found + needle.length;
    found = haystack.indexOf(needle, cursor);
  }

  if (cursor < text.length) {
    holder.append(document.createTextNode(text.slice(cursor)));
  }

  return holder;
}

export function openSearchDialog(options: SearchDialogOptions): void {
  const { lines, onSeek, portal } = options;

  const dialog = new Dialog({
    titleHtml: "Поиск по субтитрам",
    isTemp: true,
  });
  portal.append(dialog.container);

  const body = UI.createEl("vot-block", ["vot-lingua-search"]);

  if (!lines.length) {
    body.append(
      UI.createEl("vot-block", ["vot-lingua-hint"], "Субтитры ещё не загружены."),
    );
    dialog.bodyContainer.append(body);
    dialog.open();
    return;
  }

  const field = new Textfield({
    labelHtml: "Что было сказано",
    placeholder: "слово или часть фразы",
  });

  const status = UI.createEl("vot-block", ["vot-lingua-hint"]);
  const results = UI.createEl("vot-block", ["vot-lingua-search-list"]);

  const run = (query: string) => {
    results.replaceChildren();

    const trimmed = query.trim();
    if (trimmed.length < 2) {
      status.textContent = "Введите хотя бы два символа.";
      return;
    }

    const needle = trimmed.toLocaleLowerCase();
    const matches: { line: SubtitleLine; index: number }[] = [];

    for (const [index, line] of lines.entries()) {
      if (line.text.toLocaleLowerCase().includes(needle)) {
        matches.push({ line, index });
      }
    }

    status.textContent = matches.length
      ? `Найдено строк: ${matches.length}`
      : "Ничего не найдено.";

    for (const match of matches.slice(0, MAX_RESULTS)) {
      const row = UI.createEl("vot-block", ["vot-lingua-search-row"]);
      row.append(
        UI.createEl(
          "span",
          ["vot-lingua-search-time"],
          formatTimecode(match.line.startMs),
        ),
        renderMatch(match.line.text, trimmed),
      );

      row.addEventListener("click", () => {
        onSeek(match.line.startMs);
        dialog.close();
      });

      results.append(row);
    }

    if (matches.length > MAX_RESULTS) {
      results.append(
        UI.createEl(
          "vot-block",
          ["vot-lingua-hint"],
          `Показаны первые ${MAX_RESULTS}. Уточните запрос.`,
        ),
      );
    }
  };

  field.addEventListener("input", run);

  body.append(field.container, status, results);
  dialog.bodyContainer.append(body);
  dialog.open();

  field.input.focus();
}
