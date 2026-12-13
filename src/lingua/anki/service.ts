import debug from "../../utils/debug";
import { clozeKey, sentenceKey } from "../capture/cloze";
import type { LinguaAddOutcome, LinguaCapture } from "../types";
import { AnkiConnectClient, AnkiConnectError } from "./client";
import type { AnkiNoteInfo } from "./types";
import {
  buildLinguaNote,
  ensureLinguaClozeModel,
  ensureLinguaModel,
  escapeHtml,
  grammarTags,
  LINGUA_CLOZE_MODEL_NAME,
  LINGUA_MODEL_NAME,
} from "./noteModel";

/**
 * Writes captures into Anki.
 *
 * The interesting behaviour is what happens the *second* time a word is mined.
 * Refusing it as a duplicate loses the new sentence; adding a second note turns
 * the deck into ten near-identical cards. Instead the existing note absorbs the
 * new occurrence, so a word accumulates the situations it was met in — across
 * videos, without any history store of our own, because the note is the store.
 */

export type AnkiServiceOptions = {
  url: string;
  apiKey?: string;
  deckName: string;
  mergeContexts: boolean;
  /** Upper bound on accumulated contexts, so a card stays readable. */
  maxContexts?: number;
};

/** An existing note found to carry the very same line. */
type SentenceTwin = {
  noteId: number;
  /** The word it was mined as, empty when it is a sentence note. */
  word: string;
  hasAudio: boolean;
};

const CONTEXT_ITEM = /<li\b[^>]*>[\s\S]*?<\/li>/giu;

/** Splits a rendered Contexts field back into its individual items. */
function parseContextItems(html: string): string[] {
  return html.match(CONTEXT_ITEM) ?? [];
}

/**
 * A stored sentence reduced to what it says, so two renderings of the same line
 * compare equal. A word note wraps its word in `<b>`, a sentence note does not,
 * and both escape their punctuation — none of which is a difference in content.
 */
