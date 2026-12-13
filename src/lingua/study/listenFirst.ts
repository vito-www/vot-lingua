import { findActiveSubtitleLineIndices } from "../../subtitles/activeCues";
import type { SubtitleLine } from "../../types/subtitles";

/**
 * Keeps a subtitle line hidden until it has finished playing.
 *
 * Watching with subtitles quietly stops being listening practice: the eye is
 * faster than the ear, so the line is read before it is heard and the ear never
 * does the work. Holding the text back until the line is over forces the
 * listening first and turns the subtitle into a check rather than a crutch.
 *
 * The text is blurred rather than removed. VOT's layout controller owns the
 * block's size and position; removing the text would make it recompute both,
 * and the line would visibly jump when it appears. A filter changes nothing
 * about geometry, and the reveal is instant.
 */

export type ListenFirstOptions = {
  video: HTMLVideoElement;
  lines: readonly SubtitleLine[];
  maxCueDurationMs: number;
  /** Resolves the rendered subtitle block, which is replaced on every render. */
  getBlock: () => HTMLElement | null;
};

const MASK_ATTRIBUTE = "data-vot-lingua-masked";
/** Unmask slightly before the cue ends so the reveal feels immediate. */
const REVEAL_LEAD_MS = 90;

export class ListenFirstController {
  private readonly video: HTMLVideoElement;
  private readonly lines: readonly SubtitleLine[];
  private readonly maxCueDurationMs: number;
  private readonly getBlock: () => HTMLElement | null;

  /** Lines already shown; a revealed line stays revealed while looping it. */
  private readonly revealed = new Set<number>();
  private frameHandle: number | null = null;
  private enabled = false;
  private maskedBlock: HTMLElement | null = null;

  constructor(options: ListenFirstOptions) {
    this.video = options.video;
    this.lines = options.lines;
    this.maxCueDurationMs = options.maxCueDurationMs || Number.POSITIVE_INFINITY;
    this.getBlock = options.getBlock;
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;

    if (enabled) {
      this.start();
      return;
    }

    this.stop();
    this.unmask();
  }

  /** Shows the current line straight away, for when listening has failed. */
  revealCurrent(): boolean {
    const index = this.activeIndex();
    if (index < 0) return false;

    this.revealed.add(index);
    this.unmask();
    return true;
  }

  detach(): void {
    this.stop();
    this.unmask();
    this.revealed.clear();
  }

  private start(): void {
    if (this.frameHandle !== null) return;

    const tick = () => {
      this.frameHandle = requestAnimationFrame(tick);
      this.update();
    };
    this.frameHandle = requestAnimationFrame(tick);
  }

  private stop(): void {
    if (this.frameHandle === null) return;
    cancelAnimationFrame(this.frameHandle);
    this.frameHandle = null;
  }

  private activeIndex(): number {
    const active = findActiveSubtitleLineIndices(
      Math.max(0, this.video.currentTime * 1000),
      this.lines,
      this.maxCueDurationMs,
    );
    return active.length ? active[0] : -1;
  }

  private update(): void {
    const index = this.activeIndex();
    if (index < 0) {
      this.unmask();
      return;
    }

    if (this.revealed.has(index)) {
      this.unmask();
      return;
    }

    const line = this.lines[index];
    const endMs = line.startMs + Math.max(0, line.durationMs);
    const timeMs = Math.max(0, this.video.currentTime * 1000);

    // The line has been heard in full: let it through and keep it through.
    if (timeMs >= endMs - REVEAL_LEAD_MS) {
      this.revealed.add(index);
      this.unmask();
      return;
    }

    this.mask();
  }

  private mask(): void {
    const block = this.getBlock();
    if (!block) return;

    if (this.maskedBlock !== block) {
      // The block is recreated on every render, so re-apply rather than assume.
      this.maskedBlock?.removeAttribute(MASK_ATTRIBUTE);
      this.maskedBlock = block;
    }

    if (block.getAttribute(MASK_ATTRIBUTE) !== "1") {
      block.setAttribute(MASK_ATTRIBUTE, "1");
    }
  }

  private unmask(): void {
    const block = this.getBlock();
    block?.removeAttribute(MASK_ATTRIBUTE);

    if (this.maskedBlock && this.maskedBlock !== block) {
      this.maskedBlock.removeAttribute(MASK_ATTRIBUTE);
    }
    this.maskedBlock = null;
  }
}
