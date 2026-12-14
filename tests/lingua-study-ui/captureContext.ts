import {
  type RecordingDraft,
  RecordingDraftStore,
} from "../../src/lingua/capture/drafts";
import { lingua } from "../../src/lingua/runtime";

export async function checkCaptureContext(
  check: (ok: unknown, label: string) => void,
) {
  // Exercise the real mineCurrentLine (Alt+S) and queue, with no network or Anki.
  const runtime = Reflect.construct(lingua.constructor, []) as typeof lingua;
  const drafts = new Map<string, RecordingDraft>();
  const store = new RecordingDraftStore({
    list: async () => [...drafts.keys()],
    get: async (key) => drafts.get(key),
    set: async (key, value) => {
      drafts.set(key, structuredClone(value));
    },
    delete: async (key) => {
      drafts.delete(key);
    },
  });
  const video = document.createElement("video");
  let time = 0.6;
  let playing = false;
  let src = "synthetic:A";
  Object.defineProperties(video, {
    currentTime: { get: () => time },
    paused: { get: () => !playing },
    currentSrc: { get: () => src },
  });
  const track = (text: string) =>
    ({
      subtitles: [
        { text, startMs: 200, durationMs: 1100 },
        { text: text + " next", startMs: 1300, durationMs: 900 },
      ],
    }) as unknown as Parameters<typeof runtime.setSubtitles>[0];
  const a = track("Original cue");
  const b = track("Nouvelle réplique");
  const noop = () => {};
  const waitFrames = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  let translated = 0;
  let preview: RecordingDraft | undefined;
  let status = "";
  let onTranslate = noop;
  let translation: Promise<{ text: string; failure: string }> = Promise.resolve(
    { text: "original translation", failure: "" },
  );
  Object.assign(runtime, {
    video,
    recordingDrafts: store,
    ensureTap: noop,
    ensurePlayback: noop,
    ensureDualSubtitles: noop,
    ensureListenFirst: noop,
    refreshKnownWords: noop,
    updateRecordingToolbar: noop,
    confirmSilentMining: () => true,
    previewCapture: (item: RecordingDraft) => {
      preview = item;
    },
    showRecordingStatus: (message: string) => {
      status = message;
    },
    resolveLineTranslation: () => {
      translated++;
      onTranslate();
      return translation;
    },
  });

  runtime.setSubtitles(a, "en");
  const duringFrame = runtime.mineCurrentLine();
  runtime.setSubtitles(b, "fr");
  await duringFrame;
  check(
    !drafts.size && translated === 0 && status.includes("отменён"),
    "Alt+S discards capture if the track changes while capturing the frame",
  );

  let extracted = 0;
  Object.assign(runtime, {
    tap: {
      extract: () => {
        extracted++;
        return undefined;
      },
    },
  });
  runtime.setSubtitles(a, "en");
  playing = true;
  onTranslate = () => {
    queueMicrotask(() => {
      src = "synthetic:B";
    });
  };
  await runtime.mineCurrentLine();
  check(
    !drafts.size && !extracted && status.includes("отменён"),
    "Alt+S discards capture if the same video element changes media while waiting for audio",
  );

  // Switching away and back still invalidates work started on the earlier track.
  src = "synthetic:A";
  onTranslate = () => {
    queueMicrotask(() => {
      runtime.setSubtitles(b, "fr");
      runtime.setSubtitles(a, "en");
    });
  };
  await runtime.mineCurrentLine();
  check(
    !drafts.size && !extracted,
    "Alt+S rejects a track replaced and restored during capture",
  );

  playing = false;
  time = 0.6;
  onTranslate = noop;
  Object.assign(runtime, { tap: null });
  await runtime.mineCurrentLine();
  const [normal] = await store.list();
  check(
    drafts.size === 1 &&
      normal.capture.sentence === "Original cue" &&
      normal.capture.sentenceTranslation === "original translation" &&
      normal.capture.source.language === "en" &&
      preview?.id === normal.id,
    "Alt+S still saves and previews a matching sentence, language and translation",
  );

  preview = undefined;
  let finish!: (value: { text: string; failure: string }) => void;
  translation = new Promise((resolve) => {
    finish = resolve;
  });
  const late = runtime.mineCurrentLine();
  for (let i = 0; i < 10 && drafts.size !== 2; i++) await waitFrames();
  check(
    drafts.size === 2,
    "Alt+S saves the draft before waiting for translation",
  );
  runtime.setSubtitles(b, "fr");
  finish({ text: "late original translation", failure: "" });
  await late;
  const saved = await store.list();
  check(
    saved.some(
      (item) =>
        item.capture.sentenceTranslation === "late original translation" &&
        item.capture.sentence === "Original cue" &&
        item.capture.source.language === "en",
    ) && !preview,
    "late translation updates only the original saved draft and opens no preview on the new track",
  );
}
