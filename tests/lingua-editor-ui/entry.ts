import {
  RecordingDraftStore,
  type RecordingDraft,
} from "../../src/lingua/capture/drafts";
import { encodeWav } from "../../src/lingua/capture/wav";
import { openRecordingDraft } from "../../src/lingua/ui/recordingDraftDialog";

const report = document.createElement("pre");
report.id = "result";
document.body.append(report);
const results: string[] = [];
const check = (value: unknown, label: string) => {
  if (!value) throw Error(label);
  results.push(`PASS: ${label}`);
  report.textContent = results.join("\n");
};
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (test: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (test()) return;
    await delay(50);
  }
  throw Error("Timed out waiting for editor");
};
const base64 = async (blob: Blob) =>
  btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));

async function run() {
  try {
    const data = new Map<string, RecordingDraft>();
    let failCleanup = true;
    let writes = 0;
    const store = new RecordingDraftStore({
      list: async () => [...data.keys()],
      get: async (key) => structuredClone(data.get(key)),
      set: async (key, value) => {
        data.set(key, structuredClone(value));
      },
      delete: async (key) => {
        if (failCleanup) throw Error("synthetic cleanup failure");
        data.delete(key);
      },
    });
    const picture = document.createElement("canvas");
    picture.width = 640;
    picture.height = 360;
    const context = picture.getContext("2d")!;
    context.fillStyle = "#294965";
    context.fillRect(0, 0, 640, 360);
    context.fillStyle = "white";
    context.font = "32px sans-serif";
    context.fillText("A frame for the card", 90, 180);
    const imageData = picture.toDataURL("image/jpeg").split(",")[1];
    const wav = encodeWav(
      Float32Array.from({ length: 48000 }, (_, i) => Math.sin(i * 0.05) * 0.2),
      24000,
    );
    const draft: RecordingDraft = {
      id: "ui-test",
      durationMs: 2000,
      trimStartMs: 0,
      trimEndMs: 2000,
      capture: {
        kind: "sentence",
        sentence: "This phrase is a test.",
        sentenceTranslation: "Тестовая реплика",
        word: "",
        wordKey: "test",
        wordTranslation: "",
        wordStart: -1,
        wordEnd: -1,
        contexts: [],
        createdAt: 1,
        audio: {
          data: await base64(wav),
          bytes: wav.size,
          filename: "test.wav",
          mime: "audio/wav",
        },
        picture: {
          data: imageData,
          bytes: imageData.length,
          filename: "test.jpg",
          mime: "image/jpeg",
        },
        source: {
          title: "Test video",
          url: "https://example.com/v",
          videoId: "v",
          host: "example.com",
          startMs: 1000,
          endMs: 3000,
          language: "en",
        },
      },
    };
    report.textContent = "Opening editor";
    openRecordingDraft({
      draft,
      store,
      send: (item) => store.send(item, async () => ({
        status: "added", noteId: ++writes,
      })),
      translate: async () => "Тест",
      checkDuplicate: async () => "Эта реплика уже есть в Anki",
      onClose: () => {},
      onChanged: () => {},
    });
    const root = [...document.querySelectorAll("*")].find((node) =>
      node.shadowRoot?.querySelector(".vot-lingua-draft-editor"),
    )!.shadowRoot!;
    const editor = root.querySelector<HTMLElement>(".vot-lingua-draft-editor")!;
    const click = (text: string) => {
      const b = [...editor.querySelectorAll<HTMLButtonElement>("button")].find(
        (b) => b.textContent === text,
      );
      if (!b || b.disabled) throw Error(`Button unavailable: ${text}`);
      b.click();
    };
    check(
      editor.querySelector(".vot-lingua-waveform canvas"),
      "waveform mounts with the real editor",
    );
    await until(() =>
      [...editor.querySelectorAll("p")].some(
        (p) => p.textContent === "Эта реплика уже есть в Anki",
      ),
    );
    results.push("PASS: duplicate warning appears before sending");
    const sentence = editor.querySelector("textarea")!;
    sentence.focus();
    sentence.setSelectionRange(5, 11);
    click("Сделать пропуск из выделенного");
    await until(() => [...data.values()][0]?.capture.cloze?.start === 5);
    results.push("PASS: selected gap persists");
    sentence.value += " More.";
    sentence.dispatchEvent(new Event("input"));
    await until(
      () => [...data.values()][0]?.capture.sentence === sentence.value,
    );
    check(
      ![...data.values()][0].capture.cloze,
      "editing a sentence clears its stale gap",
    );
    const ranges = [
      ...editor.querySelectorAll<HTMLInputElement>(
        ".vot-lingua-waveform input",
      ),
    ];
    ranges[0].value = "0.4";
    ranges[0].dispatchEvent(new Event("input"));
    await until(() => [...data.values()][0]?.trimStartMs === 400);
    results.push("PASS: waveform slider updates persisted trim");
    const crop = editor.querySelector<HTMLDetailsElement>(".vot-lingua-crop")!;
    crop.open = true;
    await until(() => crop.querySelector("canvas").width === 600);
    const fields = [...crop.querySelectorAll<HTMLInputElement>("input")];
    [25, 25, 50, 50].forEach((value, i) => {
      fields[i].value = String(value);
    });
    fields[0].dispatchEvent(new Event("change"));
    click("Сохранить область");
    await until(
      () => [...data.values()][0]?.capture.picture?.filename !== "test.jpg",
    );
    const cropped = [...data.values()][0];
    check(
      cropped.originalPicture?.filename === "test.jpg",
      "crop retains the original frame",
    );
    const bitmap = await createImageBitmap(
      new Blob(
        [
          Uint8Array.from(atob(cropped.capture.picture!.data), (c) =>
            c.charCodeAt(0),
          ),
        ],
        { type: "image/jpeg" },
      ),
    );
    check(
      bitmap.width === 320 && bitmap.height === 180,
      "crop uses image pixels rather than preview dimensions",
    );
    bitmap.close();
    crop.open = true;
    await delay(300);
    click("Вернуть весь скрин");
    await until(
      () => [...data.values()][0]?.capture.picture?.filename === "test.jpg",
    );
    results.push("PASS: original screenshot restores");
    report.textContent = results.join("\n");
    click("Сохранить в Anki");
    await until(() => [...data.values()][0]?.delivery?.result?.status === "added" &&
      !sentence.disabled);
    check(writes === 1 && data.size === 1, "failed cleanup keeps the Anki receipt");
    failCleanup = false;
    sentence.value = "Manual edit after confirmation.";
    sentence.dispatchEvent(new Event("input"));
    click("Сохранить в Anki");
    await until(() => !sentence.disabled &&
      [...data.values()][0]?.capture.sentence === sentence.value);
    const saved = [...data.values()][0];
    check(writes === 1 && saved.delivery?.revision !== saved.revision,
      "editor retains new text without deleting it or sending twice");
    report.dataset.status = "passed";
  } catch (error) {
    report.textContent = `${results.join("\n")}\nFAIL: ${String(error)}`;
    report.dataset.status = "failed";
  }
}
void run();
