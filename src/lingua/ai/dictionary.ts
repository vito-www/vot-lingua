import { findPhraseSpan } from "../text/phraseSpan";
import debug from "../../utils/debug";
import { LocalAiClient, LocalAiError } from "./client";
import {
  type DictionaryEntry,
  type DictionaryRequest,
  type LocalAiConfig,
  REGISTER_CODES,
  type RegisterCode,
} from "./types";

/**
 * Turns a clicked word into the card shown in the popup.
 *
 * The defining requirement is that the entry is *contextual*: "live" in "I just
 * live out here" and "live" in "a live concert" must not produce the same card.
 * That is why the sentence is always part of the request and the model is asked
 * to resolve the sense before describing it.
 */

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  ru: "Russian",
  kk: "Kazakh",
  de: "German",
  fr: "French",
  es: "Spanish",
  it: "Italian",
  pt: "Portuguese",
  pl: "Polish",
  tr: "Turkish",
  ja: "Japanese",
  ko: "Korean",
  zh: "Chinese",
  ar: "Arabic",
  uk: "Ukrainian",
  nl: "Dutch",
  sv: "Swedish",
  cs: "Czech",
  he: "Hebrew",
  hi: "Hindi",
  id: "Indonesian",
  vi: "Vietnamese",
};

/**
 * Never returns an empty string: an unknown source language used to collapse
 * the prompt into "write the synonyms in ." — and the model then quietly wrote
 * them in the learner's language instead of the one being studied.
 */
function languageName(code: string): string {
  const normalized = code.toLowerCase().split(/[-_]/u)[0];
  if (!normalized) return "the language of the sentence";
  return LANGUAGE_NAMES[normalized] ?? code;
}

const KNOWN_REGISTERS: ReadonlySet<string> = new Set(REGISTER_CODES);

const ENTRY_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    unit: { type: "string" },
    lemma: { type: "string" },
    pos: { type: "string" },
    translation: { type: "string" },
    definition: { type: "string" },
    synonyms: { type: "array", items: { type: "string" } },
    // An enum, not a free string: asked for prose, the model left this empty
    // even on unmistakable slang.
    register: { type: "string", enum: REGISTER_CODES.slice() },
    senseNote: { type: "string" },
  },
  required: [
    "unit",
    "lemma",
    "pos",
    "translation",
    "definition",
    "synonyms",
    "register",
    "senseNote",
  ],
  additionalProperties: false,
} as const;

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asStringArray(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => asString(item))
    .filter(Boolean)
    .slice(0, limit);
}

function buildSystemPrompt(request: DictionaryRequest): string {
  const source = languageName(request.sourceLang);
  const target = languageName(request.targetLang);

  return [
    `You are a bilingual dictionary for a learner of ${source} whose native language is ${target}.`,
    "You are given one sentence from a video and one word from that sentence.",
    "First decide what the meaningful unit is.",
    ...(request.exactSelection
      ? [
          "The learner explicitly selected an exact expression. Analyse and translate that entire selection, preserving its boundaries; do not narrow or expand it.",
        ]
      : []),
    "If the word belongs to a phrasal verb, an idiom or a fixed collocation in this sentence,",
    'the unit is that whole expression, and you must analyse it as a whole: put it in "unit"',
    '(for example, for "up" in "she put up with it for years" the unit is "put up with", not "up").',
    'A collocation counts too, not only phrasal verbs: for "shower" in "he took a shower" the unit is "take a shower".',
    'Otherwise "unit" is just the word itself.',
    "Then decide which sense of that unit is used in this exact sentence, and describe only that sense.",
    // Without this the model identifies the phrase correctly in "senseNote"
    // and still translates the bare word, producing a hedged, wrong gloss.
    '"translation", "definition" and "synonyms" must all describe the unit as a whole.',
    "Never translate the single word separately when the unit is longer than one word.",
    `Write "pos", "translation", "definition" and "senseNote" in ${target}.`,
    `Write "unit", "lemma" and "synonyms" in ${source}.`,
    '"definition" is one short sentence. "senseNote" says in one short clause why this sense fits here.',
    "Give at most four synonyms, each one able to replace the unit in this same sentence.",
    '"register" must be one of: neutral, colloquial, slang, formal, dated, vulgar, technical.',
    "Never invent a phonetic transcription and never add fields.",
    ...(request.exactSelection
      ? [
          "The explicitly selected expression boundaries take priority over the automatic unit rules above.",
        ]
      : []),
    "Answer with JSON only.",
  ].join(" ");
}

function buildUserPrompt(request: DictionaryRequest): string {
  return [`sentence: "${request.sentence}"`, `word: "${request.word}"`].join(
    "\n",
  );
}

export type DictionaryServiceOptions = Partial<LocalAiConfig> & {
  /** Entries kept in memory; a rewatched video should not re-query. */
  cacheSize?: number;
};

