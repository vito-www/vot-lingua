import { describe, expect, test } from "bun:test";
import type { LinguaCapture } from "../src/lingua/types.ts";

(globalThis as unknown as { DEBUG_MODE: boolean }).DEBUG_MODE = false;

const { buildLinguaNote, renderGap, GAP_MARK, MATURE_INTERVAL_DAYS } =
  await import("../src/lingua/anki/noteModel.ts");
const {
  gapFromSentenceHtml,
  gapStageQuery,
  productionStageQueries,
  ripeStamp,
} = await import("../src/lingua/anki/ladder.ts");

const capture = (overrides: Partial<LinguaCapture> = {}): LinguaCapture => ({
  kind: "word",
  word: "reckon",
  wordKey: "reckon",
  wordTranslation: "полагать",
  sentence: "I reckon so.",
  sentenceTranslation: "Полагаю, что так.",
  wordStart: 2,
  wordEnd: 8,
  contexts: [],
  source: {
    title: "Talk",
    url: "https://example.com/watch?v=abc",
    host: "example.com",
    videoId: "abc",
    startMs: 61_000,
    endMs: 63_000,
    language: "en",
  },
  createdAt: 0,
  ...overrides,
});

describe("gap card content", () => {
  test("cuts the captured word out of the sentence", () => {
    expect(renderGap(capture())).toBe(`I ${GAP_MARK} so.`);
  });

  test("stays empty where there is no single word to remove", () => {
    // Sentence cards: nothing to blank, and the template gates on exactly this.
    expect(
      renderGap(capture({ kind: "sentence", word: "", wordStart: -1 })),
    ).toBe("");
    // A range that does not fit the sentence would cut in the wrong place.
    expect(renderGap(capture({ wordStart: 8, wordEnd: 2 }))).toBe("");
    expect(renderGap(capture({ wordEnd: 999 }))).toBe("");
  });

  test("escapes the text it keeps", () => {
    const gap = renderGap(
      capture({ sentence: "a <b> & reckon", wordStart: 8, wordEnd: 14 }),
    );
    expect(gap).toBe(`a &lt;b&gt; &amp; ${GAP_MARK}`);
  });

  test("a new note starts with both rungs shut", () => {
    const note = buildLinguaNote(capture(), { deckName: "deck" });

    expect(note.fields.Gap).toBe(`I ${GAP_MARK} so.`);
    expect(note.fields.RipeGap).toBe("");
    expect(note.fields.RipeProduction).toBe("");
  });
});

describe("recovering gaps from older notes", () => {
  test("replaces the marked word, whatever the markup looks like", () => {
    expect(gapFromSentenceHtml("I <b>reckon</b> so.")).toBe(
      `I ${GAP_MARK} so.`,
    );
    expect(gapFromSentenceHtml("a <B CLASS=x>up</B> b")).toBe(
      `a ${GAP_MARK} b`,
    );
    expect(gapFromSentenceHtml("<b>Start</b> here")).toBe(`${GAP_MARK} here`);
  });

  test("leaves the escaped text around the word alone", () => {
    expect(gapFromSentenceHtml("He <b>gave</b> it up &amp; left")).toBe(
      `He ${GAP_MARK} it up &amp; left`,
    );
  });

  test("gives nothing back when there is no word marked", () => {
    // Sentence cards, and captures whose range was lost: no answer to hide,
    // so no gap card either.
    expect(gapFromSentenceHtml("no bold at all")).toBe("");
    expect(gapFromSentenceHtml("<b> </b>spaces")).toBe("");
    expect(gapFromSentenceHtml("")).toBe("");
  });
});

describe("promotion queries", () => {
  test("gap opens on a matured recognition card that has a gap to show", () => {
    const query = gapStageQuery();

    expect(query).toContain('"card:Recognition"');
    expect(query).toContain(`"prop:ivl>=${MATURE_INTERVAL_DAYS}"`);
    // Not promoted yet…
    expect(query).toContain('"RipeGap:"');
    // …and there is something to put on the card.
    expect(query).toContain('-"Gap:"');
  });

  test("production opens on the rung below, or on recognition when there is none", () => {
    const [fromGap, fromRecognition] = productionStageQueries(30);

    expect(fromGap).toContain('"card:Gap"');
    expect(fromGap).toContain('"prop:ivl>=30"');
    expect(fromGap).toContain('"RipeProduction:"');

    // Sentence cards have no middle rung to mature, so they take it from
    // recognition — otherwise they would sit there forever.
    expect(fromRecognition).toContain('"card:Recognition"');
    expect(fromRecognition).toContain('"Gap:"');
    expect(fromRecognition).not.toContain('-"Gap:"');
  });
});

test("the ripe stamp follows the local calendar Anki rolls over on", () => {
  expect(ripeStamp(new Date(2026, 0, 9, 23, 30))).toBe("2026-01-09");
  expect(ripeStamp(new Date(2026, 11, 31, 0, 5))).toBe("2026-12-31");
});
