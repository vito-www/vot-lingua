import { clozeKey, clozeText } from "../capture/cloze";
import { detectGrammar } from "../grammar";
import type { LinguaCapture } from "../types";
import type { AnkiConnectClient } from "./client";
import type { AnkiCardTemplate, AnkiNote } from "./types";

export const LINGUA_MODEL_NAME = "VOT Lingua";
export const LINGUA_CLOZE_MODEL_NAME = "VOT Lingua Cloze";

export async function ensureLinguaClozeModel(
  client: AnkiConnectClient,
): Promise<void> {
  if ((await client.invoke("modelNames")).includes(LINGUA_CLOZE_MODEL_NAME))
    return;
  try {
    await client.invoke("createModel", {
      modelName: LINGUA_CLOZE_MODEL_NAME,
      inOrderFields: [
        "Key",
        "Text",
        "SentenceTranslation",
        "Audio",
        "Picture",
        "Source",
      ],
      isCloze: true,
      css: LINGUA_CARD_CSS,
      cardTemplates: [
        {
          Name: "Cloze",
          Front: '<div class="lingua-sentence">{{cloze:Text}}</div>',
          Back: '<div class="lingua-sentence">{{cloze:Text}}</div><hr id="answer">{{Audio}}<div class="lingua-translation">{{SentenceTranslation}}</div><div class="lingua-picture">{{Picture}}</div><div class="lingua-source">{{Source}}</div>',
        },
      ],
    });
  } catch (error) {
    if (!/already exists/iu.test(String(error))) throw error;
  }
}

/**
 * Interval in days past which a card counts as genuinely known rather than
 * merely seen a few times.
 *
 * One number for two jobs on purpose: it decides when a word stops being
 * highlighted on screen, and it decides when the next rung of the ladder opens
 * for that word. Both ask the same question — "has this settled?" — and two
 * thresholds that drift apart would mean a word looks known while the deck
 * still treats it as raw.
 */
export const MATURE_INTERVAL_DAYS = 21;

/**
 * Field order matters: Anki keys duplicate detection off the *first* field, so
 * `Key` holds the normalized word for word cards and the normalized sentence
 * for sentence cards. That makes "I already mined this" a native check instead
 * of something we have to reimplement.
 */
export const LINGUA_FIELDS = [
  "Key",
  "Word",
  "WordTranslation",
  "Sentence",
  "SentenceTranslation",
  "Audio",
  "Picture",
  "Contexts",
  "Source",
  "Gap",
  "RipeGap",
  "RipeProduction",
] as const;

export type LinguaField = (typeof LINGUA_FIELDS)[number];

/**
 * The fields the ladder runs on, in the order they are appended to an existing
 * note type. `Gap` is content; the two `Ripe*` fields are pure flags, and an
 * empty one keeps the matching card from existing at all.
 */
export const LINGUA_LADDER_FIELDS = [
  "Gap",
  "RipeGap",
  "RipeProduction",
] as const;

/** What a blanked-out word looks like on the gap card. */
export const GAP_MARK = '<span class="lingua-gap">_____</span>';

const LINGUA_CARD_CSS = `
.card {
  font-family: -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 20px;
  text-align: center;
  color: #1c1b1f;
  background-color: #fffbfe;
}
.nightMode.card { color: #e6e1e5; background-color: #1c1b1f; }
.lingua-sentence { font-size: 24px; line-height: 1.45; margin: 12px auto; max-width: 34em; }
.lingua-sentence b { color: #6750a4; }
.nightMode .lingua-sentence b { color: #d0bcff; }
.lingua-word { font-size: 30px; font-weight: 600; margin-bottom: 4px; }
.lingua-translation { font-size: 20px; opacity: 0.85; margin: 8px auto; max-width: 34em; }
.lingua-picture img { max-width: 92%; max-height: 320px; border-radius: 12px; }
.lingua-contexts {
  text-align: left; font-size: 15px; opacity: 0.75;
  margin: 14px auto 0; max-width: 34em; line-height: 1.5;
}
.lingua-contexts li { margin-bottom: 4px; }
.lingua-source { font-size: 12px; opacity: 0.55; margin-top: 16px; }
.lingua-source a { color: inherit; }
.lingua-type { font-size: 18px; margin: 10px auto; max-width: 34em; }
.lingua-type input { font-size: 18px; width: 90%; text-align: center; }
.lingua-gap { color: #6750a4; letter-spacing: 0.06em; }
.nightMode .lingua-gap { color: #d0bcff; }
hr#answer { border: none; border-top: 1px solid currentColor; opacity: 0.2; margin: 16px 0; }
`.trim();

