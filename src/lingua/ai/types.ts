/**
 * Local AI enrichment for the word popup.
 *
 * The provider is any OpenAI-compatible chat endpoint, which covers LM Studio,
 * Ollama (`/v1`), llama.cpp's server and Jan with one implementation.
 *
 * Everything here is strictly optional: the popup shows the translation from
 * VOT's existing path immediately, and these fields fill in afterwards. A dead
 * or missing local server degrades the card, never breaks it.
 */

export type LocalAiConfig = {
  /** Base URL including the version segment, e.g. `http://127.0.0.1:1234/v1`. */
  baseUrl: string;
  /** Model id as the server reports it. Empty means "auto-detect". */
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  temperature?: number;
  /**
   * Transport override. The page must route through `GM_fetch` to escape CORS
   * (local servers send no CORS headers), but the service worker has the host
   * permission and no GM bridge, so it passes plain `fetch`.
   */
  fetchImpl?: typeof fetch;
};

export const DEFAULT_LOCAL_AI_BASE_URL = "http://127.0.0.1:1234/v1";

/**
 * A dictionary entry as shown in the popup.
 *
 * `transcription` is deliberately never requested from the model: language
 * models produce plausible-looking IPA that is frequently wrong, and a wrong
 * phonetic transcription is worse than none for a learner. It stays open for a
 * real phonetic source to fill.
 */
/**
 * Usage register as a stable code rather than free text.
 *
 * Asking the model for a label in the learner's language made it skip the field
 * almost every time, including for obvious slang. A closed set forces a choice,
 * and keeps the value language-independent so the UI can localize it.
 */
export const REGISTER_CODES = [
  "neutral",
  "colloquial",
  "slang",
  "formal",
  "dated",
  "vulgar",
  "technical",
] as const;

export type RegisterCode = (typeof REGISTER_CODES)[number];

export type DictionaryEntry = {
  /** Surface form that was clicked. */
  word: string;
  /**
   * The span actually analyzed. Usually the word itself, but for a phrasal verb
   * or fixed collocation it is the whole expression — "running late", not
   * "running". Word-level lookup is structurally wrong for multiword units, and
   * those are exactly what learners stumble on.
   */
  unit: string;
  /**
   * Character range of `unit` inside the sentence, verified against the actual
   * text. Drives both the subtitle highlight and the bolding on the card.
   */
  unitStart: number;
  unitEnd: number;
  /** Base form the model resolved it to. */
  lemma: string;
  /** Part of speech, already in the learner's language. */
  pos: string;
  /** Primary translation in the learner's language. */
  translation: string;
  /** Short definition in the learner's language. */
  definition: string;
  /** Synonyms in the *source* language. */
  synonyms: string[];
  register: RegisterCode;
  /** Why this particular sense fits this particular sentence. */
  senseNote: string;
  transcription?: string;
};

export type DictionaryRequest = {
  exactSelection?: boolean;
  word: string;
  /**
   * Character offset of the clicked word in `sentence`. Anchors phrase
   * resolution, so a word repeated in one line resolves at the right place.
   */
  wordStart?: number;
  sentence: string;
  /** Language of the video audio, as VOT detected it. */
  sourceLang: string;
  /** Language the learner wants explanations in. */
  targetLang: string;
};

/** String-discriminated for the same reason as `AnkiProbeResult`. */
export type LocalAiProbeResult =
  | { status: "ok"; models: string[]; selected: string }
  | { status: "error"; reason: string };

export type LocalAiStatus =
  | "disabled"
  | "idle"
  | "warming"
  | "ready"
  | "loading"
  | "error";
