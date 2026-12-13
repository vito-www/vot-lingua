import type { LinguaCapture, LinguaMediaBlob } from "../types";
import type { RecordingDraft } from "./drafts";

export const MIN_TRIM_MS = 300;

/** Reads the PCM16 mono WAV produced by buildClipWav, without a browser decoder. */
export function readClipWav(media: LinguaMediaBlob): {
  samples: Int16Array;
  sampleRate: number;
} {
  const binary = atob(media.data);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  if (
    bytes.length < 44 ||
    view.getUint32(0) !== 0x52494646 ||
    view.getUint32(8) !== 0x57415645 ||
    view.getUint16(20, true) !== 1 ||
    view.getUint16(22, true) !== 1 ||
    view.getUint16(34, true) !== 16 ||
    view.getUint32(36) !== 0x64617461
  )
    throw new Error("Неизвестный формат записи");
  const sampleRate = view.getUint32(24, true);
  const size = view.getUint32(40, true);
  if (!sampleRate || size % 2 || size > bytes.length - 44)
    throw new Error("Повреждённый WAV");
  const samples = new Int16Array(size / 2);
  for (let i = 0; i < samples.length; i++)
    samples[i] = view.getInt16(44 + i * 2, true);
  return { samples, sampleRate };
}

export function validateTrim(
  startMs: number,
  endMs: number,
  durationMs: number,
): void {
  if (
    ![startMs, endMs, durationMs].every(Number.isFinite) ||
    startMs < 0 ||
    endMs > durationMs + 0.01 ||
    endMs - startMs < MIN_TRIM_MS
  ) {
    throw new Error("Оставьте не менее 0,3 с внутри записанного фрагмента");
  }
}

/** Crop the original PCM without normalizing it a second time. */
export function trimDraftCapture(
  draft: RecordingDraft,
): LinguaCapture & { audio: LinguaMediaBlob } {
  const original = draft.capture.audio;
  if (!original) throw new Error("В черновике нет звука");
  validateTrim(draft.trimStartMs, draft.trimEndMs, draft.durationMs);
  const { samples, sampleRate } = readClipWav(original);
  validateTrim(
    draft.trimStartMs,
    draft.trimEndMs,
    (samples.length / sampleRate) * 1000,
  );
  const from = Math.round((draft.trimStartMs * sampleRate) / 1000);
  const to = Math.min(
    samples.length,
    Math.round((draft.trimEndMs * sampleRate) / 1000),
  );
  const binary = atob(original.data);
  const buffer = new ArrayBuffer(44 + (to - from) * 2);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < 44; i++) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(buffer);
  view.setUint32(4, buffer.byteLength - 8, true);
  view.setUint32(40, buffer.byteLength - 44, true);
  const fade = Math.min(
    Math.floor(sampleRate * 0.005),
    Math.floor((to - from) / 2),
  );
  for (let i = from; i < to; i++) {
    const edge = Math.min(i - from, to - 1 - i);
    const gain = fade > 0 ? Math.min(1, edge / fade) : 1;
    view.setInt16(44 + (i - from) * 2, Math.round(samples[i] * gain), true);
  }
  let encoded = "";
  for (let i = 0; i < bytes.length; i += 8192)
    encoded += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const source = draft.capture.source;
  const scale = (source.endMs - source.startMs) / draft.durationMs;
  return {
    ...draft.capture,
    wordKey:
      draft.capture.kind === "word"
        ? draft.capture.wordKey
        : draft.capture.sentence.trim(),
    audio: {
      ...original,
      data: btoa(encoded),
      bytes: bytes.length,
      filename: original.filename.replace(
        /\.wav$/i,
        `_${Math.round(draft.trimStartMs)}-${Math.round(draft.trimEndMs)}.wav`,
      ),
    },
    source: {
      ...source,
      startMs: source.startMs + draft.trimStartMs * scale,
      endMs: source.startMs + draft.trimEndMs * scale,
    },
  };
}
