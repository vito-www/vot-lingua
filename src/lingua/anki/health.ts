import type { AnkiConnectClient } from "./client";
import { LINGUA_MODEL_NAME } from "./noteModel";
import type { AnkiNoteInfo } from "./types";

/**
 * What is already wrong in the collection.
 *
 * The capture path explains its failures in the moment — five distinct reasons
 * for a missing clip, a named reason for a missing translation. But a moment
 * passes, and the notification with it: what stays is a note that looks fine in
 * the browser and turns out to be half empty on a review months later.
 *
 * So the same honesty is applied backwards, to what has accumulated. Every
 * check here is arithmetic over fields — nothing is judged, nothing is guessed
 * — and every finding carries the note ids, so the panel can hand them straight
 * to Anki's browser instead of describing where to look.
 */

export type HealthIssue = {
  id: string;
  title: string;
  /** What it means and what to do about it. */
  detail: string;
  noteIds: number[];
};

export type DeckHealth =
  | { status: "ok"; total: number; issues: HealthIssue[] }
  | { status: "failed"; reason: string };

/** Notes fetched per call — whole fields come back with each one. */
const INFO_CHUNK = 200;

function raw(note: AnkiNoteInfo, field: string): string {
  return note.fields?.[field]?.value ?? "";
}

function plain(value: string): string {
  return value
    .replaceAll(/<[^>]*>/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();
}

/**
 * The checks themselves, over notes already fetched. Kept apart from the
 * transport so the rules can be tested without an Anki on the other end.
 */
export function analyseNotes(notes: AnkiNoteInfo[]): HealthIssue[] {
  const missingAudio: number[] = [];
  const missingTranslation: number[] = [];

  /** Translation text → the distinct sentences carrying it. */
  const byTranslation = new Map<string, Map<string, number[]>>();
  /** Sentence text → notes holding it. */
  const bySentence = new Map<string, number[]>();

  for (const note of notes) {
    const sentence = plain(raw(note, "Sentence"));
    const translation = plain(raw(note, "SentenceTranslation"));

    if (!/\[sound:/u.test(raw(note, "Audio"))) {
      missingAudio.push(note.noteId);
    }

    if (sentence && !translation) {
      missingTranslation.push(note.noteId);
    }

    if (sentence) {
      const sameSentence = bySentence.get(sentence) ?? [];
      sameSentence.push(note.noteId);
      bySentence.set(sentence, sameSentence);
    }

    if (sentence && translation) {
      const sentences = byTranslation.get(translation) ?? new Map();
      const ids = sentences.get(sentence) ?? [];
      ids.push(note.noteId);
      sentences.set(sentence, ids);
      byTranslation.set(translation, sentences);
    }
  }

  // One translation under several *different* sentences cannot be right, and
  // nothing else in the system would ever notice it.
  const crossed: number[] = [];
  for (const sentences of byTranslation.values()) {
    if (sentences.size < 2) continue;
    for (const ids of sentences.values()) crossed.push(...ids);
  }

  const duplicated: number[] = [];
  for (const ids of bySentence.values()) {
    if (ids.length > 1) duplicated.push(...ids);
  }

  const issues: HealthIssue[] = [
    {
      id: "crossed-translation",
      title: "Перевод не от своей строки",
      detail:
        "Один и тот же перевод стоит под разными фразами — значит, как минимум часть из них подписана чужим текстом. Перевод стоит стереть: пустое поле честнее неверного.",
      noteIds: crossed,
    },
    {
      id: "missing-audio",
      title: "Без звука",
      detail:
        "Захват пишет только то, что уже прозвучало, и стартует вместе с дорожкой. Такие реплики можно добыть заново, дождавшись, пока буфер прогреется.",
      noteIds: missingAudio,
    },
    {
      id: "missing-translation",
      title: "Без перевода",
      detail:
        "Фраза есть, перевода нет. Обычно сервис перевода был недоступен в момент добычи.",
      noteIds: missingTranslation,
    },
    {
      id: "duplicate-sentence",
      title: "Одна фраза на нескольких заметках",
      detail:
        "Обычно это добытое слово и следом вся реплика с той же строки: один и тот же материал повторяется дважды. Лишнюю заметку стоит удалить.",
      noteIds: duplicated,
    },
  ];

  return issues
    .filter((issue) => issue.noteIds.length)
    .sort((left, right) => right.noteIds.length - left.noteIds.length);
}

export async function checkDeckHealth(
  client: AnkiConnectClient,
): Promise<DeckHealth> {
  try {
    const ids = await client.invoke("findNotes", {
      query: `"note:${LINGUA_MODEL_NAME}"`,
    });

    if (!ids.length) {
      return { status: "ok", total: 0, issues: [] };
    }

    const notes: AnkiNoteInfo[] = [];
    for (let index = 0; index < ids.length; index += INFO_CHUNK) {
      notes.push(
        ...(await client.invoke("notesInfo", {
          notes: ids.slice(index, index + INFO_CHUNK),
        })),
      );
    }

    return { status: "ok", total: notes.length, issues: analyseNotes(notes) };
  } catch (error) {
    return {
      status: "failed",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Hands a finding to Anki's own browser instead of describing where to look. */
export async function browseNotes(
  client: AnkiConnectClient,
  noteIds: number[],
): Promise<void> {
  if (!noteIds.length) return;
  await client.invoke("guiBrowse", { query: `nid:${noteIds.join(",")}` });
}
