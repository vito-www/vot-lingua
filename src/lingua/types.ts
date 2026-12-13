/**
 * Core data shapes for the language-learning layer.
 *
 * Everything the UI captures from a video collapses into a `LinguaCapture`,
 * which is the single thing the Anki exporters (AnkiConnect and .apkg) consume.
 */

export type LinguaCaptureKind = "word" | "sentence";

export type LinguaMediaBlob = {
  /** Base64 payload without the `data:` prefix — the form AnkiConnect wants. */
  data: string;
  /** Filename stored in `collection.media`; must be collision-proof. */
  filename: string;
  mime: string;
  bytes: number;
};

export type LinguaSource = {
  title: string;
  url: string;
  host: string;
  videoId: string;
  /** Start of the captured cue, in milliseconds of video time. */
  startMs: number;
  endMs: number;
  /** Language of the original audio, as detected by VOT. */
  language: string;
  /** Language the subtitles were translated into, when they were. */
  translationLanguage?: string;
};

/** One other place in the same video where the captured word appears. */
export type LinguaContext = {
  text: string;
  translation?: string;
  startMs: number;
  durationMs: number;
  /** Character range of the word inside `text`, for highlighting. */
  matchStart: number;
  matchEnd: number;
};

export type LinguaCapture = {
  kind: LinguaCaptureKind;
  /** Surface form as it appeared on screen. Empty for pure sentence cards. */
  word: string;
  /** Normalized lookup key, shared with the known-words index. */
  wordKey: string;
  wordTranslation: string;
  sentence: string;
  sentenceTranslation: string;
  /** Character range of `word` inside `sentence`, for bolding on the card. */
  wordStart: number;
  wordEnd: number;
  contexts: LinguaContext[];
  audio?: LinguaMediaBlob;
  picture?: LinguaMediaBlob;
  /** Selected screenshot time, independent of the audio clip's boundaries. */
  pictureTimeMs?: number;
  /** Explicit deletion selected in the draft editor; offsets in the sentence. */
  cloze?: { start: number; end: number };
  source: LinguaSource;
  createdAt: number;
};

export type LinguaAddOutcome =
  | { status: "added"; noteId: number }
  /** Folded into a note that already carried this sentence. */
  | { status: "merged"; noteId: number; into: string }
  | { status: "partial"; noteId: number; reason: string }
  | { status: "uncertain"; reason: string }
  | { status: "duplicate"; reason: string }
  | { status: "failed"; reason: string };

/** A word the user already knows, as derived from their Anki collection. */
export type KnownWordEntry = {
  key: string;
  /** Scheduling maturity, used to grade the highlight colour. */
  interval: number;
  reps: number;
};