function plainSentence(html: string): string {
  return html
    .replaceAll(/<[^>]*>/gu, " ")
    .replaceAll(/&lt;/gu, "<")
    .replaceAll(/&gt;/gu, ">")
    .replaceAll(/&quot;/gu, '"')
    .replaceAll(/&#39;/gu, "'")
    .replaceAll(/&nbsp;/gu, " ")
    .replaceAll(/&amp;/gu, "&")
    .replaceAll(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase();
}

/**
 * The rarest-looking word in the line, used to narrow Anki's search before the
 * exact comparison. Anki cannot be asked "which note holds this sentence" —
 * the field is stored with markup — so one distinctive word does the finding
 * and the comparison above does the deciding.
 */
function searchAnchor(sentence: string): string {
  let longest = "";
  for (const word of sentence.split(/[^\p{L}\p{N}]+/gu)) {
    if (word.length > longest.length) longest = word;
  }
  return longest.length >= 4 ? longest : "";
}

// Anki search uses quoted terms and its own wildcard syntax, not SQL.
function queryLiteral(value: string) {
  return value.replace(/[\\_"*]/gu, "\\$&");
}

export class AnkiService {
  private readonly client: AnkiConnectClient;
  private readonly options: AnkiServiceOptions;
  private modelReady = false;
  private clozeModelReady = false;

  constructor(options: AnkiServiceOptions, client?: AnkiConnectClient) {
    this.options = options;
    this.client =
      client ??
      new AnkiConnectClient({
        url: options.url,
        apiKey: options.apiKey,
      });
  }

  get connect(): AnkiConnectClient {
    return this.client;
  }

  private async ensureReady(): Promise<void> {
    if (this.modelReady) return;
    await ensureLinguaModel(this.client);
    await this.client.ensureDeck(this.options.deckName);
    this.modelReady = true;
  }

  /**
   * Builds the `<li>` for the sentence this capture came from, so a merge adds
   * the same shape the note already holds.
   */
  private renderCaptureContext(capture: LinguaCapture): string {
    const { sentence, wordStart, wordEnd } = capture;
    const hasRange =
      wordStart >= 0 && wordEnd > wordStart && wordEnd <= sentence.length;

    const body = hasRange
      ? [
          escapeHtml(sentence.slice(0, wordStart)),
          "<b>",
          escapeHtml(sentence.slice(wordStart, wordEnd)),
          "</b>",
          escapeHtml(sentence.slice(wordEnd)),
        ].join("")
      : escapeHtml(sentence);

    const translation = capture.sentenceTranslation
      ? `<br><span style="opacity:.7">${escapeHtml(capture.sentenceTranslation)}</span>`
      : "";

    return `<li>${body}${translation}</li>`;
  }

  async add(capture: LinguaCapture): Promise<LinguaAddOutcome> {
    try {
      if (capture.cloze) {
        if (!this.clozeModelReady) {
          await ensureLinguaClozeModel(this.client);
          await this.client.ensureDeck(this.options.deckName);
          this.clozeModelReady = true;
        }
      } else await this.ensureReady();

      // A line mined as a word and then again as a whole cue is one piece of
      // material, not two. Left alone it becomes two notes with the same
      // sentence and two reviews a day of the same thing, forever.
      if (capture.kind === "sentence" && !capture.cloze) {
        const twin = await this.findBySentence(capture.sentence);
        if (twin) return await this.absorbInto(twin, capture);
      }

      const key = capture.wordKey || capture.sentence.trim();
      const existing =
        this.options.mergeContexts && !capture.cloze
          ? await this.findExisting(key)
          : null;

      if (existing) {
        return await this.mergeInto(existing, capture);
      }

      const note = buildLinguaNote(capture, {
        deckName: this.options.deckName,
        modelName: LINGUA_MODEL_NAME,
      });

      const [check] = await this.client.canAdd([note]);
      if (check && !check.canAdd) {
        return { status: "duplicate", reason: check.error ?? "duplicate" };
      }

      const noteId = await this.client.invoke("addNote", { note });
      return { status: "added", noteId };
    } catch (error) {
      const reason =
        error instanceof AnkiConnectError ? error.message : String(error);
      if (
        error instanceof AnkiConnectError &&
        (error.action === "addNote" || error.action === "updateNoteFields") &&
        !["forbidden", "auth", "anki"].includes(error.kind)
      ) {
        return {
          status: "uncertain",
          reason:
            "Нет подтверждения записи. Проверьте карточку в Anki перед повтором.",
        };
      }
      debug.warn("[lingua] failed to add note", error);
      return { status: "failed", reason };
    }
  }

  /** Read-only preflight: warn in the editor before uploading any media. */
  async checkDuplicate(capture: LinguaCapture): Promise<string | null> {
    const models = await this.client.invoke("modelNames");
    if (capture.cloze) {
      if (!models.includes(LINGUA_CLOZE_MODEL_NAME)) return null;
      const key = clozeKey(capture.sentence, capture.cloze);
      const found = await this.findExisting(key, LINGUA_CLOZE_MODEL_NAME);
      return found !== null
        ? "Такая реплика с этим пропуском уже есть в Anki"
        : null;
    }
    if (!models.includes(LINGUA_MODEL_NAME)) return null;
    const twin = await this.findBySentence(capture.sentence);
    if (!twin) return null;
    return twin.hasAudio
      ? "Эта реплика уже есть в Anki"
      : "Реплика уже есть в Anki без звука — отправка дополнит её записью";
  }

  private search(model: string, field: string) {
    return this.client.invoke("findNotes", {
      query: `"deck:${queryLiteral(this.options.deckName)}" "note:${queryLiteral(model)}" "${field}"`,
    });
  }

  // The model's duplicate scope includes descendants. A note can have siblings
  // in different decks: never update a shared note outside this deck tree.
  private async inDeck(info: AnkiNoteInfo): Promise<boolean> {
    if (!info.cards?.length) return false;
    const cards = await this.client.invoke("cardsInfo", { cards: info.cards });
    const deck = this.options.deckName.normalize("NFC").toLowerCase();
    return (
      cards.length === info.cards.length &&
      info.cards.every((id) =>
        cards.some((card) => {
          if (card.cardId !== id || card.note !== info.noteId || !card.deckName)
            return false;
          const name = card.deckName.normalize("NFC").toLowerCase();
          return name === deck || name.startsWith(deck + "::");
        }),
      )
    );
  }

  /** A note already holding this exact line, whatever it was mined as. */
  private async findBySentence(sentence: string): Promise<SentenceTwin | null> {
    const target = sentenceKey(sentence);
    const anchor =
      searchAnchor(target) ||
      target
        .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .split(" ")[0];
    if (!target || !anchor) return null;

    const found = await this.search(
      LINGUA_MODEL_NAME,
      `Sentence:*${queryLiteral(anchor)}*`,
    );
    if (!found.length) return null;

    // The anchor only narrows; a common word could still bring back a crowd.
    for (let offset = 0; offset < found.length; offset += 100) {
      const infos = await this.client.invoke("notesInfo", {
        notes: found.slice(offset, offset + 100),
      });
      for (const info of infos) {
        if (
          info.modelName !== LINGUA_MODEL_NAME ||
          plainSentence(info.fields.Sentence?.value ?? "") !== target ||
          !(await this.inDeck(info))
        )
          continue;

        return {
          noteId: info.noteId,
          word: plainSentence(info.fields.Word?.value ?? ""),
          hasAudio: /\[sound:/u.test(info.fields.Audio?.value ?? ""),
        };
      }
    }

    return null;
  }

  /**
   * Gives the existing note what the new capture brought and stops there.
   *
   * Usually that is the clip: a word mined from the tooltip has no audio, while
   * the same line mined with the hotkey does. So the second capture upgrades
   * the first card instead of becoming a rival to it.
   */
  private async absorbInto(
    twin: SentenceTwin,
    capture: LinguaCapture,
  ): Promise<LinguaAddOutcome> {
    if (!capture.audio || twin.hasAudio) {
      return {
        status: "duplicate",
        reason: twin.word
          ? `эта реплика уже на карточке «${twin.word}»`
          : "эта реплика уже в колоде",
      };
    }

    await this.client.invoke("updateNoteFields", {
      note: {
        id: twin.noteId,
        fields: {},
        audio: [
          {
            filename: capture.audio.filename,
            data: capture.audio.data,
            fields: ["Audio"],
          },
        ],
      },
    });

    if (capture.picture)
      return {
        status: "partial",
        noteId: twin.noteId,
        reason: "В Anki добавлен только звук. Новый кадр остался в черновике.",
      };
    return { status: "merged", noteId: twin.noteId, into: twin.word };
  }

  private async findExisting(
    key: string,
    model: string = LINGUA_MODEL_NAME,
  ): Promise<number | null> {
    const found = await this.search(model, `Key:${queryLiteral(key)}`);
    for (let offset = 0; offset < found.length; offset += 100) {
      const infos = await this.client.invoke("notesInfo", {
        notes: found.slice(offset, offset + 100),
      });
      for (const info of infos) {
        if (
          info.modelName === model &&
          info.fields.Key?.value === key &&
          (await this.inDeck(info))
        )
          return info.noteId;
      }
    }
    return null;
  }

  private async mergeInto(
    noteId: number,
    capture: LinguaCapture,
  ): Promise<LinguaAddOutcome> {
    const [info] = await this.client.invoke("notesInfo", { notes: [noteId] });
    if (
      !info ||
      info.noteId !== noteId ||
      info.modelName !== LINGUA_MODEL_NAME ||
      info.fields.Key?.value !== (capture.wordKey || capture.sentence.trim()) ||
      !(await this.inDeck(info))
    ) {
      return {
        status: "failed",
        reason:
          "Карточка изменилась или перемещена в другую колоду. Проверьте её в Anki.",
      };
    }

    const current = info.fields.Contexts?.value ?? "";
    const items = parseContextItems(current);
    const addition = this.renderCaptureContext(capture);

    // Comparing rendered items is enough to notice the same line mined twice.
    if (items.includes(addition)) {
      return { status: "duplicate", reason: "context already present" };
    }

    const maxContexts = this.options.maxContexts ?? 6;
    const merged = [...items, addition].slice(-maxContexts);

    await this.client.invoke("updateNoteFields", {
      note: {
        id: noteId,
        fields: { Contexts: `<ul>${merged.join("")}</ul>` },
      },
    });

    // The new sentence can carry a construction the note had no example of —
    // a word first met in a plain statement, met again in a passive. Anki
    // ignores tags it already holds, so this needs no comparison of its own.
    const tags = grammarTags(capture);
    if (tags.length) {
      try {
        await this.client.invoke("addTags", {
          notes: [noteId],
          tags: tags.join(" "),
        });
      } catch (error) {
        // The context was merged either way; losing a tag is not worth
        // reporting the whole capture as failed.
        debug.warn("[lingua] failed to tag merged note", error);
      }
    }

    if (capture.audio || capture.picture)
      return {
        status: "partial",
        noteId,
        reason:
          "В Anki добавлен только текст примера. Новый звук или кадр остались в черновике.",
      };
    return { status: "merged", noteId, into: capture.word };
  }
}
