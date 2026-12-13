import debug from "../../utils/debug";

/**
 * A rolling buffer of the most recent original audio, addressable by *video*
 * time.
 *
 * Why a ring buffer instead of MediaRecorder: mining a line should not require
 * replaying it. The user hears a sentence, presses the hotkey, and the audio is
 * already captured. MediaRecorder would either have to re-play the segment or
 * produce chunks that cannot be cut on an exact boundary.
 *
 * Why video time and not `AudioContext.currentTime`: seeks, pauses and speed
 * changes all break a naive wall-clock mapping. Every processed block records
 * the media element's `currentTime`, so an extraction resolves against what was
 * actually on screen, and a seek simply shows up as a discontinuity that the
 * lookup refuses to interpolate across.
 *
 * ScriptProcessorNode is deprecated but chosen on purpose: an AudioWorklet
 * needs `addModule()` with a blob URL, which strict video-host CSPs block. The
 * per-block work here is a single downmix copy, so main-thread cost is
 * negligible.
 */

const BLOCK_SIZE = 4096;
const DEFAULT_HISTORY_SECONDS = 120;

/** Largest video-time gap between blocks still treated as continuous playback. */
const MAX_CONTINUOUS_GAP_MS = 400;

type TimeMark = {
  /** Absolute count of mono samples written before this block. */
  sample: number;
  /** Media element time at the moment the block was captured, in ms. */
  videoMs: number;
  rate: number;
};

export type AudioTapOptions = {
  audioContext: AudioContext;
  /** Shared media-element source node; see `mediaSourceRegistry`. */
  sourceNode: AudioNode;
  media: HTMLMediaElement;
  historySeconds?: number;
};

export type ExtractedClip = {
  samples: Float32Array;
  sampleRate: number;
  /** Video-time range actually covered, which may be shorter than requested. */
  startMs: number;
  endMs: number;
};

export class AudioRingTap {
  readonly sampleRate: number;

  private readonly audioContext: AudioContext;
  private readonly sourceNode: AudioNode;
  private readonly media: HTMLMediaElement;
  private readonly capacity: number;

  private readonly buffer: Float32Array;
  private readonly marks: TimeMark[] = [];
  private readonly maxMarks: number;

  private processor?: ScriptProcessorNode;
  private sink?: GainNode;
  private writeIndex = 0;
  private totalWritten = 0;
  private running = false;
  private lastVideoMs = -1;
  private lastSignalMs = -Infinity;

  get hasRecentSignal(): boolean {
    return (
      this.running && this.media.currentTime * 1000 - this.lastSignalMs < 3000
    );
  }

  private readonly resetOnSeek = () => this.reset();

