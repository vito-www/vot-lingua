/**
 * Telling a name from a word.
 *
 * A deck that collects "Helium", "Florp" and "Jax" is collecting the cast of
 * one video. They will never be needed, they cannot be looked up, and they will
 * keep surfacing in reviews for years — the worst kind of card, because it
 * costs exactly as much as a useful one.
 *
 * The signal is position, not shape: a capital letter means nothing at the
 * start of a sentence and quite a lot in the middle of one. That is all this
 * checks, which is why it only ever *asks* rather than refusing — "iPhone" and
 * "Chrome" are names a learner may well want, and English writes "I" mid
 * sentence too.
 */

/** Sentence enders, after which a capital says nothing about the word. */
const SENTENCE_END = new Set([".", "!", "?", "…", ":", ";", "\n", "\r"]);

/** Openers that also make the next word sentence-initial. */
const OPENERS = new Set(['"', "'", "«", "(", "[", "—", "–", "-", "“", "‘"]);

/**
 * Languages where capitalisation does not single out a name.
 *
 * German capitalises every noun, so the whole test collapses there: it would
 * flag half the vocabulary in the language.
 */
const CASE_BLIND_LANGUAGES = new Set(["de"]);

function startsUpperCase(word: string): boolean {
  const first = word[0] ?? "";
  return (
    first !== first.toLocaleLowerCase() && first === first.toLocaleUpperCase()
  );
}

/**
 * Whether the capital letter is explained by the word starting the sentence.
 * Walks back over quotes and brackets, which open a sentence without being one.
 */
function isSentenceInitial(sentence: string, start: number): boolean {
  for (let index = start - 1; index >= 0; index -= 1) {
    const character = sentence[index];

    if (character === " " || character === "\t" || OPENERS.has(character)) {
      continue;
    }

    return SENTENCE_END.has(character);
  }

  // Nothing but space before it: this is the first word of the line.
  return true;
}

export function isLikelyProperNoun(
  word: string,
  sentence: string,
  start: number,
  lang: string,
): boolean {
  const primary = lang.toLowerCase().split(/[-_]/u)[0];
  if (CASE_BLIND_LANGUAGES.has(primary)) return false;

  const trimmed = word.trim();
  if (trimmed.length < 2) return false;
  if (!startsUpperCase(trimmed)) return false;

  // All caps is an acronym or shouting, and "CPU" is ordinary vocabulary.
  if (trimmed === trimmed.toLocaleUpperCase()) return false;

  // "I" and "I'm" are capitalised everywhere in English and are not names.
  if (/^i(?:'|$)/u.test(trimmed.toLocaleLowerCase()) && primary === "en") {
    return false;
  }

  if (start < 0 || start >= sentence.length) return false;

  return !isSentenceInitial(sentence, start);
}
