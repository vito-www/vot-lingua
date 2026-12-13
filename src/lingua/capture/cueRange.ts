import type { SubtitleLine } from "../../types/subtitles";
import type { RecordingDraft } from "./drafts";

export type DraftCueRange = {
  lines: { text: string; startMs: number; durationMs: number }[];
  first: number;
  last: number;
};

/** Active cue wins; otherwise take the most recently finished cue, never a future one. */
export function captureCueIndex(
  lines: readonly Pick<SubtitleLine, "startMs" | "durationMs">[],
  timeMs: number,
): number {
  if (!Number.isFinite(timeMs)) return -1;
  let previous = -1;
  let previousEnd = -Infinity;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const end = line.startMs + Math.max(0, line.durationMs);
    if (line.startMs <= timeMs && timeMs < end) return i;
    if (end <= timeMs && end >= previousEnd) {
      previous = i;
      previousEnd = end;
    }
  }
  return previous;
}

export function snapshotCueRange(
  lines: readonly SubtitleLine[],
  startMs: number,
  endMs: number,
): DraftCueRange | undefined {
  const first = lines.findIndex(
    (line) => line.startMs + line.durationMs > startMs && line.startMs < endMs,
  );
  if (first < 0) return undefined;
  let last = first;
  while (last + 1 < lines.length && lines[last + 1].startMs < endMs) last++;
  let from = first,
    to = last + 1;
  while (from > 0 && endMs - lines[from - 1].startMs <= 120000) from--;
  while (
    to < lines.length &&
    lines[to].startMs + lines[to].durationMs - startMs <= 120000
  )
    to++;
  return {
    lines: lines
      .slice(from, to)
      .map(({ text, startMs, durationMs }) => ({ text, startMs, durationMs })),
    first: first - from,
    last: last - from,
  };
}

/** Returns a new draft; failed audio expansion must never mutate the saved original. */
export function extendCueRange(
  draft: RecordingDraft,
  direction: -1 | 1,
): RecordingDraft {
  const range = draft.cues;
  if (!range)
    throw new Error("Нет соседних реплик: сохраните фразу из субтитров заново");
  const index = direction < 0 ? range.first - 1 : range.last + 1;
  const adjacent = range.lines[index];
  if (!adjacent)
    throw new Error("Соседней реплики нет в сохранённом контексте");
  const first = direction < 0 ? index : range.first;
  const last = direction > 0 ? index : range.last;
  const startMs = range.lines[first].startMs;
  const endMs = Math.max(
    ...range.lines
      .slice(first, last + 1)
      .map((line) => line.startMs + line.durationMs),
  );
  if (endMs - startMs > 120000)
    throw new Error("Объединённый фрагмент не должен превышать 120 секунд");
  const next = structuredClone(draft);
  next.cues = { ...structuredClone(range), first, last };
  const prefix = direction < 0 ? adjacent.text + " " : "";
  next.capture.sentence =
    direction < 0
      ? prefix + draft.capture.sentence
      : draft.capture.sentence + " " + adjacent.text;
  if (next.capture.wordStart >= 0) {
    next.capture.wordStart += prefix.length;
    next.capture.wordEnd += prefix.length;
  }
  if (next.capture.cloze) {
    next.capture.cloze.start += prefix.length;
    next.capture.cloze.end += prefix.length;
  }
  next.capture.sentenceTranslation = "";
  if (next.capture.kind === "sentence")
    next.capture.wordKey = next.capture.sentence.trim();
  next.capture.source = { ...next.capture.source, startMs, endMs };
  next.quietAudioAccepted = false;
  return next;
}
