import type { SubtitleLine } from "../../types/subtitles";
import { detectGrammar } from "../grammar";
import {
  classifyFunctionWord,
  FUNCTION_CLASS_LABELS_RU,
  hasFunctionWordSupport,
} from "../text/functionWords";
import { splitWordSpans, wordKeyVariants } from "../text/wordKey";

/**
 * Rebuilding a line you have just heard.
 *
 * Between recognising a word and producing a whole phrase there is a step the
 * deck cannot train: assembly. You know every word in the sentence and still
 * write "it depends of the weather" — because the failure is not vocabulary,
 * it is the glue, and the glue is never the thing you looked up.
 *
 * So the content words are handed over and the glue is taken away: articles,
 * prepositions, auxiliaries. You listen to the line, rebuild it, and the answer
 * is compared against what was actually said — character for character, with no
 * model in the loop, because the original *is* the correct answer and nothing
 * needs to be judged.
 *
 * Deliberately not an Anki card. Assembly needs volume now, not intervals
 * later, and a fourth card per note would double the daily review load to train
 * a skill that spacing does not help.
 */

export type ReconstructionItem = {
  lineIndex: number;
  /** The line as it is said, with whitespace collapsed. */
  original: string;
  startMs: number;
  durationMs: number;
  /** Content words, in a fixed order that gives nothing away. */
  chips: string[];
  /** How many words were withheld. */
  hiddenCount: number;
};

export type ReconstructionLoss = {
  kind: "missing" | "extra" | "form" | "order" | "construction";
  /** What sort of thing was lost, in the learner's language. */
  label: string;
  /** The word or the construction itself. */
  text: string;
  /** What was written instead, for a wrong form. */
  instead?: string;
  /** One-line rule, for a construction. */
  hint?: string;
};

export type ReconstructionCheck = {
  exact: boolean;
  /** Ordered word matches relative to the longer sequence, 0..1. */
  score: number;
  losses: ReconstructionLoss[];
  /** Original words, each marked with whether the answer kept it. */
  tokens: { text: string; kept: boolean }[];
};

export type ReconstructionOptions = {
  lang: string;
  /** Unknown words per line, when the collection has been read. */
  unknownCountFor?: (lineIndex: number) => number;
  /** Lines with more unknown words than this are skipped. */
  maxUnknown?: number;
  minWords?: number;
  maxWords?: number;
  limit?: number;
};

/**
 * Shorter lines have no structure to rebuild ("Yeah, right"), and longer ones
 * turn the exercise into a memory test — which is a different skill and a much
 * more annoying one.
 */
const DEFAULT_MIN_WORDS = 4;
const DEFAULT_MAX_WORDS = 14;
const DEFAULT_LIMIT = 12;

type Token = { text: string; key: string };

function tokenize(text: string): Token[] {
  return splitWordSpans(text).map((span) => ({
    text: span.text,
    key: span.key,
  }));
}

function normalizeLine(text: string): string {
  return text.replaceAll(/\s+/gu, " ").trim();
}

/**
 * Picks the lines worth rebuilding.
 *
 * A line with an unknown word in it is still fair game — the word is handed
 * over as a chip, so the exercise stays about assembly — but a line that is
 * mostly unknown is not: you cannot rebuild what you never parsed.
 */
export function buildReconstructionItems(
  lines: readonly SubtitleLine[],
  options: ReconstructionOptions,
): ReconstructionItem[] {
  if (!hasFunctionWordSupport(options.lang)) return [];

  const minWords = options.minWords ?? DEFAULT_MIN_WORDS;
  const maxWords = options.maxWords ?? DEFAULT_MAX_WORDS;
  const maxUnknown = options.maxUnknown ?? 1;
  const limit = options.limit ?? DEFAULT_LIMIT;

  const candidates: ReconstructionItem[] = [];

  for (const [lineIndex, line] of lines.entries()) {
    if (options.unknownCountFor) {
      if (options.unknownCountFor(lineIndex) > maxUnknown) continue;
    }

    const original = normalizeLine(line.text ?? "");
    if (!original) continue;

    const tokens = tokenize(original);
    if (tokens.length < minWords || tokens.length > maxWords) continue;

    const chips: string[] = [];
    let hiddenCount = 0;

    for (const token of tokens) {
      if (classifyFunctionWord(token.key, options.lang)) {
        hiddenCount += 1;
        continue;
      }
      chips.push(token.text);
    }

    // Nothing withheld is not an exercise, and two chips is not a sentence.
    if (!hiddenCount || chips.length < 2) continue;

    // Alphabetical rather than as-spoken: word order is half of what is being
    // rebuilt, and leaving the chips in place would hand it over.
    chips.sort((left, right) =>
      left.toLocaleLowerCase().localeCompare(right.toLocaleLowerCase()),
    );

    candidates.push({
      lineIndex,
      original,
      startMs: line.startMs,
      durationMs: line.durationMs,
      chips,
      hiddenCount,
    });
  }

  if (candidates.length <= limit) return candidates;

  // Spread across the video instead of taking the first dozen: otherwise every
  // session drills the opening titles.
  const step = candidates.length / limit;
  const picked: ReconstructionItem[] = [];
  for (let index = 0; index < limit; index += 1) {
    picked.push(candidates[Math.floor(index * step)]);
  }

  return picked;
}