/**
 * The middle rung: the sentence is given, one word has to be produced.
 *
 * The step from recognition to a whole typed phrase is too big to take in one
 * go — the sentence has to be recalled, ordered and spelled at once, and a card
 * that fails for three different reasons teaches none of them. Here the frame
 * is handed over and only the word is missing, which is the same retrieval the
 * production card asks for, minus everything else.
 *
 * No audio on the front: the clip contains the answer out loud.
 *
 * Gated twice. `Gap` is empty on sentence cards, where there is no one word to
 * remove, and `RipeGap` is empty until the recognition card has matured — so
 * Anki simply does not create this card before the word has settled.
 */
export const LINGUA_GAP_TEMPLATE: AnkiCardTemplate = {
  Name: "Gap",
  Front: `
{{#RipeGap}}{{#Gap}}
<div class="lingua-sentence">{{Gap}}</div>
{{#SentenceTranslation}}<div class="lingua-translation">{{SentenceTranslation}}</div>{{/SentenceTranslation}}
<div class="lingua-type">{{type:Word}}</div>
{{/Gap}}{{/RipeGap}}
`.trim(),
  Back: `
<div class="lingua-sentence">{{Sentence}}</div>
{{Audio}}
<hr id="answer">
<div class="lingua-type">{{type:Word}}</div>
{{#WordTranslation}}<div class="lingua-translation">{{WordTranslation}}</div>{{/WordTranslation}}
{{#Source}}<div class="lingua-source">{{Source}}</div>{{/Source}}
`.trim(),
};

/**
 * The production card: translation on the front, the original typed back.
 *
 * Recognition and production are different skills, and mining only ever trains
 * the first — which is why comprehension runs away from speaking. `{{type:}}`
 * makes Anki demand the sentence keystroke by keystroke and diff it against the
 * original, so articles, word order and spelling get corrected instead of
 * being waved through by a vague feeling of "yes, close enough".
 *
 * `RipeProduction` gates it for the same reason `RipeGap` gates the rung below:
 * switching production on for the whole deck at once doubles the daily load in
 * a single evening, and the words that get it are exactly the ones still being
 * learned. Filled per note when the gap card has matured, the load grows word
 * by word instead.
 */
export const LINGUA_PRODUCTION_TEMPLATE: AnkiCardTemplate = {
  Name: "Production",
  Front: `
{{#RipeProduction}}
{{#SentenceTranslation}}<div class="lingua-translation">{{SentenceTranslation}}</div>{{/SentenceTranslation}}
{{^SentenceTranslation}}<div class="lingua-translation">{{WordTranslation}}</div>{{/SentenceTranslation}}
<div class="lingua-type">{{type:Sentence}}</div>
{{/RipeProduction}}
`.trim(),
  Back: `
<div class="lingua-sentence">{{Sentence}}</div>
{{Audio}}
<hr id="answer">
<div class="lingua-type">{{type:Sentence}}</div>
{{#Source}}<div class="lingua-source">{{Source}}</div>{{/Source}}
`.trim(),
};

/**
 * All three rungs ship with a freshly created note type, because a gated card
 * costs nothing while its flag is empty: Anki renders an empty front and never
 * makes the card. Collections created before the ladder existed get the same
 * set through `installLadder`, which is a schema change and therefore asked for
 * explicitly.
 */
