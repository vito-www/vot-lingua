import assert from "node:assert/strict";
import { test } from "node:test";
import { LineTranslationStore } from "../src/lingua/study/lineTranslations.ts";
import {
  youtubePhraseLink,
  youtubeVideoId,
} from "../src/lingua/study/sourceNavigation.ts";

const lines = Array.from({ length: 81 }, (_, i) => ({
  text: "line " + i,
  tokens: [],
  startMs: 1000 * i,
  durationMs: 900,
  speakerId: "0",
}));
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("an unchanged first caption is not a cache miss; the next line wakes the renderer", async () => {
  let calls = 0,
    renders = 0;
  const store = new LineTranslationStore(
    lines,
    "en",
    "ru",
    async (texts) => {
      calls++;
      return texts.map((t, i) => (i ? "ru:" + t : t));
    },
    () => renders++,
    assert.fail,
  );
  assert.equal(store.read(0), "");
  assert.equal(store.read(1), "");
  await settle();
  assert.equal(renders, 1);
  for (let i = 0; i < 80; i++) {
    assert.equal(store.read(0), "");
    assert.equal(store.read(1), "ru:line 1");
  }
  assert.equal(calls, 2);
  assert.equal(store.matches(lines, "en", "ru"), true);
  assert.equal(store.matches([...lines], "en", "ru"), false);
  assert.equal(store.matches(lines, "fr", "ru"), false);
  assert.equal(store.matches(lines, "en", "de"), false);
});

test("in-flight seeks and prefetch never invalidate a different chunk", async () => {
  const deliveries: (() => void)[] = [];
  let renders = 0;
  const store = new LineTranslationStore(
    lines,
    "fr",
    "en",
    (texts) =>
      new Promise((resolve) =>
        deliveries.push(() => resolve(texts.map((t) => "ok:" + t))),
      ),
    () => renders++,
    assert.fail,
  );
  store.read(0);
  store.read(40);
  store.read(80);
  assert.equal(deliveries.length, 3);
  deliveries[1]();
  deliveries[0]();
  await settle();
  assert.equal(renders, 0);
  deliveries[2]();
  await settle();
  assert.equal(renders, 1);
  assert.equal(store.read(80), "ok:line 80");
  assert.equal(store.read(0), "ok:line 0");
  assert.equal(deliveries.length, 3);
});

for (const mode of ["missing", "extra", "rejected", "echo", "blank"]) {
  test("no request loop or shifted captions: " + mode, async () => {
    let count = 0,
      renders = 0,
      errors = 0;
    const store = new LineTranslationStore(
      lines.slice(0, 3),
      "en",
      "ru",
      async (texts) => {
        count++;
        if (mode === "rejected") throw Error("offline");
        if (mode === "echo") return texts;
        if (mode === "blank") return texts.map(() => "  ");
        return new Array(mode === "missing" ? 2 : 4).fill("unreliable");
      },
      () => renders++,
      () => errors++,
    );
    store.read(1);
    await settle();
    for (let i = 0; i < 50; i++) assert.equal(store.read(i % 3), "");
    assert.equal(renders, 0);
    assert.equal(count, 1);
    assert.equal(errors, mode === "echo" || mode === "blank" ? 0 : 1);
  });
}

const id = "gmuTjeQUbTM";
test("YouTube phrase links discard all unrelated data and round down to whole seconds", () => {
  for (const hostPath of [
    "www.youtube.com/watch?v=" + id + "&list=private&si=test&t=55#fragment",
    "m.youtube.com/shorts/" + id,
    "youtube.com/live/" + id,
    "www.youtube-nocookie.com/embed/" + id + "?start=2",
    "youtu.be/" + id + "?si=test",
    "music.youtube.com/watch?v=" + id,
  ]) {
    assert.equal(
      youtubePhraseLink("https://" + hostPath, id, 19344999),
      "https://www.youtube.com/watch?v=" + id + "&t=19344s",
    );
  }
});
test("no links before a cue, for unsupported sites, or after a video navigation", () => {
  const url = "https://www.youtube.com/watch?v=" + id;
  for (const invalid of [
    "not a url",
    "https://www.youtube.com.example/watch?v=" + id,
    "https://example.com/?v=" + id,
    "https://www.youtube.com/watch?v=short",
    url + "&v=" + id,
    "https://user:pass@youtube.com/watch?v=" + id,
    "https://youtube.com/playlist?v=" + id,
    "file:///watch?v=" + id,
  ]) {
    assert.equal(youtubeVideoId(invalid), null);
  }
  assert.equal(youtubePhraseLink(url, "anotherId12", 23), null);
  assert.equal(youtubePhraseLink(url, null, 23), null);
  for (const start of [-1, Number.NaN, Number.POSITIVE_INFINITY])
    assert.equal(youtubePhraseLink(url, id, start), null);
  assert.equal(youtubePhraseLink(url, id, 0), url + "&t=0s");
});
