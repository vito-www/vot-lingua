import assert from "node:assert/strict";
import { test } from "node:test";
import { assessAudio, waveformPeaks } from "../src/lingua/capture/audioQuality.ts";
import { cropPixels, cropRect } from "../src/lingua/capture/crop.ts";
import { clozeKey, clozeText, selectedGap } from "../src/lingua/capture/cloze.ts";
import { buildLinguaNote, ensureLinguaClozeModel } from "../src/lingua/anki/noteModel.ts";

test("sound checks distinguish silence, quiet speech and normal audio", () => {
  assert.equal(assessAudio([]).state, "silent");
  assert.equal(assessAudio([0, 0, 0]).state, "silent");
  assert.equal(assessAudio([0.001, -0.001]).state, "quiet");
  assert.equal(assessAudio([0.2, -0.2]).state, "ok");
  assert.equal(assessAudio([6553, -6553], 32768).state, "ok");
  assert.throws(() => assessAudio([NaN]), /аудиоданные/);
});
test("waveform keeps isolated signal peaks and covers the final samples", () => {
  assert.deepEqual(waveformPeaks([0, 0.8, 0, 0, -0.5], 2), [0.8, 0.5]);
  assert.deepEqual(waveformPeaks([], 600), []);
  assert.deepEqual(waveformPeaks([0.2], 600), [0.2]);
});
test("crop supports reversed drags and CSS-scaled images without cutting outside the source", () => {
  const rect = cropRect({ x: 0.75, y: 0.8 }, { x: 0.25, y: 0.3 });
  assert.deepEqual(cropPixels(rect, 800, 600), { x: 200, y: 180, width: 400, height: 300 });
  assert.deepEqual(cropRect({ x: -1, y: -1 }, { x: 2, y: 2 }), { x: 0, y: 0, width: 1, height: 1 });
  assert.throws(() => cropPixels({ x: 0.9, y: 0, width: 0.5, height: 1 }, 800, 600));
  assert.throws(() => cropPixels({ x: 0, y: 0, width: 0, height: 1 }, 800, 600));
});
test("gap targets the selected occurrence, escapes markup and prevents injected deletions", () => {
  const text = "go <now> go {{c2::evil}}";
  assert.equal(clozeText(text, selectedGap(text, 9, 11)), "go &lt;now&gt; {{c1::go}} &#123;&#123;c2::evil&#125;&#125;");
  assert.notEqual(clozeKey("go go", { start: 0, end: 2 }), clozeKey("go go", { start: 3, end: 5 }));
  for (const [start, end] of [[-1, 2], [2, 2], [0, 99], [1.5, 3]]) assert.throws(() => selectedGap("hello", start, end));
});
test("explicit gap notes use their own cloze model, attach media and do not change the existing ladder", () => {
  const capture = {
    kind: "sentence" as const, word: "", wordKey: "go now", wordTranslation: "", sentence: "go now", sentenceTranslation: "иди сейчас", wordStart: -1, wordEnd: -1,
    contexts: [], createdAt: 1, cloze: { start: 3, end: 6 },
    audio: { filename: "audio.wav", data: "AA==", bytes: 1, mime: "audio/wav" },
    picture: { filename: "image.jpg", data: "AA==", bytes: 1, mime: "image/jpeg" },
    source: { title: "Video", host: "example.com", videoId: "v", url: "https://example.com/v", startMs: 0, endMs: 1000, language: "en" },
  };
  const note = buildLinguaNote(capture, { deckName: "deck" });
  assert.equal(note.modelName, "VOT Lingua Cloze");
  assert.equal(note.fields.Text, "go {{c1::now}}");
  assert.equal(note.fields.Gap, undefined);
  assert.equal(note.audio?.[0].filename, "audio.wav");
  assert.equal(note.picture?.[0].filename, "image.jpg");
});
test("cloze model creation uses native deletions and has no answer audio on the front", async () => {
  const calls: Array<{ action: string; params: any }> = [];
  const client = { invoke: async (action: string, params: any) => { calls.push({ action, params }); return action === "modelNames" ? [] : null; } };
  await ensureLinguaClozeModel(client as any);
  const create = calls.find((call) => call.action === "createModel")!.params;
  assert.equal(create.isCloze, true);
  assert.match(create.cardTemplates[0].Front, /cloze:Text/);
  assert.doesNotMatch(create.cardTemplates[0].Front, /Audio/);
  assert.match(create.cardTemplates[0].Back, /Audio/);
});
