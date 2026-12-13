import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  type DraftStorage,
  type RecordingDraft,
  RecordingDraftStore,
} from "../src/lingua/capture/drafts.ts";
import {
  ManualRecording,
  recordingHotkey,
  validateRecordingBinding,
} from "../src/lingua/capture/manualRecording.ts";
import {
  readClipWav,
  trimDraftCapture,
  validateTrim,
} from "../src/lingua/capture/trim.ts";
import { encodeWav } from "../src/lingua/capture/wav.ts";

async function makeDraft(id = "test"): Promise<RecordingDraft> {
  const samples = Float32Array.from(
    { length: 2000 },
    (_, i) => (i % 200) / 400,
  );
  const blob = encodeWav(samples, 1000);
  const bytes = await blob.arrayBuffer();
  return {
    id,
    durationMs: 2000,
    trimStartMs: 0,
    trimEndMs: 2000,
    capture: {
      kind: "sentence",
      word: "",
      wordKey: "hello",
      sentence: "Hello there",
      sentenceTranslation: "Привет",
      wordTranslation: "",
      wordStart: -1,
      wordEnd: -1,
      contexts: [],
      createdAt: 1,
      audio: {
        data: Buffer.from(bytes).toString("base64"),
        bytes: bytes.byteLength,
        filename: "test.wav",
        mime: "audio/wav",
      },
      source: {
        title: "Test",
        url: "https://example.com/video",
        host: "example.com",
        videoId: "video",
        startMs: 10_000,
        endMs: 14_000,
        language: "en",
      },
    },
  };
}

function memory() {
  const data = new Map<string, RecordingDraft>();
  const storage: DraftStorage = {
    list: async () => [...data.keys()],
    get: async (key) => structuredClone(data.get(key)),
    set: async (key, value) => {
      data.set(key, structuredClone(value));
    },
    delete: async (key) => {
      data.delete(key);
    },
  };
  return { storage, data, store: new RecordingDraftStore(storage) };
}

