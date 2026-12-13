import UI from "../../ui";
import Dialog from "../../ui/components/dialog";
import type { DeckHealth, HealthIssue } from "../anki/health";

/**
 * The state of what has already been collected.
 *
 * Reuses the vocabulary list's classes rather than growing a stylesheet for
 * four rows: the shape is the same — a summary and a list of clickable rows —
 * and a second set of near-identical rules would be one more thing to keep in
 * step.
 */

export type HealthDialogOptions = {
  health: DeckHealth;
  /** Opens these notes in Anki's browser. */
  onBrowse: (issue: HealthIssue) => void;
  portal: HTMLElement;
};

function hint(text: string): HTMLElement {
  return UI.createEl("vot-block", ["vot-lingua-hint"], text);
}

export function openHealthDialog(options: HealthDialogOptions): void {
  const { health, onBrowse, portal } = options;

  const dialog = new Dialog({ titleHtml: "Состояние колоды", isTemp: true });
  portal.append(dialog.container);

  const body = UI.createEl("vot-block", ["vot-lingua-vocab"]);

  if (health.status === "failed") {
    body.append(hint(`Не удалось прочитать колоду: ${health.reason}`));
    dialog.bodyContainer.append(body);
    dialog.open();
    return;
  }

  if (!health.total) {
    body.append(hint("В колоде пока нет заметок VOT Lingua."));
    dialog.bodyContainer.append(body);
    dialog.open();
    return;
  }

  if (!health.issues.length) {
    body.append(
      UI.createEl(
        "vot-block",
        ["vot-lingua-vocab-coverage"],
        `Проверено заметок: ${health.total}. Всё на месте.`,
      ),
    );
    dialog.bodyContainer.append(body);
    dialog.open();
    return;
  }

  body.append(
    UI.createEl(
      "vot-block",
      ["vot-lingua-vocab-coverage"],
      `Проверено заметок: ${health.total}`,
    ),
    hint("Клик по строке откроет эти заметки в браузере Anki."),
  );

  const list = UI.createEl("vot-block", ["vot-lingua-vocab-list"]);

  for (const issue of health.issues) {
    const row = UI.createEl("vot-block", ["vot-lingua-vocab-row"]);
    row.append(
      UI.createEl("span", ["vot-lingua-vocab-word"], issue.title),
      UI.createEl(
        "span",
        ["vot-lingua-vocab-count"],
        `${issue.noteIds.length} из ${health.total}`,
      ),
    );

    row.addEventListener("click", () => onBrowse(issue));

    list.append(row, hint(issue.detail));
  }

  body.append(list);
  dialog.bodyContainer.append(body);
  dialog.open();
}
