/**
 * Word normalization shared by the tooltip, the concordance index and the
 * known-words set. All three must agree on what "the same word" means, so the
 * rules live in exactly one place.
 *
 * This is deliberately not a lemmatizer: shipping morphology tables for every
 * language VOT supports is not worth the bundle. Instead `toWordKey` gives a
 * strict normalized form, and `wordKeyVariants` produces a handful of cheap
 * base-form candidates used only to *widen* lookups (known words, concordance),
 * never to claim two words are definitely identical.
 */

const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const WORD_LIKE = /[\p{L}\p{N}]/u;

/** Apostrophe variants that appear inside words (don't, l'eau, о'кей). */
const INNER_APOSTROPHES = /[’ʼ՚]/gu;

/**
 * Normalizes a surface form into a comparison key: NFC, lower case, no edge
 * punctuation, curly apostrophes folded to ASCII. Returns "" for tokens that
 * hold no letters or digits at all.
 */
export function toWordKey(surface: string): string {
  if (!surface) return "";

  const normalized = surface
    .normalize("NFC")
    .replaceAll(INNER_APOSTROPHES, "'")
    .replaceAll(EDGE_PUNCTUATION, "")
    .toLocaleLowerCase();

  return WORD_LIKE.test(normalized) ? normalized : "";
}

export function isWordLikeText(surface: string): boolean {
  return WORD_LIKE.test(surface);
}

/** Suffix strippers, longest first so "-ies" wins over "-s". */
const LATIN_SUFFIX_RULES: { suffix: string; replacements: string[] }[] = [
  { suffix: "'s", replacements: [""] },
  { suffix: "ies", replacements: ["y"] },
  { suffix: "ied", replacements: ["y"] },
  { suffix: "ing", replacements: ["", "e"] },
  { suffix: "est", replacements: ["", "e"] },
  { suffix: "ers", replacements: ["", "e"] },
  { suffix: "es", replacements: [""] },
  { suffix: "ed", replacements: ["", "e"] },
  { suffix: "er", replacements: ["", "e"] },
  { suffix: "ly", replacements: [""] },
  { suffix: "s", replacements: [""] },
];

/** Cyrillic inflections are far richer; only the safest endings are trimmed. */
const CYRILLIC_SUFFIXES = [
  "ами",
  "ями",
  "ого",
  "ему",
  "ыми",
  "ими",
  "ах",
  "ях",
  "ов",
  "ев",
  "ам",
  "ям",
  "ой",
  "ей",
  "ом",
  "ем",
  "ые",
  "ие",
  "ый",
  "ий",
  "ая",
  "яя",
  "ую",
  "юю",
  "а",
  "я",
  "о",
  "е",
  "у",
  "ю",
  "ы",
  "и",
  "ь",
];

const CYRILLIC = /^[\p{Script=Cyrillic}']+$/u;
const LATIN = /^[\p{Script=Latin}']+$/u;

/** Minimum length a stripped stem must keep to stay meaningful. */
const MIN_STEM_LENGTH = 3;

/**
 * Returns the key itself plus plausible base forms, most confident first.
 * Callers treat the extra entries as hints, not equalities.
 */
export function wordKeyVariants(key: string): string[] {
  if (!key) return [];

  const variants = new Set<string>([key]);

  if (LATIN.test(key)) {
    for (const rule of LATIN_SUFFIX_RULES) {
      if (!key.endsWith(rule.suffix)) continue;
      const stem = key.slice(0, -rule.suffix.length);
      if (stem.length < MIN_STEM_LENGTH) continue;
      for (const replacement of rule.replacements) {
        variants.add(stem + replacement);
      }
      break;
    }
  } else if (CYRILLIC.test(key)) {
    for (const suffix of CYRILLIC_SUFFIXES) {
      if (!key.endsWith(suffix)) continue;
      const stem = key.slice(0, -suffix.length);
      if (stem.length < MIN_STEM_LENGTH) continue;
      variants.add(stem);
      break;
    }
  }

  return [...variants];
}

/**
 * Splits a plain string into word spans. Used for text that arrives without
 * VOT's token timing (translated lines, .apkg re-import, pasted sentences).
 */
export type WordSpan = {
  text: string;
  key: string;
  start: number;
  end: number;
};

const WORD_SPLITTER = /[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu;

export function splitWordSpans(text: string): WordSpan[] {
  const spans: WordSpan[] = [];

  for (const match of text.matchAll(WORD_SPLITTER)) {
    const index = match.index ?? 0;
    const surface = match[0];
    const key = toWordKey(surface);
    if (!key) continue;

    spans.push({
      text: surface,
      key,
      start: index,
      end: index + surface.length,
    });
  }

  return spans;
}
