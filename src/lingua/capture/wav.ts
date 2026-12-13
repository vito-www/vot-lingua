/**
 * Minimal PCM → WAV encoder.
 *
 * Anki plays whatever mpv/mplayer handles, and WAV keeps the capture path free
 * of any encoder dependency. To keep `collection.media` from ballooning we
 * downmix to mono and resample to a speech-friendly rate before writing, which
 * turns a 5-second clip into roughly 150 KB instead of 1 MB.
 */

export const DEFAULT_CLIP_SAMPLE_RATE = 24_000;

/** Linear resampler. Speech clips do not justify a windowed-sinc filter. */
export function resampleMono(
  input: Float32Array,
  inputRate: number,
  outputRate: number,
): Float32Array {
  if (inputRate === outputRate || input.length === 0) {
    return input;
  }

  const ratio = inputRate / outputRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const position = i * ratio;
    const left = Math.floor(position);
    const right = Math.min(left + 1, input.length - 1);
    const fraction = position - left;
    output[i] = input[left] * (1 - fraction) + input[right] * fraction;
  }

  return output;
}

/**
 * Fades the first and last few milliseconds so a clip cut mid-waveform does not
 * start and end with an audible click.
 */
export function applyEdgeFade(samples: Float32Array, sampleRate: number): void {
  const fadeSamples = Math.min(
    Math.floor(sampleRate * 0.008),
    Math.floor(samples.length / 2),
  );
  if (fadeSamples <= 0) return;

  for (let i = 0; i < fadeSamples; i += 1) {
    const gain = i / fadeSamples;
    samples[i] *= gain;
    samples[samples.length - 1 - i] *= gain;
  }
}

/** Normalizes quiet dialogue up to a comfortable level, without clipping. */
export function normalizePeak(samples: Float32Array, target = 0.89): void {
  let peak = 0;
  for (const sample of samples) {
    const magnitude = Math.abs(sample);
    if (magnitude > peak) peak = magnitude;
  }

  if (peak <= 1e-4 || peak >= target) return;

  const gain = target / peak;
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] *= gain;
  }
}

export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // format: PCM
  view.setUint16(22, 1, true); // channels: mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (const sample of samples) {
    const clamped = Math.max(-1, Math.min(1, sample));
    // Asymmetric scaling keeps -1.0 representable without wrapping to +32767.
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

/** Full pipeline: raw capture → tidy, small, mono WAV. */
export function buildClipWav(
  samples: Float32Array,
  inputRate: number,
  outputRate = DEFAULT_CLIP_SAMPLE_RATE,
): Blob {
  const resampled = resampleMono(samples, inputRate, outputRate);
  // resampleMono may hand back the input array untouched; never mutate it.
  const clip = resampled === samples ? Float32Array.from(samples) : resampled;

  normalizePeak(clip);
  applyEdgeFade(clip, outputRate);

  return encodeWav(clip, outputRate);
}