export class DictionaryService {
  private readonly client: LocalAiClient;
  private readonly cache = new Map<string, DictionaryEntry>();
  private readonly cacheSize: number;

  constructor(options: DictionaryServiceOptions = {}) {
    this.client = new LocalAiClient(options);
    this.cacheSize = options.cacheSize ?? 300;
  }

  get ai(): LocalAiClient {
    return this.client;
  }

  private cacheKey(request: DictionaryRequest): string {
    // The sentence is part of the key on purpose: the same word in a different
    // sentence is a different entry, which is the whole point of the feature.
    return [
      request.word.toLowerCase(),
      request.sourceLang,
      request.targetLang,
      request.sentence,
      String(request.wordStart ?? ""),
      String(Boolean(request.exactSelection)),
    ].join("\u0000");
  }

  private remember(key: string, entry: DictionaryEntry): void {
    if (this.cache.size >= this.cacheSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) {
        this.cache.delete(oldest);
      }
    }
    this.cache.set(key, entry);
  }

  peek(request: DictionaryRequest): DictionaryEntry | undefined {
    return this.cache.get(this.cacheKey(request));
  }

  async lookup(
    request: DictionaryRequest,
    signal?: AbortSignal,
  ): Promise<DictionaryEntry> {
    const key = this.cacheKey(request);
    const cached = this.cache.get(key);
    if (cached) return cached;

    const parsed = await this.client.chatJson<DictionaryEntry>({
      system: buildSystemPrompt(request),
      user: buildUserPrompt(request),
      schemaName: "dictionary_entry",
      schema: ENTRY_SCHEMA,
      maxTokens: 300,
      signal,
      parse: (value) => {
        if (!value || typeof value !== "object") return null;
        const raw = value as Record<string, unknown>;

        const translation = asString(raw.translation);
        const definition = asString(raw.definition);
        // An entry without either of these is not worth showing.
        if (!translation && !definition) return null;

        // The model proposes a unit; the sentence decides. Anything we cannot
        // locate on word boundaries falls back to the clicked word, so the
        // card never shows a phrase the UI cannot point at.
        const unitCandidate = asString(raw.unit);
        const span =
          unitCandidate && !request.exactSelection
            ? findPhraseSpan(
                request.sentence,
                unitCandidate,
                request.word,
                request.wordStart,
              )
            : null;

        const fallbackStart =
          request.wordStart ??
          request.sentence.toLowerCase().indexOf(request.word.toLowerCase());
        const unit = span?.text ?? request.word;
        const unitStart = span?.start ?? Math.max(0, fallbackStart);
        const unitEnd = span?.end ?? unitStart + request.word.length;

        const registerCandidate = asString(raw.register);
        const register: RegisterCode = KNOWN_REGISTERS.has(registerCandidate)
          ? (registerCandidate as RegisterCode)
          : "neutral";

        return {
          word: request.word,
          unit,
          unitStart,
          unitEnd,
          lemma: asString(raw.lemma) || request.word,
          pos: asString(raw.pos),
          translation,
          definition,
          synonyms: asStringArray(raw.synonyms, 4),
          register,
          senseNote: asString(raw.senseNote),
        };
      },
    });

    this.remember(key, parsed);
    return parsed;
  }

  /**
   * The "explain" action: a longer, plain-language answer about how the word
   * works in this sentence. Kept behind a button because it costs several
   * seconds and most lookups do not need it.
   */
  async explain(
    request: DictionaryRequest,
    signal?: AbortSignal,
  ): Promise<string> {
    const target = languageName(request.targetLang);
    const source = languageName(request.sourceLang);

    return this.client.chatText({
      system: [
        `You explain ${source} to a learner whose native language is ${target}.`,
        `Answer in ${target}.`,
        "First, in two or three sentences, explain what the word does in this exact sentence: its nuance, and the grammar or idiom it belongs to if that is what makes it hard.",
        // Examples are what make a word transferable: seeing it in one sentence
        // teaches that sentence, seeing it in three teaches the word.
        "Then write a blank line and two or three short sentences that use the same word in clearly different situations.",
        // Spelling the shape out literally: told to format each line as
        // "example — translation", the model wrote the word "example" itself.
        `Put each on its own line as: the ${source} sentence, then " — ", then its ${target} translation.`,
        "Write real sentences, never placeholders. Make the situations genuinely unlike each other rather than variations of the first.",
        "Do not restate the dictionary definition, do not number the lines and do not add headings.",
      ].join(" "),
      user: buildUserPrompt(request),
      maxTokens: 420,
      temperature: 0.4,
      signal,
    });
  }

  /** Fire-and-forget warm-up so the first clicked word is not the slow one. */
  warmUpInBackground(): void {
    void this.client.warmUp().catch((error) => {
      if (error instanceof LocalAiError && error.kind === "unreachable") {
        return; // No local server configured; the popup simply stays basic.
      }
      debug.log("[lingua] local AI warm-up failed", error);
    });
  }
}
