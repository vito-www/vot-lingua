import debug from "../../utils/debug";
import type { AnkiConnectClient } from "../anki/client";
import { LINGUA_MODEL_NAME, MATURE_INTERVAL_DAYS } from "../anki/noteModel";
import { toWordKey, wordKeyVariants } from "../text/wordKey";
import type { KnownWordEntry } from "../types";

/**
 * The set of words the user already has in Anki, used to grey out what they
 * know and leave the rest standing out.
 *
 * Anki is the source of truth rather than a local list: it is where the words
 * actually live, it already tracks how well each one is known, and it stays
 * correct across machines without us syncing anything.
 */

/** Anki is not going to change much mid-video; refetching is wasted work. */
const CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Anki's own name for a card you keep forgetting: it tags the note once the
 * lapses pile up. The tag is worth reading precisely because Anki does nothing
 * else with it — the card goes on being failed, and the deck has no way to
 * offer the word in any other form.
 */
const LEECH_TAG = "leech";

export type KnownWordsSnapshot = {
  /** Every key present in the collection, whatever its maturity. */
  seen: ReadonlySet<string>;
  /** Keys whose cards are mature enough to stop highlighting. */
  mature: ReadonlySet<string>;
  /** Keys Anki would show for review today. */
  due: ReadonlySet<string>;
  /** Keys Anki gave up on, mapped to the translation stored on the note. */
  leeches: ReadonlyMap<string, string>;
  fetchedAt: number;
};

export const EMPTY_KNOWN_WORDS: KnownWordsSnapshot = {
  seen: new Set(),
  mature: new Set(),
  due: new Set(),
  leeches: new Map(),
  fetchedAt: 0,
};

