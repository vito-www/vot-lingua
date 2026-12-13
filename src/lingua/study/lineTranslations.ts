import type { SubtitleLine } from "../../types/subtitles";

const CHUNK_SIZE = 40;

type TranslateBatch = (
  lines: string[],
  from: string,
  to: string,
) => Promise<unknown>;

/** One instance belongs to exactly one track and language pair. */
export class LineTranslationStore {
  private readonly translations = new Map<number, string>();
  // A line can legitimately be left untranslated (e.g. "OK"). The lifecycle
  // of a request therefore cannot be inferred from its first result.
  private readonly requested = new Set<number>();
  private current = -1;
  private readonly lines: readonly SubtitleLine[];
  private readonly from: string;
  private readonly to: string;
  private readonly translate: TranslateBatch;
  private readonly changed: () => void;
  private readonly failed: (chunk: number) => void;

  constructor(
    lines: readonly SubtitleLine[],
    from: string,
    to: string,
    translate: TranslateBatch,
    changed: () => void,
    failed: (chunk: number) => void,
  ) {
    this.lines = lines;
    this.from = from;
    this.to = to;
    this.translate = translate;
    this.changed = changed;
    this.failed = failed;
  }

  matches(lines: readonly SubtitleLine[], from: string, to: string): boolean {
    return this.lines === lines && this.from === from && this.to === to;
  }

  get(index: number): string | undefined {
    return this.translations.get(index);
  }

  /** Render synchronously. A late result only invalidates the displayed cue. */
  read(index: number): string {
    if (!Number.isInteger(index) || index < 0 || index >= this.lines.length)
      return "";
    this.current = index;
    const chunk = Math.floor(index / CHUNK_SIZE);
    void this.loadChunk(chunk);
    void this.loadChunk(chunk + 1);
    return this.get(index) ?? "";
  }

  private async loadChunk(chunk: number): Promise<void> {
    const start = chunk * CHUNK_SIZE;
    if (start >= this.lines.length || this.requested.has(chunk)) return;
    this.requested.add(chunk);
    const end = Math.min(start + CHUNK_SIZE, this.lines.length);
    const texts = this.lines
      .slice(start, end)
      .map((line) => line.text.replaceAll(/\s+/gu, " ").trim());

    let result: unknown;
    try {
      result = await this.translate(texts, this.from, this.to);
    } catch {
      this.failed(chunk);
      return;
    }
    // Never shift a translation onto its neighbour or a saved flashcard.
    if (!Array.isArray(result) || result.length !== texts.length) {
      this.failed(chunk);
      return;
    }
    for (const [offset, text] of result.entries()) {
      if (typeof text !== "string") continue;
      const clean = text.trim();
      if (clean && clean !== texts[offset])
        this.translations.set(start + offset, clean);
    }
    if (this.current >= start && this.current < end && this.get(this.current))
      this.changed();
  }
}
