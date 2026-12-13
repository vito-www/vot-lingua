import UI from "../../ui";
import Dialog from "../../ui/components/dialog";

/**
 * Words the deck has given up on, offered back as live speech.
 *
 * Anki marks a card as a leech and then has nothing left to try: the same card
 * comes round again, is failed again, and the only advice on offer is to
 * suspend it. What the deck cannot do is show the word being used — and that is
 * the one thing sitting right here, in a subtitle track with timings.
 *
 * So the flow runs backwards for once: the deck names the words, and the video
 * answers with the places they are spoken in. A word that will not stick from a
 * card usually sticks on the third live encounter.
 */

export type ProblemPlace = {
  text: string;
  startMs: number;
  /** Character range of the word inside `text`. */
  matchStart: number;
  matchEnd: number;
};

export type ProblemWord = {
  /** Surface form as it appears in this video. */
  word: string;
  /** Translation stored on the note, when the card carries one. */
  translation: string;
  count: number;
  places: ProblemPlace[];
};

export type ProblemWordsDialogOptions = {
  words: ProblemWord[];
  /** Leeches in the whole collection, to put the video's share in scale. */
  totalLeeches: number;
  /** Whether the collection has been read at all. */
  hasCollection: boolean;
  onSeek: (startMs: number) => void;
  portal: HTMLElement;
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

function renderPlaceText(place: ProblemPlace): HTMLElement {
  const holder = UI.createEl("vot-block", ["vot-lingua-leech-text"]);
  const { text, matchStart, matchEnd } = place;

  const valid =
    matchStart >= 0 && matchEnd > matchStart && matchEnd <= text.length;

  if (!valid) {
    holder.textContent = text;
    return holder;
  }

  holder.append(
    document.createTextNode(text.slice(0, matchStart)),
    UI.createEl(
      "span",
      ["vot-lingua-leech-hit"],
      text.slice(matchStart, matchEnd),
    ),
    document.createTextNode(text.slice(matchEnd)),
  );

  return holder;
}

export function openProblemWordsDialog(
  options: ProblemWordsDialogOptions,
): void {
  const { words, totalLeeches, hasCollection, onSeek, portal } = options;

  const dialog = new Dialog({
    titleHtml: "Проблемные слова",
    isTemp: true,
  });
  portal.append(dialog.container);

  const body = UI.createEl("vot-block", ["vot-lingua-leech"]);

  if (!hasCollection) {
    body.append(
      UI.createEl(
        "vot-block",
        ["vot-lingua-hint"],
        "Колода ещё не прочитана: включите синхронизацию с Anki и дождитесь загрузки.",
      ),
    );
    dialog.bodyContainer.append(body);
    dialog.open();
    return;
  }

  if (!totalLeeches) {
    body.append(
      UI.createEl(
        "vot-block",
        ["vot-lingua-hint"],
        "Anki пока не пометил ни одного слова как проблемное. Метка появляется сама, когда карточку забывают раз за разом.",
      ),
    );
    dialog.bodyContainer.append(body);
    dialog.open();
    return;
  }

  if (!words.length) {
    body.append(
      UI.createEl(
        "vot-block",
        ["vot-lingua-hint"],
        `Проблемных слов в колоде: ${totalLeeches}, но в этом ролике не звучит ни одно. Загляните сюда на другом видео — слово ловится там, где его говорят.`,
      ),
    );
    dialog.bodyContainer.append(body);
    dialog.open();
    return;
  }

  const spoken = words.reduce((sum, word) => sum + word.count, 0);
  body.append(
    UI.createEl(
      "vot-block",
      ["vot-lingua-leech-summary"],
      `${words.length} из ${totalLeeches} проблемных слов звучат здесь — ${spoken} раз`,
    ),
    UI.createEl(
      "vot-block",
      ["vot-lingua-hint"],
      "Клик по строке перематывает к ней. Alt+R зациклит реплику, Alt+G переслушает медленно.",
    ),
  );

  const list = UI.createEl("vot-block", ["vot-lingua-leech-list"]);

  for (const word of words) {
    const item = UI.createEl("vot-block", ["vot-lingua-leech-item"]);
    const head = UI.createEl("vot-block", ["vot-lingua-leech-head"]);

    head.append(UI.createEl("span", ["vot-lingua-leech-word"], word.word));
    if (word.translation) {
      head.append(
        UI.createEl("span", ["vot-lingua-leech-translation"], word.translation),
      );
    }
    head.append(
      UI.createEl("span", ["vot-lingua-leech-count"], `×${word.count}`),
    );
    item.append(head);

    const places = UI.createEl("vot-block", ["vot-lingua-leech-places"]);
    for (const place of word.places) {
      const row = UI.createEl("vot-block", ["vot-lingua-leech-place"]);
      row.append(
        UI.createEl(
          "span",
          ["vot-lingua-leech-time"],
          formatTimecode(place.startMs),
        ),
        renderPlaceText(place),
      );

      // Closing on the jump is deliberate: the point is to hear the line, and
      // the dialog's backdrop covers the very subtitles you came for.
      row.addEventListener("click", () => {
        onSeek(place.startMs);
        dialog.close();
      });

      places.append(row);
    }

    if (word.count > word.places.length) {
      places.append(
        UI.createEl(
          "vot-block",
          ["vot-lingua-hint"],
          `…и ещё ${word.count - word.places.length} раз в этом ролике.`,
        ),
      );
    }

    item.append(places);
    list.append(item);
  }

  body.append(list);
  dialog.bodyContainer.append(body);
  dialog.open();
}
