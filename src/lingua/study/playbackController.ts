import type { SubtitleLine } from "../../types/subtitles";
import debug from "../../utils/debug";
import { findActiveSubtitleLineIndices } from "../../subtitles/activeCues";

/**
 * Playback control built around subtitle cues rather than seconds.
 *
 * Everything here exists because listening practice is line-shaped: you replay
 * a line, you loop a line, you step back one line. Seeking by a fixed number of
 * seconds always lands mid-word.
 *
 * The cue boundary is watched on `requestAnimationFrame` rather than the
 * `timeupdate` event: that event fires roughly four times a second, which is
 * late enough that an auto-pause visibly overshoots into the next line.
 */

export type PlaybackControllerOptions = {
  video: HTMLVideoElement;
  lines: readonly SubtitleLine[];
  maxCueDurationMs: number;
  /** Small lead so a pause lands before the next line starts speaking. */
  boundaryLeadMs?: number;
};

export class PlaybackController {
  private readonly video: HTMLVideoElement;
  private readonly lines: readonly SubtitleLine[];
  private readonly maxCueDurationMs: number;
  private readonly boundaryLeadMs: number;

  private frameHandle: number | null = null;
  private autoPause = false;

  /** Index of the cue being looped, or -1 when repeat is off. */
  private repeatIndex = -1;
  /** Cue whose end already triggered a pause, so it fires once per pass. */
  private pausedAtIndex = -1;
  /**
   * Video time the watcher must pass before auto-pause can fire again.
   *
   * The per-index guard alone is not enough: with cues that run back to back,
   * resuming puts the playhead inside the *next* cue with its end already
   * within the lead window, so a different index would pause again instantly
   * and the video would stutter to a halt every second.
   */
  private autoPauseArmedAfterMs = -1;

  /** Cue being shadowed: played, then silence of equal length to repeat into. */
  private shadowIndex = -1;
  /** Wall-clock end of the current shadowing gap. */
  private gapEndsAt = 0;

  /** Cue currently playing at reduced speed, restored when it ends. */
  private slowIndex = -1;
  private rateBeforeSlow = 1;

  /** Cue played once on demand, stopping at its own end. */
  private previewIndex = -1;

  constructor(options: PlaybackControllerOptions) {
    this.video = options.video;
    this.lines = options.lines;
    this.maxCueDurationMs = options.maxCueDurationMs || Number.POSITIVE_INFINITY;
    this.boundaryLeadMs = options.boundaryLeadMs ?? 40;
  }

  get isRepeating(): boolean {
    return this.repeatIndex >= 0;
  }

  get isAutoPauseEnabled(): boolean {
    return this.autoPause;
  }

  setAutoPause(enabled: boolean): void {
    this.autoPause = enabled;
    this.pausedAtIndex = -1;
    this.autoPauseArmedAfterMs = -1;
    this.syncLoop();
  }

  /** Locks the loop onto the line playing now, or releases it. */
  toggleRepeat(): boolean {
    if (this.repeatIndex >= 0) {
      this.repeatIndex = -1;
      this.syncLoop();
      return false;
    }

    const index = this.currentIndex();
    if (index < 0) return false;

    this.repeatIndex = index;
    this.syncLoop();
    return true;
  }

  get isShadowing(): boolean {
    return this.shadowIndex >= 0;
  }

  /**
   * Shadowing: play the line, then leave silence of the same length to repeat
   * it aloud into, then play it again.
   *
   * The gap has to match the line's own duration — a fixed pause is either too
   * short to finish the sentence or long enough to lose the rhythm, and it is
   * the rhythm that the exercise trains.
   */
  toggleShadowing(): boolean {
    if (this.shadowIndex >= 0) {
      this.shadowIndex = -1;
      this.gapEndsAt = 0;
      this.syncLoop();
      return false;
    }

    const index = this.currentIndex();
    if (index < 0) return false;

    // Mutually exclusive with plain repeat: both own the same cue boundary.
    this.repeatIndex = -1;
    this.shadowIndex = index;
    this.seekToLine(index);
    this.syncLoop();
    return true;
  }