  constructor(options: AudioTapOptions) {
    this.audioContext = options.audioContext;
    this.sourceNode = options.sourceNode;
    this.media = options.media;
    this.sampleRate = options.audioContext.sampleRate;

    const historySeconds = options.historySeconds ?? DEFAULT_HISTORY_SECONDS;
    this.capacity = Math.max(1, Math.floor(this.sampleRate * historySeconds));
    this.buffer = new Float32Array(this.capacity);
    this.maxMarks = Math.ceil(this.capacity / BLOCK_SIZE) + 2;
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Seconds of audio currently retained. */
  get bufferedSeconds(): number {
    return Math.min(this.totalWritten, this.capacity) / this.sampleRate;
  }

  start(): boolean {
    if (this.running) return true;

    try {
      this.processor = this.audioContext.createScriptProcessor(
        BLOCK_SIZE,
        2,
        1,
      );
      this.processor.onaudioprocess = this.handleAudioProcess;

      // A ScriptProcessor only fires while it has a path to the destination.
      // The muted gain node provides one without adding a second copy of the
      // audio to what the user hears.
      this.sink = this.audioContext.createGain();
      this.sink.gain.value = 0;

      this.sourceNode.connect(this.processor);
      this.processor.connect(this.sink);
      this.sink.connect(this.audioContext.destination);

      this.running = true;
      this.media.addEventListener("seeking", this.resetOnSeek);
      this.media.addEventListener("emptied", this.resetOnSeek);
      debug.log("[lingua] audio tap started", {
        sampleRate: this.sampleRate,
        historySeconds: this.capacity / this.sampleRate,
      });
      return true;
    } catch (error) {
      debug.warn("[lingua] failed to start audio tap", error);
      this.stop();
      return false;
    }
  }

  stop(): void {
    this.running = false;
    this.media.removeEventListener("seeking", this.resetOnSeek);
    this.media.removeEventListener("emptied", this.resetOnSeek);

    if (this.processor) {
      this.processor.onaudioprocess = null;
      try {
        this.sourceNode.disconnect(this.processor);
      } catch {
        // Already detached — the graph may have been torn down first.
      }
      try {
        this.processor.disconnect();
      } catch {
        // ignore
      }
    }

    if (this.sink) {
      try {
        this.sink.disconnect();
      } catch {
        // ignore
      }
    }

    this.processor = undefined;
    this.sink = undefined;
  }

  /** Drops retained audio, e.g. when the handler switches to another video. */
  reset(): void {
    this.buffer.fill(0);
    this.marks.length = 0;
    this.writeIndex = 0;
    this.totalWritten = 0;
    this.lastVideoMs = -1;
    this.lastSignalMs = -Infinity;
  }

  private handleAudioProcess = (event: AudioProcessingEvent): void => {
    // A connected processor also fires during pauses and buffering. Those
    // silent blocks must not overwrite the phrase waiting in the ring buffer.
    const videoMs = this.media.currentTime * 1000;
    if (
      this.media.paused ||
      this.media.seeking ||
      this.media.readyState < 2 ||
      videoMs === this.lastVideoMs
    )
      return;
    const input = event.inputBuffer;
    const frames = input.length;
    if (!input.numberOfChannels) return;
    this.lastVideoMs = videoMs;

    if (this.marks.length >= this.maxMarks) {
      this.marks.shift();
    }
    this.marks.push({
      sample: this.totalWritten + frames,
      videoMs,
      rate: this.media.playbackRate || 1,
    });

    const channels = input.numberOfChannels;
    const left = input.getChannelData(0);
    const right = channels > 1 ? input.getChannelData(1) : null;

    for (let i = 0; i < frames; i += 1) {
      this.buffer[this.writeIndex] = right
        ? (left[i] + right[i]) * 0.5
        : left[i];
      if (Math.abs(this.buffer[this.writeIndex]) > 0.00001)
        this.lastSignalMs = videoMs;
      this.writeIndex = (this.writeIndex + 1) % this.capacity;
    }

    this.totalWritten += frames;
  };

  /**
   * Maps a video-time position to an absolute sample index, using only the most
   * recent run of continuous playback that covers it. Returns null when the
   * moment was never captured, or when the only marks around it straddle a seek.
   */
  private resolveSample(videoMs: number): number | null {
    // Anchor on the nearest mark rather than on a bracketing pair.
    //
    // Marks are stamped in the audio callback, which runs on the main thread:
    // when the page stalls, several callbacks fire back to back and read an
    // almost identical `currentTime`. Requiring a strictly increasing pair
    // discarded all of those, leaving holes in the timeline that a perfectly
    // well-captured line could fall straight into.
    //
    // Scanning newest-first also means the most recent pass wins when a stretch
    // has been replayed, which is what looping and re-listening produce.
    let best: TimeMark | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (let i = this.marks.length - 1; i >= 0; i -= 1) {
      const mark = this.marks[i];
      const distance = Math.abs(mark.videoMs - videoMs);

      if (distance < bestDistance) {
        bestDistance = distance;
        best = mark;
        // Nothing closer is possible once we are inside a single block.
        if (distance <= 1) break;
      }
    }

    if (!best || bestDistance > MAX_CONTINUOUS_GAP_MS) {
      return null;
    }

    // The offset from the anchor is at most a few hundred milliseconds, so a
    // straight conversion at the nominal rate is accurate enough.
    const offsetSamples =
      ((videoMs - best.videoMs) / 1000 / best.rate) * this.sampleRate;
    return Math.round(best.sample + offsetSamples);
  }

  /** Nearest captured video time to `videoMs`, used to clamp a request. */
  private clampToCaptured(videoMs: number): number | null {
    if (this.marks.length < 2) return null;

    let best: number | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (const mark of this.marks) {
      const distance = Math.abs(mark.videoMs - videoMs);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = mark.videoMs;
      }
    }

    return best;
  }

  /**
   * Cuts the requested video-time range out of the buffer.
   *
   * `paddingMs` widens the cut on both sides, because subtitle timings routinely
   * clip the first consonant and the trailing syllable of a line.
   */
  extract(
    startMs: number,
    endMs: number,
    leadMs = 150,
    // Trailing padding is larger than leading on purpose: cue timings clip the
    // last syllable far more often than the first consonant, and a sentence cut
    // a moment early sounds broken in a way an early start does not.
    trailMs = 320,
  ): ExtractedClip | null {
    if (!this.totalWritten) return null;

    const requestedStart = Math.max(0, startMs - leadMs);
    const requestedEnd = endMs + trailMs;
    if (requestedEnd <= requestedStart) return null;

    const startSample = this.resolveSample(requestedStart);
    let endSample = this.resolveSample(requestedEnd);

    // A line that is still playing has no mark past its end yet; fall back to
    // the newest sample so the user can mine before the line finishes.
    if (startSample !== null && endSample === null) {
      const clamped = this.clampToCaptured(requestedEnd);
      endSample =
        clamped !== null && clamped < requestedEnd ? this.totalWritten : null;
    }

    if (
      startSample === null ||
      endSample === null ||
      endSample <= startSample
    ) {
      debug.warn("[lingua] audio range not in buffer", {
        requestedStart,
        requestedEnd,
        bufferedSeconds: this.bufferedSeconds,
      });
      return null;
    }

    const oldestSample = Math.max(0, this.totalWritten - this.capacity);
    const from = Math.max(startSample, oldestSample);
    const to = Math.min(endSample, this.totalWritten);
    const length = to - from;
    if (length <= 0) return null;

    const samples = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
      samples[i] = this.buffer[(from + i) % this.capacity];
    }

    // Report the range actually delivered, not the one asked for.
    const timeAt = (sample: number) => {
      const mark = this.marks.reduce((best, mark) =>
        Math.abs(mark.sample - sample) < Math.abs(best.sample - sample)
          ? mark
          : best,
      );
      return (
        mark.videoMs +
        ((sample - mark.sample) / this.sampleRate) * 1000 * mark.rate
      );
    };
    const deliveredStartMs = timeAt(from);
    const deliveredEndMs = timeAt(to);

    return {
      samples,
      sampleRate: this.sampleRate,
      startMs: deliveredStartMs,
      endMs: deliveredEndMs,
    };
  }
}
