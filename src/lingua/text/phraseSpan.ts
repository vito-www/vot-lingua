import { splitWordSpans, toWordKey, wordKeyVariants } from "./wordKey";

/**
 * Locates the multiword unit the model proposed inside the sentence it came
 * from.
 *
 * The model is allowed to *propose* a unit ("get away with", "make out") but
 * never to be believed on its own: it clips boundaries ("get away" for "get
 * away with") and sometimes answers with a bare lemma ("run" for "running
 * late"). Anything we cannot point at in the sentence is refused, because the
 * span is what the UI highlights and what the card bolds — a phrase we cannot
 * locate is worse than just the clicked word.
 *
 * A plain substring test is not enough: "run" occurs inside "running".
 * Matching happens on word spans, anchored at the word the user actually
 * clicked, which also lets the anchor itself be inflected relative to the
 * proposed unit ("got" against "get away with").
 */

export type PhraseSpan = {
  start: number;
  end: number;
  /** The surface text of the span, exactly as it appears in the sentence. */
  text: string;
};

function keysMatch(left: string, right: string): boolean {
  if (left === right) return true;
  return (
    wordKeyVariants(left).includes(right) || wordKeyVariants(right).includes(left)
  );
}

/**
 * @param sentence  The line the word was clicked in.
 * @param unit      The unit the model proposed.
 * @param anchorStart Character offset of the clicked word, when known. Without
 *                    it the first occurrence of `anchorWord` is used.
 * @param anchorWord  The clicked surface form.
 */
export function findPhraseSpan(
  sentence: string,
  unit: string,
  anchorWord: string,
  anchorStart?: number,
): PhraseSpan | null {
  const unitKeys = splitWordSpans(unit).map((span) => span.key);
  if (!unitKeys.length) return null;

  const sentenceSpans = splitWordSpans(sentence);
  if (!sentenceSpans.length) return null;

  const anchorKey = toWordKey(anchorWord);
  const anchorIndex = sentenceSpans.findIndex((span) =>
    anchorStart === undefined
      ? span.key === anchorKey
      : span.start <= anchorStart && anchorStart < span.end,
  );
  if (anchorIndex < 0) return null;

  const length = unitKeys.length;

  // A single-word unit is only accepted when it really is the clicked word;
  // otherwise the model handed back a lemma and we fall back to the surface.
  if (length === 1) {
    if (!keysMatch(unitKeys[0], sentenceSpans[anchorIndex].key)) return null;
    const span = sentenceSpans[anchorIndex];
    return {
      start: span.start,
      end: span.end,
      text: sentence.slice(span.start, span.end),
    };
  }

  // Try every window of the right size that still covers the clicked word,
  // preferring the one where the anchor lines up with a matching unit word.
  for (let offset = 0; offset < length; offset += 1) {
    const start = anchorIndex - offset;
    const end = start + length - 1;
    if (start < 0 || end >= sentenceSpans.length) continue;

    let matches = true;
    for (let i = 0; i < length; i += 1) {
      const sentenceKey = sentenceSpans[start + i].key;
      // The anchor may legitimately differ in form from the proposed unit
      // ("got" vs "get"); every other word must line up.
      if (start + i === anchorIndex) continue;
      if (!keysMatch(unitKeys[i], sentenceKey)) {
        matches = false;
        break;
      }
    }

    if (!matches) continue;

    const from = sentenceSpans[start].start;
    const to = sentenceSpans[end].end;
    return { start: from, end: to, text: sentence.slice(from, to) };
  }

  return null;
}