  /**
   * Replays the current line slower, restoring the previous speed when it ends.
   *
   * Scoped to one line rather than a global speed change: slowing the whole
   * video to survive one fast sentence makes everything else a slog.
   */
  replaySlowly(rate = 0.7): boolean {
    const index = this.currentIndex();
    if (index < 0) return false;

    if (this.slowIndex < 0) {
      this.rateBeforeSlow = this.video.playbackRate;
    }

    this.slowIndex = index;
    this.video.playbackRate = rate;
    this.seekToLine(index);
    this.syncLoop();
    return true;
  }

  private restoreRate(): void {
    if (this.slowIndex < 0) return;
    this.slowIndex = -1;
    this.video.playbackRate = this.rateBeforeSlow;
  }

  /**
   * Plays one named line and stops where it ends.
   *
   * The reconstruction drill needs a line on demand without handing the video
   * over: the dialog stays open, the line plays once, and playback stops
   * instead of running on into the next scene while you are typing.
   */
  previewLine(index: number): boolean {
    const line = this.lines[index];
    if (!line) return false;

    // Mutually exclusive with the other line-scoped modes: they all own the
    // same cue boundary.
    this.repeatIndex = -1;
    this.shadowIndex = -1;
    this.gapEndsAt = 0;

    this.previewIndex = index;
    this.seekToLine(index);
    this.syncLoop();
    return true;
  }

  cancelPreview(): void {
    this.previewIndex = -1;
    this.syncLoop();
  }

  /** Jumps to the start of the current line and keeps playing. */
  replayCurrent(): boolean {
    const index = this.currentIndex();
    if (index < 0) return false;

    this.seekToLine(index);
    return true;
  }

  /**
   * Steps one cue back or forward.
   *
   * Stepping back from just after a line's start returns to that same line,
   * which is what "say that again" means in practice; only a second press goes
   * to the previous one.
   */
  step(direction: -1 | 1): boolean {
    if (!this.lines.length) return false;

    const timeMs = this.timeMs();
    const current = this.currentIndex();

    if (direction === -1) {
      if (current >= 0) {
        const intoLine = timeMs - this.lines[current].startMs;
        const target = intoLine > 1200 ? current : current - 1;
        if (target < 0) return false;
        this.seekToLine(target);
        return true;
      }

      const previous = this.lastLineStartingBefore(timeMs);
      if (previous < 0) return false;
      this.seekToLine(previous);
      return true;
    }

    const next = this.firstLineStartingAfter(timeMs);
    if (next < 0) return false;
    this.seekToLine(next);
    return true;
  }

  detach(): void {
    this.stopLoop();
    this.repeatIndex = -1;
    this.shadowIndex = -1;
    this.previewIndex = -1;
    this.gapEndsAt = 0;
    // Leaving the video at 0.7x after a track change would be baffling.
    this.restoreRate();
  }

  private timeMs(): number {
    return Math.max(0, this.video.currentTime * 1000);
  }

  private currentIndex(): number {
    const active = findActiveSubtitleLineIndices(
      this.timeMs(),
      this.lines,
      this.maxCueDurationMs,
    );
    return active.length ? active[0] : -1;
  }

  private lastLineStartingBefore(timeMs: number): number {
    for (let index = this.lines.length - 1; index >= 0; index -= 1) {
      if (this.lines[index].startMs < timeMs) return index;
    }
    return -1;
  }

  private firstLineStartingAfter(timeMs: number): number {
    for (const [index, line] of this.lines.entries()) {
      if (line.startMs > timeMs) return index;
    }
    return -1;
  }

  private seekToLine(index: number): void {
    const line = this.lines[index];
    if (!line) return;

    // A hair early, because a cue's own start often clips the first consonant.
    this.video.currentTime = Math.max(0, (line.startMs - 60) / 1000);
    this.pausedAtIndex = -1;
    // A deliberate jump re-arms: the user wants this line's boundary honoured.
    this.autoPauseArmedAfterMs = -1;

    if (this.repeatIndex >= 0) {
      this.repeatIndex = index;
    }

    if (this.video.paused) {
      void this.video.play().catch(() => {
        // Autoplay policy may refuse; the seek still happened.
      });
    }
  }