describe("persistent recording drafts", () => {
  test("text and word captures survive offline delivery and share the recording queue", async () => {
    const { store, storage } = memory();
    const draft = await makeDraft("text-word");
    delete draft.capture.audio;
    draft.textOnly = true;
    draft.capture.kind = "word";
    draft.capture.word = "Hello";
    draft.capture.wordKey = "hello";
    await store.save(draft);
    const reloaded = new RecordingDraftStore(storage);
    assert.equal((await reloaded.list())[0].capture.wordKey, "hello");
    await reloaded.send(draft, async () => ({ status: "failed", reason: "offline" }));
    assert.equal((await reloaded.list()).length, 1);
    await reloaded.send(draft, async () => ({ status: "added", noteId: 2 }));
    assert.equal((await reloaded.list()).length, 0);
  });
  test("missing audio does not silently turn a damaged recording into a text card", async () => {
    const { store } = memory();
    const draft = await makeDraft();
    delete draft.capture.audio;
    let called = false;
    await assert.rejects(store.send(draft, async () => { called = true; return { status: "added", noteId: 1 }; }), /нет звука/);
    assert.equal(called, false);
  });
  test("batch delivery continues after an error, preserves duplicates and sends each selection once", async () => {
    const { store } = memory();
    const one = await makeDraft("one"),
      two = await makeDraft("two"),
      three = await makeDraft("three");
    const calls: string[] = [];
    const outcomes = await store.sendMany(
      [one, two, one, three],
      async (draft) => {
        calls.push(draft.id);
        if (draft.id === "two") throw new Error("offline");
        if (draft.id === "three")
          return { status: "duplicate", reason: "exists" };
        return { status: "added", noteId: 1 };
      },
    );
    assert.deepEqual(calls, ["one", "two", "three"]);
    assert.deepEqual(
      outcomes.map((o) => o.status),
      ["added", "failed", "duplicate"],
    );
    assert.deepEqual((await store.list()).map((d) => d.id).sort(), [
      "three",
      "two",
    ]);
  });
  test("silent audio is retained locally and never reaches the sender", async () => {
    const { store } = memory();
    const draft = await makeDraft();
    const bytes = await encodeWav(new Float32Array(2000), 1000).arrayBuffer();
    assert.ok(draft.capture.audio);
    draft.capture.audio.data = Buffer.from(bytes).toString("base64");
    let sent = false;
    await assert.rejects(
      store.send(draft, async () => {
        sent = true;
        return { status: "added", noteId: 1 };
      }),
      /отсутствует/,
    );
    assert.equal(sent, false);
    assert.equal((await store.list()).length, 1);
  });
  test("quiet clips need explicit acceptance and their acknowledgement survives reload", async () => {
    const { store, storage } = memory();
    const draft = await makeDraft();
    const bytes = await encodeWav(
      new Float32Array(2000).fill(0.001),
      1000,
    ).arrayBuffer();
    assert.ok(draft.capture.audio);
    draft.capture.audio.data = Buffer.from(bytes).toString("base64");
    await assert.rejects(
      store.send(draft, async () => ({ status: "added", noteId: 1 })),
      /тихий/,
    );
    draft.quietAudioAccepted = true;
    await store.save(draft);
    assert.equal(
      (await new RecordingDraftStore(storage).list())[0].quietAudioAccepted,
      true,
    );
    assert.equal(
      (await store.send(draft, async () => ({ status: "added", noteId: 1 })))
        .status,
      "added",
    );
  });
  test("cropped and original pictures survive reload and trimming independently", async () => {
    const { store, storage } = memory();
    const draft = await makeDraft();
    draft.originalPicture = {
      data: "original",
      filename: "original.jpg",
      bytes: 10,
      mime: "image/jpeg",
    };
    draft.capture.picture = {
      data: "crop",
      filename: "crop.jpg",
      bytes: 4,
      mime: "image/jpeg",
    };
    draft.capture.cloze = { start: 0, end: 5 };
    await store.save(draft);
    const [restored] = await new RecordingDraftStore(storage).list();
    assert.equal(restored.originalPicture?.data, "original");
    const capture = trimDraftCapture(restored);
    assert.equal(capture.picture?.data, "crop");
    assert.deepEqual(capture.cloze, { start: 0, end: 5 });
  });
  test("survives recreating the store with its original audio and edits", async () => {
    const { store, storage } = memory();
    const draft = await makeDraft();
    draft.trimStartMs = 200;
    await store.save(draft);
    assert.deepEqual(await new RecordingDraftStore(storage).list(), [draft]);
  });
  test("simultaneous recordings in two tabs do not overwrite one another", async () => {
    const { store, storage } = memory();
    const second = new RecordingDraftStore(storage);
    await Promise.all([
      store.save(await makeDraft("one")),
      second.save(await makeDraft("two")),
    ]);
    assert.equal((await store.list()).length, 2);
  });
  test("save snapshots edits before the asynchronous write", async () => {
    const { store } = memory();
    const draft = await makeDraft();
    const saving = store.save(draft);
    draft.capture.sentence = "unsaved change";
    await saving;
    assert.equal((await store.list())[0].capture.sentence, "Hello there");
  });
  test("unavailable Anki retains the complete draft", async () => {
    const { store } = memory();
    const draft = await makeDraft();
    const result = await store.send(draft, async () => ({
      status: "failed",
      reason: "offline",
    }));
    assert.equal(result.status, "failed");
    assert.deepEqual(await store.list(), [draft]);
  });
  test("unexpected transport failure also retains the draft", async () => {
    const { store } = memory();
    const draft = await makeDraft();
    await assert.rejects(
      store.send(draft, async () => {
        throw Error("disconnected");
      }),
    );
    assert.deepEqual(await store.list(), [draft]);
  });
  test("retry removes the draft only after successful delivery", async () => {
    const { store } = memory();
    const draft = await makeDraft();
    await store.send(draft, async () => ({
      status: "failed",
      reason: "offline",
    }));
    await store.send(draft, async () => ({ status: "added", noteId: 123 }));
    assert.deepEqual(await store.list(), []);
  });
  test("a duplicate stays available for explicit deletion", async () => {
    const { store } = memory();
    const draft = await makeDraft();
    await store.send(draft, async () => ({
      status: "duplicate",
      reason: "exists",
    }));
    assert.equal((await store.list()).length, 1);
    await store.remove(draft);
    assert.equal((await store.list()).length, 0);
  });
  test("double-clicking send makes only one Anki request", async () => {
    const { store } = memory();
    const draft = await makeDraft();
    let count = 0;
    const add = async () => {
      count++;
      return { status: "added" as const, noteId: 1 };
    };
    await Promise.all([store.send(draft, add), store.send(draft, add)]);
    assert.equal(count, 1);
  });
  test("quota failure never reports a durable save or starts sending", async () => {
    const { store, storage } = memory();
    storage.set = async () => {
      throw Error("quota exceeded");
    };
    let sent = false;
    await assert.rejects(
      store.send(await makeDraft(), async () => {
        sent = true;
        return { status: "added", noteId: 1 };
      }),
      /quota/,
    );
    assert.equal(sent, false);
  });
  test("retry after cleanup failure does not resend a delivered card", async () => {
    const { store, storage } = memory();
    const draft = await makeDraft();
    const remove = storage.delete;
    storage.delete = async () => {
      throw Error("storage unavailable");
    };
    let sent = 0;
    const add = async () => {
      sent++;
      return { status: "added" as const, noteId: 1 };
    };
    await assert.rejects(store.send(draft, add), /уже в Anki/);
    storage.delete = remove;
    await store.send(draft, add);
    assert.equal(sent, 1);
    assert.equal((await store.list()).length, 0);
  });
});

