import assert from "node:assert/strict";
import { test } from "node:test";
import { ruleNoteUri } from "../src/lingua/study/obsidian.ts";

const example = {
  vault: "Study vault",
  folder: "English/Grammar & usage",
  rule: "Used to & would",
  sentence: "I used to live here.",
  translation: "Я раньше жил здесь.",
  title: "Сцена [2]",
  url: "https://www.youtube.com/watch?v=abc&t=200s",
  startMs: 62345,
};

test("adds an example to the selected rule with a single encoding pass", () => {
  const uri = new URL(ruleNoteUri(example));
  assert.equal(uri.protocol, "obsidian:");
  assert.equal(uri.hostname, "new");
  assert.equal(uri.searchParams.get("file"), "English/Grammar & usage/Used to & would.md");
  assert.equal(uri.searchParams.get("vault"), "Study vault");
  assert.equal(uri.searchParams.get("append"), "true");
  assert.equal(uri.searchParams.has("overwrite"), false);
  assert.equal(
    uri.searchParams.get("content"),
    [
      "> I used to live here.",
      "Я раньше жил здесь.",
      "[Сцена \\[2\\] · 1:02](<https://www.youtube.com/watch?v=abc&t=62s>)",
    ].join("\n\n"),
  );
});

test("links embedded YouTube cues and supports a missing translation", () => {
  const uri = new URL(
    ruleNoteUri({
      ...example,
      translation: "",
      url: "https://www.youtube-nocookie.com/embed/abc?start=200",
    }),
  );
  assert.match(uri.searchParams.get("content")!, /watch\?v=abc&t=62s/u);
  assert.equal(uri.searchParams.get("content")!.split("\n\n").length, 2);
});

test("rejects a blank destination and rule names that could escape the notes folder", () => {
  for (const rule of ["", "../other", "a\\b", "foo:bar", "NUL", ".."]) {
    assert.throws(() => ruleNoteUri({ ...example, rule }));
  }
  assert.throws(() => ruleNoteUri({ ...example, vault: " " }));
  for (const folder of ["../other", "English/../other", "/absolute", "a//b", "NUL/sub", "a\\b", "a/"]) {
    assert.throws(() => ruleNoteUri({ ...example, folder }));
  }
});


test("writes to the selected vault root when the folder is omitted or blank", () => {
  for (const folder of [undefined, "", " "]) {
    const uri = new URL(ruleNoteUri({ ...example, folder }));
    assert.equal(uri.searchParams.get("file"), "Used to & would.md");
  }
});
