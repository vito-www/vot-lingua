import type { SubtitleLine } from "../../types/subtitles";
import { splitWordSpans } from "../text/wordKey";

/**
 * Finds the lines worth mining.
 *
 * A line where every word but one is already known is the best possible card:
 * the context carries itself, so the single new word has something to attach
 * to. A line with five unknown words teaches nothing — it cannot be understood,
 * only decoded — and a line with none is just review.
 *
 * Counting is by distinct unknown words rather than occurrences: a line that
 * repeats one new word three times is still a one-word line.
 */

export type LineAnalysis = {
  /** Distinct unknown words in the line. */
  unknownCount: number;
  /** Surface form of the first unknown word, for labelling the target. */
  target: string;
  /** Character range of that word, for marking it in place. */
  targetStart: number;
  targetEnd: number;
};

export class TargetLineIndex {
  private readonly analyses: LineAnalysis[];
  readonly targetIndices: number[];

  constructor(
    lines: readonly SubtitleLine[],
    isKnown: (surface: string) => boolean,
  ) {
    this.analyses = [];
    this.targetIndices = [];

    for (const [index, line] of lines.entries()) {
      const seen = new Set<string>();
      let unknownCount = 0;
      let target = "";
      let targetStart = -1;
      let targetEnd = -1;

      for (const span of splitWordSpans(line.text)) {
        if (seen.has(span.key)) continue;
        seen.add(span.key);

        if (isKnown(span.text)) continue;

        unknownCount += 1;
        if (unknownCount === 1) {
          target = span.text;
          targetStart = span.start;
          targetEnd = span.end;
        }
      }

      this.analyses.push({ unknownCount, target, targetStart, targetEnd });

      if (unknownCount === 1) {
        this.targetIndices.push(index);
      }
    }
  }

  get targetCount(): number {
    return this.targetIndices.length;
  }

  analysisFor(index: number): LineAnalysis | undefined {
    return this.analyses[index];
  }

  isTarget(index: number): boolean {
    return this.analyses[index]?.unknownCount === 1;
  }

  /**
   * Index of the next target line in the given direction, or -1.
   * Used to step straight from one mining candidate to the next.
   */
  nextTarget(fromIndex: number, direction: -1 | 1): number {
    if (!this.targetIndices.length) return -1;

    if (direction === 1) {
      for (const index of this.targetIndices) {
        if (index > fromIndex) return index;
      }
      return -1;
    }

    for (let i = this.targetIndices.length - 1; i >= 0; i -= 1) {
      if (this.targetIndices[i] < fromIndex) return this.targetIndices[i];
    }
    return -1;
  }
}
