import type { SubtitleLine } from "../../types/subtitles";
import type { LinguaContext } from "../types";
import { splitWordSpans, toWordKey, wordKeyVariants } from "../text/wordKey";

/**
 * A per-video word index. Built once per subtitle track, it answers two
 * questions cheaply: "where else does this word appear?" (the contexts panel
 * and the Contexts field on a card) and "how much of this video do I already
 * know?" (the coverage readout).
 */

export type ConcordanceOccurrence = {
  lineIndex: number;
  /** Surface form exactly as it appears on screen. */
  surface: string;
  startMs: number;
  durationMs: number;
  matchStart: number;
  matchEnd: number;
};

export type ConcordanceIndex = {
  /** Exact normalized key → every occurrence, in playback order. */
  occurrences: ReadonlyMap<string, ConcordanceOccurrence[]>;
  lines: readonly SubtitleLine[];
  /** Total word-like tokens, including repeats. */
  totalWords: number;
  /** Distinct normalized keys. */
  uniqueWords: number;
};

export const EMPTY_CONCORDANCE: ConcordanceIndex = {
  occurrences: new Map(),
  lines: [],
  totalWords: 0,
  uniqueWords: 0,
};

export function buildConcordance(
  lines: readonly SubtitleLine[],
): ConcordanceIndex {
  const occurrences = new Map<string, ConcordanceOccurrence[]>();
  let totalWords = 0;

  for (const [lineIndex, line] of lines.entries()) {
    const text = line.text;
    if (!text) continue;

    for (const span of splitWordSpans(text)) {
      totalWords += 1;

      const entry: ConcordanceOccurrence = {
        lineIndex,
        surface: span.text,
        startMs: line.startMs,
        durationMs: line.durationMs,
        matchStart: span.start,
        matchEnd: span.end,
      };

      const bucket = occurrences.get(span.key);
      if (bucket) {
        bucket.push(entry);
      } else {
        occurrences.set(span.key, [entry]);
      }
    }
  }

  return {
    occurrences,
    lines,
    totalWords,
    uniqueWords: occurrences.size,
  };
}

export type FindContextsOptions = {
  /** Cap on returned contexts; the card stays readable. */
  limit?: number;
  /** Occurrence to leave out — the one the user is looking at right now. */
  excludeLineIndex?: number;
  /**
   * Widen the search with cheap base-form candidates when the exact key has
   * too few hits. Off by default for the card field, on for the panel.
   */
  includeVariants?: boolean;
  /** Resolves the translated line, when a translated track is loaded. */
  translationFor?: (lineIndex: number) => string | undefined;
};

/**
 * Collects other places the word shows up. Exact matches always come first;
 * variant matches only fill the remaining slots, so a card never leads with a
 * guess from the crude stemmer.
 */
export function findContexts(
  index: ConcordanceIndex,
  word: string,
  options: FindContextsOptions = {},
): LinguaContext[] {
  const key = toWordKey(word);
  if (!key) return [];

  const limit = options.limit ?? 5;
  if (limit <= 0) return [];

  const seenLines = new Set<number>();
  if (options.excludeLineIndex !== undefined) {
    seenLines.add(options.excludeLineIndex);
  }

  const collected: LinguaContext[] = [];

  const take = (bucket: ConcordanceOccurrence[] | undefined) => {
    if (!bucket) return;

    for (const occurrence of bucket) {
      if (collected.length >= limit) return;
      if (seenLines.has(occurrence.lineIndex)) continue;
      seenLines.add(occurrence.lineIndex);

      const line = index.lines[occurrence.lineIndex];
      if (!line) continue;

      collected.push({
        text: line.text,
        translation: options.translationFor?.(occurrence.lineIndex),
        startMs: occurrence.startMs,
        durationMs: occurrence.durationMs,
        matchStart: occurrence.matchStart,
        matchEnd: occurrence.matchEnd,
      });
    }
  };

  take(index.occurrences.get(key));

  if (collected.length < limit && options.includeVariants) {
    for (const variant of wordKeyVariants(key)) {
      if (variant === key) continue;
      if (collected.length >= limit) break;
      take(index.occurrences.get(variant));
    }
  }

  return collected;
}

export type CoverageStats = {
  totalWords: number;
  uniqueWords: number;
  knownUnique: number;
  knownTotal: number;
  /** Share of running words already known, 0..1. */
  coverage: number;
};

/**
 * Coverage over running words rather than distinct ones: knowing "the" matters
 * far more for comprehension than knowing one rare noun, and the running-word
 * number is the one that predicts whether a video is watchable.
 */
export function computeCoverage(
  index: ConcordanceIndex,
  isKnown: (key: string) => boolean,
): CoverageStats {
  let knownUnique = 0;
  let knownTotal = 0;

  for (const [key, bucket] of index.occurrences) {
    if (!isKnown(key)) continue;
    knownUnique += 1;
    knownTotal += bucket.length;
  }

  return {
    totalWords: index.totalWords,
    uniqueWords: index.uniqueWords,
    knownUnique,
    knownTotal,
    coverage: index.totalWords ? knownTotal / index.totalWords : 0,
  };
}
