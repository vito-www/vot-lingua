import assert from "node:assert/strict";
import { test } from "node:test";
import {
  captureCueIndex,
  extendCueRange,
  snapshotCueRange,
} from "../src/lingua/capture/cueRange.ts";
import {
  selectedSpan,
  renderedTokenStart,
} from "../src/lingua/text/selection.ts";
import {
  createEdgePreview,
  edgeWindow,
} from "../src/lingua/capture/edgePreview.ts";
import {
  sourceJumpKey,
  sourcePlaybackUrl,
  sourceForDraft,
} from "../src/lingua/study/sourceNavigation.ts";
import type { RecordingDraft } from "../src/lingua/capture/drafts.ts";

const lines = [
  { text: "Before.", startMs: 1000, durationMs: 1000 },
  {
    text: "get away with it, get away with it",
    startMs: 3000,
    durationMs: 2000,
  },
  { text: "After.", startMs: 6000, durationMs: 1000 },
];
const draft = (): RecordingDraft => ({
  id: "span",
  textOnly: true,
  durationMs: 2000,
  trimStartMs: 0,
  trimEndMs: 2000,
  cues: snapshotCueRange(lines as never, 3000, 5000),
  capture: {
    kind: "word",
    word: "get away with",
    wordKey: "get away with",
    wordTranslation: "",
    sentence: lines[1].text,
    sentenceTranslation: "old translation",
    wordStart: 18,
    wordEnd: 31,
    contexts: [],
    createdAt: 1,
    cloze: { start: 18, end: 31 },
    source: {
      title: "Video",
      host: "youtube.com",
      url: "https://www.youtube.com/watch?v=abc&list=xyz",
      videoId: "abc",
      startMs: 3000,
      endMs: 5000,
      language: "en",
    },
  },
});

test("capture chooses current cue, then latest finished cue in gaps and after the last cue", () => {
  assert.equal(captureCueIndex(lines, 500), -1);
  assert.equal(captureCueIndex(lines, 1500), 0);
  assert.equal(captureCueIndex(lines, 2000), 0);
  assert.equal(captureCueIndex(lines, 2500), 0);
  assert.equal(captureCueIndex(lines, 3000), 1);
  assert.equal(captureCueIndex(lines, 10000), 2);
  assert.equal(captureCueIndex(lines, NaN), -1);
});
test("overlap does not select a future cue or assume the last array item ended last", () => {
  assert.equal(
    captureCueIndex(
      [
        { startMs: 1000, durationMs: 4000 },
        { startMs: 2000, durationMs: 1000 },
      ],
      5500,
    ),
    0,
  );
});
test("prepending context shifts the exact occurrence and gap without mutating the original", () => {
  const original = draft(),
    saved = structuredClone(original);
  const result = extendCueRange(original, -1);
  assert.equal(result.capture.sentence, "Before. " + original.capture.sentence);
  assert.equal(result.capture.wordStart, 26);
  assert.equal(result.capture.cloze!.start, 26);
  assert.equal(result.capture.sentenceTranslation, "");
  assert.equal(result.capture.source.startMs, 1000);
  assert.deepEqual(original, saved);
  assert.equal(
    result.capture.sentence.slice(
      result.capture.wordStart,
      result.capture.wordEnd,
    ),
    "get away with",
  );
});
test("merging both directions keeps the selected word and rejects missing neighbors and oversized clips", () => {
  const result = extendCueRange(extendCueRange(draft(), -1), 1);
  assert.equal(result.capture.source.endMs, 7000);
  assert.equal(result.capture.wordKey, "get away with");
  assert.throws(() => extendCueRange(result, -1), /Соседней/);
  const long = draft();
  long.cues!.lines[2].durationMs = 130000;
  assert.throws(() => extendCueRange(long, 1), /120/);
});
test("repeated expression retains its exact range; ambiguous edits require selection", () => {
  assert.deepEqual(selectedSpan(lines[1].text, "get away with", 18), {
    start: 18,
    end: 31,
  });
  assert.throws(
    () => selectedSpan(lines[1].text, "get away with", -1),
    /несколько раз/,
  );
  assert.equal(renderedTokenStart("go, go away", ["go", "go", "away"], 1), 4);
});
test("source links preserve the video identity and reject executable URLs", () => {
  const source = draft().capture.source;
  assert.equal(new URL(sourcePlaybackUrl(source)).searchParams.get("t"), "3s");
  assert.equal(
    new URL(sourcePlaybackUrl(source)).searchParams.get("list"),
    "xyz",
  );
  assert.equal(
    sourceJumpKey(source.url),
    sourceJumpKey(sourcePlaybackUrl(source)),
  );
  assert.throws(
    () => sourcePlaybackUrl({ ...source, url: "javascript:alert(1)" }),
    /Недопустимый/,
  );
  assert.equal(
    sourcePlaybackUrl({ ...source, url: "https://vimeo.com/123" }),
    "https://vimeo.com/123#t=3s",
  );
});
test("edge auditions are bounded and clamp short clips", () => {
  assert.deepEqual(edgeWindow(4, "start"), [0, 1.5]);
  assert.deepEqual(edgeWindow(4, "end"), [2.5, 4]);
  assert.deepEqual(edgeWindow(0.4, "end"), [0, 0.4]);
  assert.throws(() => edgeWindow(NaN, "start"));
});
test("edge preview replaces pending metadata listeners and cleans up on disposal", () => {
  class Audio extends EventTarget {
    readyState = 0;
    currentTime = 0;
    plays = 0;
    pauses = 0;
    play() {
      this.plays++;
      return Promise.resolve();
    }
    pause() {
      this.pauses++;
    }
  }
  const audio = new Audio();
  const preview = createEdgePreview(audio as never, (error) => {
    throw error;
  });
  preview.play(4, "start");
  preview.play(4, "end");
  audio.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(audio.plays, 1);
  assert.equal(audio.currentTime, 2.5);
  audio.currentTime = 4;
  audio.dispatchEvent(new Event("timeupdate"));
  assert.ok(audio.pauses >= 3);
  preview.play(4, "start");
  preview.dispose();
  audio.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(audio.plays, 1);
});

test("source navigation maps trimmed offsets at non-unit recording speed without decoding audio", () => {
  const item = draft();
  item.capture.audio = {
    data: "",
    filename: "original.wav",
    mime: "audio/wav",
    bytes: 0,
  };
  item.durationMs = 1000;
  item.trimStartMs = 200;
  item.trimEndMs = 800;
  assert.equal(sourceForDraft(item).startMs, 3400);
  assert.equal(sourceForDraft(item).endMs, 4600);
  assert.equal(item.capture.source.startMs, 3000);
});

test("source identity retains SPA routes and site-specific start parameters", () => {
  assert.notEqual(
    sourceJumpKey("https://example.com/#/video/one"),
    sourceJumpKey("https://example.com/#/video/two"),
  );
  assert.notEqual(
    sourceJumpKey("https://example.com/?start=chapter1"),
    sourceJumpKey("https://example.com/?start=chapter2"),
  );
});
