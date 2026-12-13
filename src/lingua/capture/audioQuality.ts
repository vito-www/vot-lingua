export type AudioQuality = {
  state: "ok" | "quiet" | "silent";
  peak: number;
  rms: number;
  message: string;
};

/** Check actual PCM, not the WAV file's size or the media player's readiness. */
export function assessAudio(
  samples: ArrayLike<number>,
  scale = 1,
): AudioQuality {
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i] / scale;
    if (!Number.isFinite(sample)) throw new Error("Повреждённые аудиоданные");
    peak = Math.max(peak, Math.abs(sample));
    sum += sample * sample;
  }
  const rms = samples.length ? Math.sqrt(sum / samples.length) : 0;
  const state = peak <= 0.0001 ? "silent" : rms < 0.003 ? "quiet" : "ok";
  return {
    state,
    peak,
    rms,
    message:
      state === "silent"
        ? "Звук отсутствует. Запишите фрагмент ещё раз."
        : state === "quiet"
          ? "Звук очень тихий. Прослушайте запись или запишите её ещё раз."
          : "Звук записан. Прослушайте реплику перед отправкой.",
  };
}

/** Peak envelope preserves even a brief consonant when a clip is drawn at low resolution. */
export function waveformPeaks(
  samples: ArrayLike<number>,
  columns: number,
): number[] {
  const count = Math.min(samples.length, Math.max(1, Math.floor(columns)));
  if (!samples.length) return [];
  const peaks: number[] = [];
  for (let column = 0; column < count; column++) {
    let peak = 0;
    const from = Math.floor((column * samples.length) / count);
    const to = Math.floor(((column + 1) * samples.length) / count);
    for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(samples[i]));
    peaks.push(peak);
  }
  return peaks;
}
