/**
 * Grammar constructions detected in a line.
 *
 * Detection is deterministic on purpose. Asking a language model "what grammar
 * is this" produces confident, fluent, and regularly wrong answers — and a
 * false rule is worse than no rule at all: a mistranslated word gets corrected
 * by the next context, an invented tense becomes the foundation someone builds
 * on for years.
 *
 * So the split is: a rule table decides *what* the construction is, and the
 * model is only ever asked *why it is used here*, which is a question about one
 * sentence rather than about the language.
 */

export type GrammarMatch = {
  patternId: string;
  /** Name shown on the chip, in the learner's language. */
  title: string;
  /** One-line rule, short enough to read mid-video. */
  rule: string;
  /** Character range of the construction inside the line. */
  start: number;
  end: number;
  /** The matched text, kept for the card's key and for highlighting. */
  text: string;
};

export type GrammarPattern = {
  id: string;
  title: string;
  rule: string;
  /**
   * Ordering for when several patterns hit the same span. Higher wins, so
   * "past perfect" beats the plain "past participle" that is part of it.
   */
  priority: number;
  find: (text: string) => { start: number; end: number } | null;
};

export type GrammarLanguagePack = {
  /** Primary subtag, e.g. "en". */
  lang: string;
  patterns: GrammarPattern[];
};