type DiffOp =
  | { kind: "keep"; original: number; answer: number }
  | { kind: "missing"; original: number }
  | { kind: "extra"; answer: number };

/**
 * Longest common subsequence over word keys.
 *
 * A positional comparison would report a whole sentence as wrong for one
 * inserted article; the subsequence keeps everything that survived and names
 * only what actually moved. Lines are a dozen words, so the quadratic table
 * costs nothing.
 */
export function diffTokens(original: string[], answer: string[]): DiffOp[] {
  const rows = original.length;
  const columns = answer.length;

  const table: number[][] = Array.from({ length: rows + 1 }, () =>
    new Array<number>(columns + 1).fill(0),
  );

  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = columns - 1; j >= 0; j -= 1) {
      table[i][j] =
        original[i] === answer[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;

  while (i < rows && j < columns) {
    if (original[i] === answer[j]) {
      ops.push({ kind: "keep", original: i, answer: j });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      ops.push({ kind: "missing", original: i });
      i += 1;
    } else {
      ops.push({ kind: "extra", answer: j });
      j += 1;
    }
  }

  while (i < rows) {
    ops.push({ kind: "missing", original: i });
    i += 1;
  }
  while (j < columns) {
    ops.push({ kind: "extra", answer: j });
    j += 1;
  }

  return ops;
}

/** Whether two keys look like forms of the same word. */
function sharesStem(left: string, right: string): boolean {
  if (left === right) return true;

  const variants = new Set(wordKeyVariants(left));
  return wordKeyVariants(right).some((variant) => variants.has(variant));
}

function describeMissing(token: Token, lang: string): ReconstructionLoss {
  const wordClass = classifyFunctionWord(token.key, lang);

  return {
    kind: "missing",
    label: wordClass ? FUNCTION_CLASS_LABELS_RU[wordClass] : "слово",
    text: token.text,
  };
}

/**
 * Compares an answer against the line that was actually said.
 *
 * Nothing here is graded by a model: the original is the correct answer, and
 * every difference is a fact rather than an opinion. The constructions come
 * from the same rule table the tooltip uses, so a lost Present Perfect is
 * named as one instead of showing up as two missing words.
 */
export function checkReconstruction(
  original: string,
  answer: string,
  lang: string,
): ReconstructionCheck {
  const originalTokens = tokenize(normalizeLine(original));
  const answerTokens = tokenize(normalizeLine(answer));

  const ops = diffTokens(
    originalTokens.map((token) => token.key),
    answerTokens.map((token) => token.key),
  );

  const kept = new Array<boolean>(originalTokens.length).fill(false);
  const missing: number[] = [];
  const extra: number[] = [];

  for (const op of ops) {
    if (op.kind === "keep") {
      kept[op.original] = true;
    } else if (op.kind === "missing") {
      missing.push(op.original);
    } else {
      extra.push(op.answer);
    }
  }

  const losses: ReconstructionLoss[] = [];
  const usedExtra = new Set<number>();

  for (const index of missing) {
    const token = originalTokens[index];

    const moved = extra.find(
      (candidate) =>
        !usedExtra.has(candidate) && token.key === answerTokens[candidate].key,
    );
    if (moved !== undefined) {
      usedExtra.add(moved);
      losses.push({ kind: "order", label: "порядок слов", text: token.text });
      continue;
    }

    // Pair related forms into a single correction after checking word order.
    const pairedAt = extra.find(
      (candidate) =>
        !usedExtra.has(candidate) &&
        sharesStem(token.key, answerTokens[candidate].key),
    );

    if (pairedAt !== undefined) {
      usedExtra.add(pairedAt);
      losses.push({
        kind: "form",
        label: "форма слова",
        text: token.text,
        instead: answerTokens[pairedAt].text,
      });
      continue;
    }

    losses.push(describeMissing(token, lang));
  }

  for (const index of extra) {
    if (usedExtra.has(index)) continue;
    losses.push({
      kind: "extra",
      label: "лишнее слово",
      text: answerTokens[index].text,
    });
  }

  const answerConstructions = new Set(
    detectGrammar(answer, lang).map((match) => match.patternId),
  );

  for (const match of detectGrammar(original, lang)) {
    if (answerConstructions.has(match.patternId)) continue;
    losses.push({
      kind: "construction",
      label: "конструкция",
      text: match.title,
      hint: match.rule,
    });
  }

  const keptCount = kept.filter(Boolean).length;
  const exact =
    originalTokens.length === answerTokens.length &&
    originalTokens.every(
      (token, index) => token.key === answerTokens[index].key,
    );

  return {
    exact,
    score: keptCount / Math.max(originalTokens.length, answerTokens.length, 1),
    losses,
    tokens: originalTokens.map((token, index) => ({
      text: token.text,
      kept: kept[index],
    })),
  };
}