const ENTITIES: [RegExp, string][] = [
  [/&lt;/gu, "<"],
  [/&gt;/gu, ">"],
  [/&quot;/gu, '"'],
  [/&#39;/gu, "'"],
  [/&nbsp;/gu, " "],
  // Last, so an escaped "&amp;lt;" does not turn into a tag on the way back.
  [/&amp;/gu, "&"],
];

/** Turns a stored field back into plain text for our own UI. */
function decodeFieldText(value: string): string {
  let text = value.replaceAll(/<[^>]*>/gu, "");
  for (const [pattern, replacement] of ENTITIES) {
    text = text.replaceAll(pattern, replacement);
  }
  return text.replaceAll(/\s+/gu, " ").trim();
}

export class KnownWordsIndex {
  private snapshot: KnownWordsSnapshot = EMPTY_KNOWN_WORDS;
  private inFlight: Promise<KnownWordsSnapshot> | null = null;

  get isLoaded(): boolean {
    return this.snapshot.seen.size > 0;
  }

  get size(): number {
    return this.snapshot.seen.size;
  }

  /**
   * Whether the word should be treated as known.
   *
   * Variants are consulted so an inflected form on screen matches the base form
   * on the card — the same deliberately loose matching the concordance uses,
   * and for the same reason: a missed match here just means one extra
   * highlight, which is far cheaper than a wrong one.
   */
  isKnown(surface: string, requireMature = false): boolean {
    return this.matches(
      surface,
      requireMature ? this.snapshot.mature : this.snapshot.seen,
    );
  }

  /** Whether Anki would put this word in today's review queue. */
  isDue(surface: string): boolean {
    return this.matches(surface, this.snapshot.due);
  }

  get dueCount(): number {
    return this.snapshot.due.size;
  }

  /** Whether the deck has given up on this word. */
  isLeech(surface: string): boolean {
    if (!this.snapshot.leeches.size) return false;

    const key = toWordKey(surface);
    if (!key) return false;
    if (this.snapshot.leeches.has(key)) return true;

    return wordKeyVariants(key).some((variant) =>
      this.snapshot.leeches.has(variant),
    );
  }

  /** Translation stored on the leech note, for a word seen on screen. */
  leechTranslation(surface: string): string {
    const key = toWordKey(surface);
    if (!key) return "";

    const direct = this.snapshot.leeches.get(key);
    if (direct !== undefined) return direct;

    for (const variant of wordKeyVariants(key)) {
      const found = this.snapshot.leeches.get(variant);
      if (found !== undefined) return found;
    }

    return "";
  }

  get leechCount(): number {
    return this.snapshot.leeches.size;
  }

  private matches(surface: string, set: ReadonlySet<string>): boolean {
    if (!set.size) return false;

    const key = toWordKey(surface);
    if (!key) return false;
    if (set.has(key)) return true;

    return wordKeyVariants(key).some((variant) => set.has(variant));
  }

  /** Fetches the collection's words, reusing a recent result. */
  async load(
    client: AnkiConnectClient,
    options: { force?: boolean } = {},
  ): Promise<KnownWordsSnapshot> {
    const fresh = Date.now() - this.snapshot.fetchedAt < CACHE_TTL_MS;
    if (!options.force && fresh && this.snapshot.seen.size) {
      return this.snapshot;
    }

    // Concurrent callers (track change plus a settings toggle) share one fetch.
    this.inFlight ??= this.fetch(client).finally(() => {
      this.inFlight = null;
    });

    return this.inFlight;
  }

  private async fetch(
    client: AnkiConnectClient,
  ): Promise<KnownWordsSnapshot> {
    try {
      const noteIds = await client.invoke("findNotes", {
        query: `"note:${LINGUA_MODEL_NAME}"`,
      });

      if (!noteIds.length) {
        this.snapshot = {
          seen: new Set(),
          mature: new Set(),
          due: new Set(),
          leeches: new Map(),
          fetchedAt: Date.now(),
        };
        return this.snapshot;
      }

      const notes = await client.invoke("notesInfo", { notes: noteIds });

      const entries: KnownWordEntry[] = [];
      const cardIds: number[] = [];
      const cardOwner = new Map<number, string>();
      // Read from the notes we are already fetching rather than from a second
      // `tag:leech` search: the tag is right there on the note, and so is the
      // translation the rescue panel needs.
      const leeches = new Map<string, string>();

      for (const note of notes) {
        const key = toWordKey(note.fields.Key?.value ?? "");
        if (!key) continue;

        entries.push({ key, interval: 0, reps: 0 });
        for (const cardId of note.cards) {
          cardIds.push(cardId);
          cardOwner.set(cardId, key);
        }

        if (note.tags.includes(LEECH_TAG)) {
          leeches.set(
            key,
            decodeFieldText(note.fields.WordTranslation?.value ?? ""),
          );
        }
      }

      const seen = new Set(entries.map((entry) => entry.key));
      const mature = new Set<string>();

      // Card scheduling lives on the cards, not the notes, so maturity needs a
      // second call. It is worth it: without it a word mined a minute ago would
      // immediately stop being highlighted.
      if (cardIds.length) {
        const cards = await client.invoke("cardsInfo", { cards: cardIds });
        for (const card of cards) {
          const key = cardOwner.get(card.cardId);
          if (!key) continue;
          if (card.interval >= MATURE_INTERVAL_DAYS) {
            mature.add(key);
          }
        }
      }

      // Anki's own search decides what is due. Card `due` is a day number
      // counted from the collection's creation, so working out "today" on our
      // side would mean reimplementing the scheduler's calendar — and getting
      // it subtly wrong around rollover hours.
      const due = new Set<string>();
      try {
        const dueNoteIds = await client.invoke("findNotes", {
          query: `"note:${LINGUA_MODEL_NAME}" is:due`,
        });

        if (dueNoteIds.length) {
          const dueNotes = await client.invoke("notesInfo", {
            notes: dueNoteIds,
          });
          for (const note of dueNotes) {
            const key = toWordKey(note.fields.Key?.value ?? "");
            if (key) due.add(key);
          }
        }
      } catch (error) {
        // A missing due list only costs the highlight, not the rest.
        debug.warn("[lingua] failed to load due words", error);
      }

      this.snapshot = { seen, mature, due, leeches, fetchedAt: Date.now() };
      debug.log("[lingua] known words loaded", {
        seen: seen.size,
        mature: mature.size,
        due: due.size,
        leeches: leeches.size,
      });

      return this.snapshot;
    } catch (error) {
      debug.warn("[lingua] failed to load known words", error);
      // Keep whatever we had: a failed refresh should not un-grey the video.
      return this.snapshot;
    }
  }

  clear(): void {
    this.snapshot = EMPTY_KNOWN_WORDS;
  }
}