describe("reversible audio trimming", () => {
  test("retains the replaced screenshot through persistence and audio trimming", async () => {
    const { store, storage } = memory();
    const draft = await makeDraft();
    draft.capture.picture = {
      data: btoa("selected picture"),
      bytes: 16,
      filename: "selected.jpg",
      mime: "image/jpeg",
    };
    draft.capture.pictureTimeMs = 42_500;
    draft.trimStartMs = 400;
    draft.trimEndMs = 1400;
    await store.save(draft);
    const [restored] = await new RecordingDraftStore(storage).list();
    const capture = trimDraftCapture(restored);
    assert.deepEqual(capture.picture, draft.capture.picture);
    assert.equal(capture.pictureTimeMs, 42_500);
    assert.equal(capture.source.startMs, 10_800);
  });
  test("cuts PCM samples, updates WAV headers and maps source times at non-unit speed", async () => {
    const draft = await makeDraft();
    draft.trimStartMs = 400;
    draft.trimEndMs = 1400;
    const before = structuredClone(draft);
    const capture = trimDraftCapture(draft);
    assert.ok(draft.capture.audio);
    const original = readClipWav(draft.capture.audio);
    const trimmed = readClipWav(capture.audio);
    assert.equal(trimmed.samples.length, 1000);
    assert.equal(capture.audio.bytes, 2044);
    assert.equal(trimmed.samples[100], original.samples[500]);
    assert.equal(capture.source.startMs, 10800);
    assert.equal(capture.source.endMs, 12800);
    assert.notEqual(capture.audio.filename, draft.capture.audio.filename);
    assert.deepEqual(draft, before);
  });
  test("restores the original range after a trim", async () => {
    const draft = await makeDraft();
    draft.trimStartMs = 800;
    trimDraftCapture(draft);
    draft.trimStartMs = 0;
    assert.equal(
      readClipWav(trimDraftCapture(draft).audio).samples.length,
      2000,
    );
  });
  test("rejects reversed, too short, out-of-range and non-finite intervals", () => {
    for (const [start, end] of [
      [1000, 500],
      [0, 200],
      [-1, 500],
      [0, 2500],
      [NaN, 1000],
    ]) {
      assert.throws(() => validateTrim(start, end, 2000));
    }
  });
  test("rejects corrupted audio rather than producing a silent card", async () => {
    const draft = await makeDraft();
    assert.ok(draft.capture.audio);
    draft.capture.audio.data = btoa("broken");
    assert.throws(() => trimDraftCapture(draft), /формат/);
  });
});

describe("custom recording controls", () => {
  const bindings = { start: "alt+KeyB", stop: "ctrl+KeyE", cancel: "Escape" };
  test("custom stop is active only while recording, default Ctrl+S is released", () => {
    const event = {
      code: "KeyE",
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      metaKey: false,
    };
    assert.equal(recordingHotkey(event, true, true, bindings), "stop");
    assert.equal(recordingHotkey(event, false, true, bindings), null);
    assert.equal(
      recordingHotkey({ ...event, code: "KeyS" }, false, true, bindings),
      null,
    );
  });
  test("rejects plain letters and collisions with other actions", () => {
    assert.notEqual(validateRecordingBinding("start", "KeyA", bindings), "");
    assert.notEqual(validateRecordingBinding("stop", "KeyA", bindings), "");
    assert.notEqual(validateRecordingBinding("stop", "alt+KeyB", bindings), "");
    assert.notEqual(
      validateRecordingBinding("start", "alt+KeyS", bindings, "alt+KeyS"),
      "",
    );
    assert.equal(validateRecordingBinding("stop", "Space", bindings), "");
  });
  test("the selected cue start is retained even when recording is pressed later", () => {
    const video = Object.assign(new EventTarget(), {
      currentTime: 10,
      seeking: false,
      pause() {},
    });
    let range: number[] = [];
    const recording = new ManualRecording(
      video as unknown as HTMLVideoElement,
      (start, end) => {
        range = [start, end];
      },
      () => {},
      () => {},
      8000,
    );
    video.currentTime = 12;
    recording.stop();
    assert.deepEqual(range, [8000, 12000]);
  });
});
