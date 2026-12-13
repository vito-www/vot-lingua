/**
 * Closed-class words: the glue a sentence is assembled with.
 *
 * Used by the reconstruction drill, which hides exactly these and asks for them
 * back. They are worth separating out because they are where writing at B1
 * fails — not in vocabulary. You know the word "depend"; the thing that goes
 * wrong is "depend **on**".
 *
 * The rule for what may be hidden is deliberately conservative: hide only what
 * is either audible in the line or governed by a word that is still on screen.
 * A learner who is marked wrong for a word nobody could have recovered stops
 * trusting the exercise, and a missed hiding costs nothing at all.
 *
 * That is why negation stays visible even though it is closed-class: "not" and
 * anything with "n't" carry the meaning of the sentence, and a drill that
 * silently flips it is worse than no drill. Pronouns stay visible for the same
 * reason — unstressed "him" and "them" are the hardest things in the line to
 * hear, and getting them wrong says nothing about grammar.
 */

export type FunctionWordClass =
  | "article"
  | "preposition"
  | "auxiliary"
  | "conjunction"
  | "infinitive";

export type FunctionWordPack = {
  lang: string;
  words: ReadonlyMap<string, FunctionWordClass>;
};

const ENGLISH_ARTICLES = ["a", "an", "the"];

const ENGLISH_PREPOSITIONS = [
  "about",
  "above",
  "across",
  "after",
  "against",
  "along",
  "among",
  "around",
  "at",
  "before",
  "behind",
  "below",
  "beneath",
  "beside",
  "between",
  "beyond",
  "by",
  "down",
  "during",
  "except",
  "for",
  "from",
  "in",
  "inside",
  "into",
  "near",
  "of",
  "off",
  "on",
  "onto",
  "out",
  "outside",
  "over",
  "past",
  "since",
  "through",
  "throughout",
  "toward",
  "towards",
  "under",
  "until",
  "up",
  "upon",
  "with",
  "within",
  "without",
];

/**
 * Bare auxiliaries and modals only. Contracted negatives ("isn't", "won't")
 * are absent on purpose: they carry the negation, which is meaning.
 */
const ENGLISH_AUXILIARIES = [
  "am",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "do",
  "does",
  "did",
  "have",
  "has",
  "had",
  "having",
  "will",
  "would",
  "shall",
  "should",
  "can",
  "could",
  "may",
  "might",
  "must",
];

/**
 * Only the semantically empty connectives. "because", "when" and "while" are
 * missing deliberately: swapping one for another changes what the sentence
 * claims, so they are content as far as this drill is concerned.
 */
const ENGLISH_CONJUNCTIONS = ["and", "or", "but", "that", "than", "as", "nor"];

function buildPack(
  lang: string,
  groups: [FunctionWordClass, string[]][],
): FunctionWordPack {
  const words = new Map<string, FunctionWordClass>();
  for (const [wordClass, list] of groups) {
    for (const word of list) {
      words.set(word, wordClass);
    }
  }
  return { lang, words };
}

const ENGLISH_FUNCTION_WORDS = buildPack("en", [
  ["article", ENGLISH_ARTICLES],
  ["preposition", ENGLISH_PREPOSITIONS],
  ["auxiliary", ENGLISH_AUXILIARIES],
  ["conjunction", ENGLISH_CONJUNCTIONS],
  // "to" is both the preposition and the infinitive marker, and the drill has
  // no way to tell them apart. It is named separately so the feedback can stay
  // vague where the truth is vague.
  ["infinitive", ["to"]],
]);

/** One pack per language, exactly like the grammar table. */
const PACKS: FunctionWordPack[] = [ENGLISH_FUNCTION_WORDS];

function packFor(lang: string): FunctionWordPack | undefined {
  const primary = lang.toLowerCase().split(/[-_]/u)[0];
  return PACKS.find((pack) => pack.lang === primary);
}

export function hasFunctionWordSupport(lang: string): boolean {
  return Boolean(packFor(lang));
}

/** The class of a normalized word key, or null when it carries meaning. */
export function classifyFunctionWord(
  key: string,
  lang: string,
): FunctionWordClass | null {
  return packFor(lang)?.words.get(key) ?? null;
}

export const FUNCTION_CLASS_LABELS_RU: Record<FunctionWordClass, string> = {
  article: "артикль",
  preposition: "предлог",
  auxiliary: "вспомогательный глагол",
  conjunction: "союз",
  infinitive: "частица to",
};
