import UI from "../../ui";
import Dialog from "../../ui/components/dialog";
import type { ConcordanceIndex } from "../study/concordance";
import { computeCoverage } from "../study/concordance";

/**
 * The video's vocabulary, before watching it.
 *
 * Twenty words learned in five minutes can turn a video from "understood
 * nothing" into one worth watching, but only if they are the *right* twenty.
 * Sorting by how often a word occurs in this particular video picks them:
 * frequency here predicts how much of this video the word unlocks, which
 * general word lists cannot know.
 */

export type VocabularyEntry = {
  word: string;
  count: number;
  firstStartMs: number;
};

export type VocabularyDialogOptions = {
  index: ConcordanceIndex;
  isKnown: (surface: string) => boolean;
  /** Whether the known-word set is available at all. */
  hasCollection: boolean;
  onSeek: (startMs: number) => void;
  portal: HTMLElement;
};

/** How many rows to render; beyond this the list stops being actionable. */
const MAX_ROWS = 120;

export function buildVocabulary(
  index: ConcordanceIndex,
  isKnown: (surface: string) => boolean,
): VocabularyEntry[] {
  const entries: VocabularyEntry[] = [];

  for (const [, occurrences] of index.occurrences) {
    const first = occurrences[0];
    if (!first) continue;
    if (isKnown(first.surface)) continue;

    entries.push({
      word: first.surface,
      count: occurrences.length,
      firstStartMs: first.startMs,
    });
  }

  // Frequency first; ties alphabetically so the list is stable between opens.
  entries.sort(
    (left, right) =>
      right.count - left.count || left.word.localeCompare(right.word),
  );

  return entries;
}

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

export function openVocabularyDialog(options: VocabularyDialogOptions): void {
  const { index, isKnown, hasCollection, onSeek, portal } = options;

  const dialog = new Dialog({
    titleHtml: "Словарь этого видео",
    isTemp: true,
  });
  portal.append(dialog.container);

  const body = UI.createEl("vot-block", ["vot-lingua-vocab"]);

  if (!index.totalWords) {
    body.append(
      UI.createEl(
        "vot-block",
        ["vot-lingua-hint"],
        "Субтитры ещё не загружены.",
      ),
    );
    dialog.bodyContainer.append(body);
    dialog.open();
    return;
  }

  const coverage = computeCoverage(index, (key) => isKnown(key));
  const entries = buildVocabulary(index, isKnown);

  const summary = UI.createEl("vot-block", ["vot-lingua-vocab-summary"]);
  summary.append(
    UI.createEl(
      "vot-block",
      ["vot-lingua-vocab-coverage"],
      hasCollection
        ? `Знакомо ${Math.round(coverage.coverage * 100)}% словоупотреблений`
        : "Колода пуста или Anki выключен — незнакомыми считаются все слова",
    ),
    UI.createEl(
      "vot-block",
      ["vot-lingua-hint"],
      `${entries.length} незнакомых слов из ${index.uniqueWords} различных. Отсортированы по частоте в этом ролике: верхние окупаются быстрее всего.`,
    ),
  );
  body.append(summary);

  const list = UI.createEl("vot-block", ["vot-lingua-vocab-list"]);

  for (const entry of entries.slice(0, MAX_ROWS)) {
    const row = UI.createEl("vot-block", ["vot-lingua-vocab-row"]);

    row.append(
      UI.createEl("span", ["vot-lingua-vocab-word"], entry.word),
      UI.createEl("span", ["vot-lingua-vocab-count"], `×${entry.count}`),
      UI.createEl(
        "span",
        ["vot-lingua-vocab-time"],
        formatTimecode(entry.firstStartMs),
      ),
    );

    // Jumping to the first occurrence is what makes the list usable: a word is
    // learned from the line it lives in, not from the row.
    row.addEventListener("click", () => {
      onSeek(entry.firstStartMs);
      dialog.close();
    });

    list.append(row);
  }

  if (entries.length > MAX_ROWS) {
    list.append(
      UI.createEl(
        "vot-block",
        ["vot-lingua-hint"],
        `…и ещё ${entries.length - MAX_ROWS}. Дальше хвост из слов, которые встречаются один раз — их выгоднее добывать по ходу просмотра.`,
      ),
    );
  }

  body.append(list);
  dialog.bodyContainer.append(body);
  dialog.open();
}
