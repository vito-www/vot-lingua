import test from "node:test";
import assert from "node:assert/strict";
import { audioSource, registerArchive } from "../src/extension/background/long-archive.js";
import { jobHash, interruptible } from "../src/longVideo/resume.js";

test("only direct VOT HTTPS audio is eligible for a checkpoint", () => {
  const valid = "https://vtrans.s3-private.mds.yandex.net/tts/prod/id.mp3?sig=temporary";
  assert.equal(audioSource(valid), valid);
  for (const invalid of ["http://localhost/tts/prod/a", "https://192.168.0.1/tts/prod/x",
    valid.replace("https:", "http:"), valid.replace(".net/", ".net.example.org/"),
    valid.replace(".net/", ".net:8443/"), valid.replace("//", "//user@"),
    valid.replace("prod/", "prod/../"), valid.replace("prod", "test"),
    valid + "#opaque", valid.replace("id", "%2fextra")])
    assert.throws(() => audioSource(invalid));
});

test("reject non-tab, opaque, mismatched and external archive senders", () => {
  let accept;
  registerArchive({ id: "local", onConnect: { addListener(fn) { accept = fn; } } }, String);
  const sender = { id: "local", origin: "https://example.test", url: "https://example.test/watch", tab: { id: 5 } };
  for (const untrusted of [{ tab: null }, { origin: "null" }, { id: "external" },
    { origin: "https://other.test" }, { url: "about:blank" }, { url: undefined }]) {
    let rejected = false;
    accept({ name: "vot-long-v1", sender: { ...sender, ...untrusted }, disconnect() { rejected = true; } });
    assert.equal(rejected, true);
  }
});

test("opaque source identity includes order, source, times, video and language pair", async () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { configurable: true, value: { origin: "https://test.invalid" } });
  try {
    const source = [{ start: 0, end: 7200, url: "https://example.test/file?secret=hidden" },
      { start: 7200, end: 14400, url: "https://example.test/next" }];
    const hash = () => jobHash("id", source, "en", "ru");
    const result = await hash();
    assert.match(result, /^[a-f0-9]{64}$/);
    assert.equal(await hash(), result);
    for (const other of [jobHash("id", source, "es", "ru"), jobHash("id", source, "en", "fr"),
      jobHash("other", source, "en", "ru"), jobHash("id", source.toReversed(), "en", "ru"),
      jobHash("id", [{ ...source[0], end: 7201 }, source[1]], "en", "ru"),
      jobHash("id", [{ ...source[0], url: "https://other.test/video" }, source[1]], "en", "ru")])
      assert.notEqual(await other, result);
  } finally {
    if (old) Object.defineProperty(globalThis, "location", old);
    else delete globalThis.location;
  }
});

test("pause ignores a late SDK result and does not wait indefinitely", async () => {
  const controller = new AbortController();
  const deferred = Promise.withResolvers();
  const result = interruptible(deferred.promise, controller.signal);
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  deferred.resolve("late");
});