  /** Runs the boundary watcher only while something actually needs it. */
  private syncLoop(): void {
    const needed =
      this.autoPause ||
      this.repeatIndex >= 0 ||
      this.shadowIndex >= 0 ||
      this.slowIndex >= 0 ||
      this.previewIndex >= 0;
    if (needed) {
      this.startLoop();
      return;
    }
    this.stopLoop();
  }

  private startLoop(): void {
    if (this.frameHandle !== null) return;

    const tick = () => {
      this.frameHandle = requestAnimationFrame(tick);
      this.checkBoundary();
    };

    this.frameHandle = requestAnimationFrame(tick);
    debug.log("[lingua] playback watcher started");
  }

  private stopLoop(): void {
    if (this.frameHandle === null) return;
    cancelAnimationFrame(this.frameHandle);
    this.frameHandle = null;
  }

  private checkBoundary(): void {
    // Shadowing is handled before the paused check on purpose: the silent gap
    // *is* a paused video, so an early return here would freeze the exercise.
    if (this.gapEndsAt) {
      if (performance.now() < this.gapEndsAt) return;

      this.gapEndsAt = 0;
      const line = this.lines[this.shadowIndex];
      if (line) {
        this.video.currentTime = Math.max(0, (line.startMs - 60) / 1000);
        void this.video.play().catch(() => {
          // Autoplay policy may refuse; the seek still happened.
        });
      }
      return;
    }

    if (this.video.paused || this.video.seeking) return;

    const timeMs = this.timeMs();

    // Checked first: a preview is a one-shot and must not be outlived by the
    // mode it replaced.
    if (this.previewIndex >= 0) {
      const line = this.lines[this.previewIndex];
      const endMs = line ? line.startMs + Math.max(0, line.durationMs) : 0;

      if (!line || timeMs >= endMs - this.boundaryLeadMs) {
        this.previewIndex = -1;
        this.video.pause();
        this.syncLoop();
      }
      return;
    }

    if (this.shadowIndex >= 0) {
      const line = this.lines[this.shadowIndex];
      if (!line) {
        this.shadowIndex = -1;
        this.syncLoop();
        return;
      }

      const endMs = line.startMs + Math.max(0, line.durationMs);
      if (timeMs >= endMs - this.boundaryLeadMs) {
        this.video.pause();
        // Silence as long as the line itself, to say it back into.
        this.gapEndsAt =
          performance.now() + Math.max(600, line.durationMs);
      }
      return;
    }

    if (this.slowIndex >= 0) {
      const line = this.lines[this.slowIndex];
      const endMs = line
        ? line.startMs + Math.max(0, line.durationMs)
        : 0;

      if (!line || timeMs >= endMs - this.boundaryLeadMs) {
        this.restoreRate();
        this.syncLoop();
      }
    }

    if (this.repeatIndex >= 0) {
      const line = this.lines[this.repeatIndex];
      if (!line) {
        this.repeatIndex = -1;
        this.syncLoop();
        return;
      }

      const endMs = line.startMs + Math.max(0, line.durationMs);
      if (timeMs >= endMs - this.boundaryLeadMs) {
        this.video.currentTime = Math.max(0, (line.startMs - 60) / 1000);
      }
      return;
    }

    if (!this.autoPause) return;

    const index = this.currentIndex();
    if (index < 0) return;

    const line = this.lines[index];
    const endMs = line.startMs + Math.max(0, line.durationMs);

    if (timeMs < this.autoPauseArmedAfterMs) return;

    if (timeMs >= endMs - this.boundaryLeadMs && this.pausedAtIndex !== index) {
      this.pausedAtIndex = index;
      // Stay disarmed until playback has genuinely moved past this boundary.
      this.autoPauseArmedAfterMs = endMs + 150;
      this.video.pause();
    }
  }
}
