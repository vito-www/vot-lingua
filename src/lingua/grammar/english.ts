import type { GrammarLanguagePack, GrammarPattern } from "./types";

/**
 * English constructions, detected by pattern rather than by a model.
 *
 * The hard part of English is the past participle: regular forms end in -ed,
 * irregular ones simply have to be listed. Without that list "has finished"
 * would be found and "has written" missed, which is exactly backwards — the
 * irregular ones are the ones a learner stumbles on.
 */

const IRREGULAR_PARTICIPLES = [
  "been", "become", "begun", "bought", "broken", "brought", "built", "burnt",
  "caught", "chosen", "come", "cut", "dealt", "done", "drawn", "driven",
  "drunk", "eaten", "fallen", "felt", "fought", "found", "forgotten", "given",
  "gone", "got", "gotten", "grown", "heard", "held", "hidden", "hit", "kept",
  "known", "laid", "led", "left", "lent", "let", "lost", "made", "meant",
  "met", "paid", "put", "read", "ridden", "risen", "run", "said", "seen",
  "sent", "set", "shown", "shut", "slept", "sold", "spent", "spoken", "stood",
  "stolen", "taken", "taught", "thought", "thrown", "told", "understood",
  "woken", "worn", "won", "written",
];

/** Regular `-ed` or any listed irregular form. */
const PARTICIPLE = `(?:${IRREGULAR_PARTICIPLES.join("|")}|\\w+ed)`;

/**
 * Words that routinely sit between the auxiliary and the participle.
 *
 * A closed list alone was too narrow — "is actually first suggested" and "it's
 * also flipped" both slipped through — so any `-ly` adverb is allowed as well.
 * It stays a restricted gap rather than "any two words", because "is a broken
 * window" would otherwise read as a passive.
 */
const ADVERB_GAP = `(?:\\s+(?:\\w+ly|just|already|never|ever|always|still|not|n't|only|even|also|first|then|now|here|there|all|both)){0,2}`;

/**
 * Participle-looking words that are really predicative adjectives.
 *
 * "The window was broken" is a passive; "he was tired" is not, and labelling it
 * one is the kind of confident wrong answer this whole rule table exists to
 * avoid. There is no way to tell them apart by shape, so the common ones are
 * listed out.
 */
const ADJECTIVAL = [
  "tired", "interested", "bored", "worried", "excited", "surprised",
  "confused", "scared", "frightened", "annoyed", "pleased", "satisfied",
  "embarrassed", "married", "involved", "related", "supposed", "based",
  "located", "gone", "done", "finished", "prepared", "determined", "willing",
  "known", "used", "closed", "open", "dressed", "lost",
];

/** A participle that is not one of the adjectives above. */
const PASSIVE_PARTICIPLE = `(?!(?:${ADJECTIVAL.join("|")})\\b)`;

function byRegex(
  id: string,
  title: string,
  rule: string,
  source: string,
  priority: number,
): GrammarPattern {
  // Built once per pattern, not per line: these run over every rendered cue.
  const expression = new RegExp(source, "iu");

  return {
    id,
    title,
    rule,
    priority,
    find(text) {
      const match = expression.exec(text);
      if (!match || match.index === undefined) return null;
      return { start: match.index, end: match.index + match[0].length };
    },
  };
}

export const ENGLISH_GRAMMAR: GrammarLanguagePack = {
  lang: "en",
  patterns: [
    byRegex(
      "en.past-perfect",
      "Past Perfect",
      "had + причастие: действие, случившееся раньше другого прошлого",
      `\\b(?:had|'d)${ADVERB_GAP}\\s+${PARTICIPLE}\\b`,
      90,
    ),
    byRegex(
      "en.present-perfect",
      "Present Perfect",
      "have/has + причастие: прошлое, важное сейчас — без указания когда",
      // `'s` is both "is" and "has", and nothing in the shape tells them apart.
      // It counts as present perfect only before "been", since "is been" does
      // not exist; anywhere else it is left to the passive and continuous rules
      // rather than guessed at.
      `\\b(?:(?:have|has|'ve)${ADVERB_GAP}\\s+${PARTICIPLE}|'s${ADVERB_GAP}\\s+been)\\b`,
      80,
    ),
    byRegex(
      "en.passive",
      "Пассив",
      "be + причастие: важно действие, а не тот, кто его совершил",
      `\\b(?:am|is|are|was|were|be|being|been|'s|'re|'m)${ADVERB_GAP}\\s+${PASSIVE_PARTICIPLE}${PARTICIPLE}\\b`,
      60,
    ),
    byRegex(
      "en.going-to",
      "going to",
      "намерение или то, к чему всё идёт — в отличие от will",
      `\\b(?:am|is|are|'m|'re|'s)${ADVERB_GAP}\\s+going\\s+to\\s+\\w+`,
      85,
    ),
    byRegex(
      "en.continuous",
      "Continuous",
      "be + -ing: действие в процессе, а не вообще",
      `\\b(?:am|is|are|was|were|'m|'re|'s)${ADVERB_GAP}\\s+\\w+ing\\b`,
      50,
    ),
    byRegex(
      "en.second-conditional",
      "Второе условие",
      "if + прошедшее, would + инфинитив: воображаемая ситуация",
      `\\bif\\b[^.!?]{0,60}?\\b(?:would|'d)\\s+\\w+`,
      95,
    ),
    byRegex(
      "en.first-conditional",
      "Первое условие",
      "if + настоящее, will + инфинитив: реальная возможность",
      `\\bif\\b[^.!?]{0,60}?\\b(?:will|'ll)\\s+\\w+`,
      94,
    ),
    byRegex(
      "en.used-to",
      "used to",
      "регулярное действие в прошлом, которого больше нет",
      `\\bused\\s+to\\s+\\w+`,
      88,
    ),
    byRegex(
      "en.causative",
      "Каузатив",
      "have/get + объект + причастие: действие поручено кому-то другому",
      `\\b(?:have|has|had|get|got|getting)\\s+(?:\\w+\\s+){1,3}${PARTICIPLE}\\b`,
      70,
    ),
    byRegex(
      "en.modal",
      "Модальный глагол",
      "отношение говорящего: возможность, совет, необходимость",
      `\\b(?:can|could|should|must|might|may|would|shall|ought\\s+to)\\s+(?:not\\s+|n't\\s+)?\\w+`,
      40,
    ),
    byRegex(
      "en.relative",
      "Придаточное определительное",
      "who/which/that уточняет, о каком именно предмете речь",
      `\\b(?:who|which|whose|whom)\\s+\\w+`,
      30,
    ),
    byRegex(
      "en.comparative",
      "Сравнение",
      "сравнительная или превосходная степень",
      `\\b(?:\\w+er\\s+than|more\\s+\\w+\\s+than|the\\s+\\w+est|the\\s+most\\s+\\w+)\\b`,
      35,
    ),
    byRegex(
      "en.gerund-after-preposition",
      "Герундий после предлога",
      "после предлога глагол всегда принимает форму -ing",
      `\\b(?:about|after|before|without|instead\\s+of|by|for|of|in)\\s+\\w+ing\\b`,
      25,
    ),
    byRegex(
      "en.reported",
      "Косвенная речь",
      "пересказ чужих слов: время обычно сдвигается назад",
      `\\b(?:said|told|asked|explained|mentioned)\\s+(?:\\w+\\s+)?that\\b`,
      45,
    ),
  ],
};