const LINGUA_CARD_TEMPLATES: AnkiCardTemplate[] = [
  {
    Name: "Recognition",
    Front: `
<div class="lingua-sentence">{{Sentence}}</div>
{{Audio}}
{{#Picture}}<div class="lingua-picture">{{Picture}}</div>{{/Picture}}
`.trim(),
    Back: `
{{FrontSide}}

<hr id="answer">

{{#Word}}<div class="lingua-word">{{Word}}</div>{{/Word}}
{{#WordTranslation}}<div class="lingua-translation">{{WordTranslation}}</div>{{/WordTranslation}}
{{#SentenceTranslation}}<div class="lingua-translation">{{SentenceTranslation}}</div>{{/SentenceTranslation}}
{{#Contexts}}<div class="lingua-contexts">{{Contexts}}</div>{{/Contexts}}
{{#Source}}<div class="lingua-source">{{Source}}</div>{{/Source}}
`.trim(),
  },
  LINGUA_GAP_TEMPLATE,
  LINGUA_PRODUCTION_TEMPLATE,
];

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Creates the note type on first use. Anki has no "create if absent" action,
 * so we check the list first; a concurrent create loses harmlessly because
 * AnkiConnect reports "Model name already exists", which we swallow.
 */
export async function ensureLinguaModel(
  client: AnkiConnectClient,
): Promise<void> {
  const models = await client.invoke("modelNames");
  if (models.includes(LINGUA_MODEL_NAME)) {
    return;
  }

  try {
    await client.invoke("createModel", {
      modelName: LINGUA_MODEL_NAME,
      inOrderFields: [...LINGUA_FIELDS],
      css: LINGUA_CARD_CSS,
      isCloze: false,
      cardTemplates: LINGUA_CARD_TEMPLATES,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/already exists/iu.test(message)) {
      throw error;
    }
  }
}

/** Wraps the captured word in <b> so the card shows it in context. */
function renderSentence(capture: LinguaCapture): string {
  const { sentence, wordStart, wordEnd } = capture;
  const hasRange =
    wordStart >= 0 && wordEnd > wordStart && wordEnd <= sentence.length;

  if (!hasRange) {
    return escapeHtml(sentence);
  }

  return [
    escapeHtml(sentence.slice(0, wordStart)),
    "<b>",
    escapeHtml(sentence.slice(wordStart, wordEnd)),
    "</b>",
    escapeHtml(sentence.slice(wordEnd)),
  ].join("");
}

/**
 * The same sentence with the word taken out, stored so the gap card has
 * something to show.
 *
 * Built at capture time rather than in the template: Anki's templating cannot
 * cut a substring out of a field, and the character range is known here and
 * nowhere else. Empty for sentence cards and for captures whose range was lost,
 * which is exactly the condition the template gates on.
 */
export function renderGap(capture: LinguaCapture): string {
  const { sentence, word, wordStart, wordEnd } = capture;
  if (!word) return "";

  const hasRange =
    wordStart >= 0 && wordEnd > wordStart && wordEnd <= sentence.length;
  if (!hasRange) return "";

  return [
    escapeHtml(sentence.slice(0, wordStart)),
    GAP_MARK,
    escapeHtml(sentence.slice(wordEnd)),
  ].join("");
}

function renderContexts(capture: LinguaCapture): string {
  if (!capture.contexts.length) {
    return "";
  }

  const items = capture.contexts.map((context) => {
    const before = escapeHtml(context.text.slice(0, context.matchStart));
    const match = escapeHtml(
      context.text.slice(context.matchStart, context.matchEnd),
    );
    const after = escapeHtml(context.text.slice(context.matchEnd));
    const translation = context.translation
      ? `<br><span style="opacity:.7">${escapeHtml(context.translation)}</span>`
      : "";
    return `<li>${before}<b>${match}</b>${after}${translation}</li>`;
  });

  return `<ul>${items.join("")}</ul>`;
}

function formatTimecode(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${minutes}:${pad(seconds)}`;
}

/**
 * Builds a deep link back to the exact moment. Only `t=` is appended, which the
 * major hosts understand; anything else stays untouched so playlist/index
 * parameters survive.
 */
function buildSourceLink(capture: LinguaCapture): string {
  const seconds = Math.max(0, Math.floor(capture.source.startMs / 1000));
  let href = capture.source.url;

  try {
    const url = new URL(capture.source.url);
    url.searchParams.set("t", `${seconds}`);
    href = url.href;
  } catch {
    // Non-absolute or exotic URL — fall back to the raw string.
  }

  const label = `${capture.source.title || capture.source.host} @ ${formatTimecode(
    capture.source.startMs,
  )}`;

  return `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
}

/**
 * Tags naming the constructions the captured sentence contains.
 *
 * The rule table already recognises them for the tooltip; writing them onto the
 * note costs one more field on an object we are sending anyway, and turns the
 * deck into the answer to a question nothing could answer before: which
 * constructions do I actually have examples of, and which have I never once
 * mined? Anki's tag sidebar shows the distribution for free, and
 * `tag:vot::grammar::passive` pulls up every passive you ever kept.
 *
 * Language is left out of the tag because the note already carries
 * `vot::lang::en`; a search can combine the two when a deck holds two languages.
 */
export function grammarTags(capture: LinguaCapture): string[] {
  const matches = detectGrammar(capture.sentence, capture.source.language);

  return matches.map(
    (match) => `vot::grammar::${match.patternId.split(".").pop()}`,
  );
}

export type BuildNoteOptions = {
  deckName: string;
  modelName?: string;
  extraTags?: string[];
  allowDuplicate?: boolean;
  /** Tag every note with the source language, e.g. `vot::lang::en`. */
  tagLanguage?: boolean;
};

export function buildLinguaNote(
  capture: LinguaCapture,
  options: BuildNoteOptions,
): AnkiNote {
  const tags = [
    "vot-lingua",
    `vot::${capture.kind}`,
    ...grammarTags(capture),
    ...(options.extraTags ?? []),
  ];
  if (options.tagLanguage !== false && capture.source.language) {
    tags.push(`vot::lang::${capture.source.language}`);
  }

  const note: AnkiNote = {
    deckName: options.deckName,
    modelName: options.modelName ?? LINGUA_MODEL_NAME,
    fields: {
      Key: capture.wordKey || capture.sentence.trim(),
      Word: escapeHtml(capture.word),
      WordTranslation: escapeHtml(capture.wordTranslation),
      Sentence: renderSentence(capture),
      SentenceTranslation: escapeHtml(capture.sentenceTranslation),
      Audio: "",
      Picture: "",
      Contexts: renderContexts(capture),
      Source: buildSourceLink(capture),
      Gap: renderGap(capture),
      // Both rungs above recognition start closed. They open per word, from
      // `ripenLadder`, once the deck says this one has settled.
      RipeGap: "",
      RipeProduction: "",
    },
    tags,
    options: {
      allowDuplicate: options.allowDuplicate ?? false,
      duplicateScope: "deck",
      duplicateScopeOptions: {
        deckName: options.deckName,
        checkChildren: true,
        checkAllModels: false,
      },
    },
  };

  if (capture.audio) {
    note.audio = [
      {
        filename: capture.audio.filename,
        data: capture.audio.data,
        fields: ["Audio"],
      },
    ];
  }

  if (capture.picture) {
    note.picture = [
      {
        filename: capture.picture.filename,
        data: capture.picture.data,
        fields: ["Picture"],
      },
    ];
  }

  if (capture.cloze) {
    note.modelName = LINGUA_CLOZE_MODEL_NAME;
    note.fields = {
      Key: clozeKey(capture.sentence, capture.cloze),
      Text: clozeText(capture.sentence, capture.cloze),
      SentenceTranslation: escapeHtml(capture.sentenceTranslation),
      Audio: "",
      Picture: "",
      Source: buildSourceLink(capture),
    };
    note.tags.push("vot::cloze");
  }

  return note;
}
