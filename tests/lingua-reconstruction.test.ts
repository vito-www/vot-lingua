import { describe, expect, test } from "bun:test";
import type { LinguaCapture } from "../src/lingua/types.ts";
import type { SubtitleLine } from "../src/types/subtitles.ts";

(globalThis as unknown as { DEBUG_MODE: boolean }).DEBUG_MODE = false;

const { buildReconstructionItems, checkReconstruction, diffTokens } =
  await import("../src/lingua/study/reconstruction.ts");
const { grammarTags } = await import("../src/lingua/anki/noteModel.ts");
const { classifyFunctionWord } = await import(
  "../src/lingua/text/functionWords.ts"
);

const line = (text: string, startMs = 0): SubtitleLine => ({
  text,
  startMs,
  durationMs: 2000,
  speakerId: "",
  tokens: [],
});

const check = (original: string, answer: string) =>
  checkReconstruction(original, answer, "en");

describe("what may be hidden", () => {
  test("hides the glue", () => {
    expect(classifyFunctionWord("the", "en")).toBe("article");
    expect(classifyFunctionWord("on", "en")).toBe("preposition");
    expect(classifyFunctionWord("has", "en")).toBe("auxiliary");
    expect(classifyFunctionWord("to", "en")).toBe("infinitive");
  });

  test("keeps anything whose loss would change the meaning", () => {
    // Negation is closed-class too, and hiding it would let the drill flip the
    // sentence and then mark you wrong for noticing.
    expect(classifyFunctionWord("not", "en")).toBeNull();
    expect(classifyFunctionWord("isn't", "en")).toBeNull();
    // Unstressed pronouns are the hardest thing in the line to hear, and
    // getting them wrong says nothing about grammar.
    expect(classifyFunctionWord("them", "en")).toBeNull();
    // A connective that carries a claim: "because" is not "when".
    expect(classifyFunctionWord("because", "en")).toBeNull();
  });

  test("an unsupported language yields no exercise at all", () => {
    expect(
      buildReconstructionItems([line("это очень длинная строка на русском")], {
        lang: "ru",
      }),
    ).toEqual([]);
  });
});

describe("choosing lines", () => {
  test("takes lines that have glue to restore", () => {
    const [item] = buildReconstructionItems(
      [line("It depends on the weather today")],
      { lang: "en" },
    );

    expect(item.hiddenCount).toBe(2); // on, the
    // Content words only, and alphabetical so word order is not handed over.
    expect(item.chips).toEqual(["depends", "It", "today", "weather"]);
  });

  test("skips what cannot be drilled", () => {
    const items = buildReconstructionItems(
      [
        line("Yeah, right"), // too short
        line("Dogs love people everywhere"), // nothing withheld to ask for
        line(
          "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen",
        ), // too long
      ],
      { lang: "en" },
    );

    expect(items).toEqual([]);
  });

  test("skips lines you would not understand yet", () => {
    const lines = [line("It depends on the weather today")];

    expect(
      buildReconstructionItems(lines, { lang: "en", unknownCountFor: () => 4 }),
    ).toEqual([]);
    expect(
      buildReconstructionItems(lines, { lang: "en", unknownCountFor: () => 1 }),
    ).toHaveLength(1);
  });

  test("spreads the picks across the video instead of taking the opening", () => {
    const lines = Array.from({ length: 40 }, (_, index) =>
      line(`It depends on the weather number ${index}`, index * 1000),
    );

    const items = buildReconstructionItems(lines, { lang: "en", limit: 4 });

    expect(items).toHaveLength(4);
    expect(items.map((item) => item.lineIndex)).toEqual([0, 10, 20, 30]);
  });
});

describe("checking an answer", () => {
  test("word for word", () => {
    const result = check(
      "It depends on the weather",
      "It depends on the weather",
    );

    expect(result.exact).toBe(true);
    expect(result.score).toBe(1);
    expect(result.losses).toEqual([]);
  });

  test("names the preposition, not just a mismatch", () => {
    const result = check(
      "It depends on the weather",
      "It depends of the weather",
    );

    expect(result.exact).toBe(false);
    expect(result.losses).toContainEqual({
      kind: "missing",
      label: "предлог",
      text: "on",
    });
    expect(result.losses).toContainEqual({
      kind: "extra",
      label: "лишнее слово",
      text: "of",
    });
  });

  test("names the missing article", () => {
    const result = check("I saw the film yesterday", "I saw film yesterday");

    expect(result.losses).toContainEqual({
      kind: "missing",
      label: "артикль",
      text: "the",
    });
    // Everything else survived, and the diff says so rather than calling the
    // whole line wrong.
    expect(result.score).toBeCloseTo(4 / 5, 5);
  });

  test("a wrong form is one mistake, not two", () => {
    const result = check("I watched a film", "I watch a film");

    expect(result.losses).toContainEqual({
      kind: "form",
      label: "форма слова",
      text: "watched",
      instead: "watch",
    });
    expect(result.losses.some((loss) => loss.kind === "extra")).toBe(false);
  });

  test("names the construction that was lost", () => {
    const result = check("He has written the letter", "He wrote the letter");

    const construction = result.losses.find(
      (loss) => loss.kind === "construction",
    );

    expect(construction?.text).toBe("Present Perfect");
    expect(construction?.hint).toContain("have/has");
  });

  test("says nothing about constructions that survived", () => {
    // Same tense, one article dropped: the grammar table must not pile on.
    const result = check("He has written the letter", "He has written letter");

    expect(result.losses.some((loss) => loss.kind === "construction")).toBe(
      false,
    );
  });

  test("marks which words of the original came back", () => {
    const result = check("I saw the film", "I saw film");

    expect(result.tokens).toEqual([
      { text: "I", kept: true },
      { text: "saw", kept: true },
      { text: "the", kept: false },
      { text: "film", kept: true },
    ]);
  });
});

test("the diff keeps what survived and names only what moved", () => {
  const ops = diffTokens(
    ["i", "think", "that", "it", "works"],
    ["i", "think", "it", "works"],
  );

  expect(ops.filter((op) => op.kind !== "keep")).toEqual([
    { kind: "missing", original: 2 },
  ]);
});

describe("grammar tags on the note", () => {
  const capture = (sentence: string, language = "en"): LinguaCapture => ({
    kind: "word",
    word: "letter",
    wordKey: "letter",
    wordTranslation: "",
    sentence,
    sentenceTranslation: "",
    wordStart: -1,
    wordEnd: -1,
    contexts: [],
    source: {
      title: "",
      url: "https://example.com/",
      host: "example.com",
      videoId: "",
      startMs: 0,
      endMs: 0,
      language,
    },
    createdAt: 0,
  });

  test("names the construction the sentence carries", () => {
    expect(grammarTags(capture("He has written the letter"))).toEqual([
      "vot::grammar::present-perfect",
    ]);
  });

  test("stays silent where there is no rule table", () => {
    expect(grammarTags(capture("Он написал письмо", "ru"))).toEqual([]);
    expect(grammarTags(capture("Just a plain noun phrase", ""))).toEqual([]);
  });
});
