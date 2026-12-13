import { openLongVideo, closeLongVideo } from "../../src/longVideo/player.js";
import { createShadowMount } from "../../src/ui/shadowMount";
import VOTButton from "../../src/ui/components/votButton";
import { createRecordingToolbar } from "../../src/lingua/ui/recordingToolbar";
import { createStudyToolbar } from "../../src/lingua/ui/studyToolbar";
import { RECORDING_BINDINGS } from "../../src/lingua/capture/manualRecording";
// 100,000 silent MPEG-2.5 Layer III frames at 8 kHz, 8 kbit/s.
// Header + zero side information, 576 samples/frame: two real hours in 7.2 MB.
function silence() {
  const bytes = new Uint8Array(7200000);
  for (let i = 0; i < bytes.length; i += 72) bytes.set([255, 227, 24, 192], i);
  return new Blob([bytes], { type: "audio/mpeg" });
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (test, message) => {
  for (let i = 0; i < 1600; i++) {
    if (test()) return;
    await wait(25);
  }
  throw Error("Timeout: " + message + ". " + window.inspectUI?.());
};
const report = [];
function check(ok, message) {
  if (!ok) throw Error(message);
  report.push(message);
}
window.fetch = async (url, opts) => {
  if (opts.credentials !== "omit" || opts.redirect !== "error" || opts.cache !== "no-store") throw Error("policy");
  const audio = silence();
  return new Response(audio, { status: 200, headers: { "content-type": "audio/mpeg" } });
};
const parent = document.createElement("div");
parent.style.cssText = "position:fixed;left:0;top:0;width:320px;height:180px";
document.body.append(parent);
const mount = createShadowMount({
  parent, rootClasses: ["vot-overlay-root"],
  rootStyles: { position: "relative", width: "100%", height: "100%" },
  hostStyles: { position: "absolute", inset: "0" },
});
const button = new VOTButton({ labelHtml: "Перевести видео", position: "right" });
mount.root.append(button.container);
const noop = () => {};
const anchor = button.linguaControls;
const study = createStudyToolbar(anchor, {
  mode: noop, replay: noop, practice: noop, translate: noop, capture: noop,
  drafts: noop, ask: noop, setup: noop, ruleNote: noop, phraseLink: noop,
});
const record = createRecordingToolbar(anchor, {
  start: noop, stop: noop, cancel: noop, drafts: noop, checkAnki: noop, fromCueStart: noop,
});
study.update("listen", true, false, "Alt+S", true);
record.update({ status: "", anki: "", recording: false, busy: false, canRecord: true,
  fromCueStart: false, bindings: RECORDING_BINDINGS });
let root;
const attach = Element.prototype.attachShadow;
Element.prototype.attachShadow = function (opts) {
  const result = attach.call(this, opts);
  if (this.className === "vot-lingua-toolbar-panel") root = result;
  return result;
};
const video = Object.assign(new EventTarget(), {
  currentTime: 0, duration: 86400, volume: .8, playbackRate: 1, muted: false, paused: true,
  seeking: false, ended: false, readyState: 4, isConnected: true, currentSrc: "fake",
  parentElement: parent, closest: () => parent,
});
const requests = [];
let behavior;
const handler = {
  video, videoData: { videoId: "fixture" }, uiManager: { votOverlayView: { votButton: button } },
  votClient: { async translateVideo({ videoData }) {
    const index = Number(new URL(videoData.url).pathname.slice(1));
    requests.push(index);
    if (index === 7 && behavior === "offline") { window.dispatchEvent(new Event("offline")); throw Error("offline"); }
    if (behavior === "abort" || (index === 7 && behavior === "pending")) return new Promise(() => {});
    return { status: 1, translated: true, url: "https://vtrans.s3-private.mds.yandex.net/tts/prod/" + index + "?key=hidden-secret" };
  } },
  proxifyAudio: url => url, unproxifyAudio: url => url,
};
const progress = () => root.querySelector("[aria-live]").textContent;
const summary = () => anchor.querySelector(".vot-long-video summary");
const buttonNamed = name => [...root.querySelectorAll("button")].find(b => !b.hidden && b.textContent === name);
window.inspectUI = () => JSON.stringify({ requests, progress: progress(), text: root.querySelector("section").innerText,
  summary: summary()?.textContent });
async function open(target = "ru", salt = "") {
  requests.length = 0;
  openLongVideo(handler, handler.videoData, "en", target);
  const input = root.querySelector("input[type=file]");
  const parts = Array.from({ length: 12 }, (_, i) => ({
    start: i * 7200, end: (i + 1) * 7200, url: "https://test.invalid/" + i + "?sig=never-store" + salt,
  }));
  const files = new DataTransfer();
  files.items.add(new File([JSON.stringify({ format: "vot-parts-v1", parts })], "parts.json"));
  input.files = files.files;
  input.dispatchEvent(new Event("change"));
  await until(() => buttonNamed("Локальные части"), "open");
  buttonNamed("Локальные части").click();
  await until(() => progress().includes("Сохранено"), "scan");
  check(requests.length === 0, "no automatic translation");
}
async function mutate() {
  const db = await new Promise(resolve => {
    const req = indexedDB.open("vot-long-audio-v1");
    req.onsuccess = () => resolve(req.result);
  });
  const tx = db.transaction("parts", "readwrite");
  const cursor = tx.objectStore("parts").openCursor();
  cursor.onsuccess = () => {
    const item = cursor.result;
    if (!item) return;
    const value = item.value;
    if (/never-store|hidden-secret|https:\/\/test/.test(JSON.stringify([value, item.key]))) throw Error("secret");
    if (item.key[1] === 1) item.delete();
    if (item.key[1] === 3) item.update({ ...value, expires: Date.now() - 1 });
    if (item.key[1] === 5) item.update({ ...value, audio: new Blob(["broken"]) });
    item.continue();
  };
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
  db.close();
}
window.audioFixture = () => silence.toString();
window.mutateFixture = () => mutate.toString();
window.runPhase = async phase => {
  await open();
  if (phase === 1) {
    check(summary().textContent === "0/12", "new archive");
    for (const width of [320, 375, 640, 960]) {
      const height = Math.round(width * 9 / 16);
      Object.assign(parent.style, { width: width + "px", height: height + "px" });
      const rects = [button.subtitlesButton, summary(), ...anchor.querySelectorAll("details:not(.vot-long-video) summary"),
        button.pipButton, button.menuButton].map(el => el.getBoundingClientRect());
      const info = rects.map(r => [r.x, r.y, r.width, r.height]);
      check(rects.every((r,i) => r.width > 0 && r.left >= (rects[i-1]?.right || 0) - 0.1 &&
        r.right <= width && Math.abs(r.top - rects[0].top) < 1), "toolbar " + width + " " + JSON.stringify(info));
      const b = summary().nextElementSibling.getBoundingClientRect();
      check(b.left >= 0 && b.right <= width && b.bottom <= height && b.width > 0 && b.height > 0,
        "menu " + width + " " + JSON.stringify(b.toJSON()));
    }
    const host = summary().parentElement;
    host.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    check(!host.open && mount.shadowRoot.activeElement === summary(), "escape & focus");
    host.open = true;
    await parent.requestFullscreen();
    check(document.fullscreenElement === parent && parent.contains(mount.host) && host.isConnected, "fullscreen keeps the same controls");
    await document.exitFullscreen();
    behavior = "offline";
    buttonNamed("Подготовить все").click();
    await until(() => buttonNamed("Продолжить"), "network pause");
    check(summary().textContent === "7/12", "7 commits before offline");
    check(requests.join() === "0,1,2,3,4,5,6,7", "sequential, no duplicate");
    behavior = "pending";
    buttonNamed("Продолжить").click();
    await until(() => requests.length === 9, "in flight before browser exit");
    check(requests[8] === 7 && summary().textContent === "7/12", "in flight is not a commit");
  } else if (phase === 2) {
    check(summary().textContent === "7/12", "restart at 7/12");
    await until(() => root.querySelector("[role=status]").textContent.includes("перевод готов"), "real audio from recovered blob");
    buttonNamed("Продолжить").click();
    await until(() => summary().textContent === "12/12", "completion");
    check(requests.join() === "7,8,9,10,11", "only unfinished parts");
    closeLongVideo(handler);

  } else {
    check(summary().textContent === "9/12", "deleted, expired, corrupt removed");
    buttonNamed("Продолжить").click();
    await until(() => summary().textContent === "12/12", "repair");
    check(requests.join() === "1,3,5", "repair holes only");
    closeLongVideo(handler);
    await open("fr");
    check(summary().textContent === "0/12", "different target");
    closeLongVideo(handler);
    await open("ru", "changed");
    check(summary().textContent === "0/12", "different source");
    behavior = "abort";
    buttonNamed("Подготовить все").click();
    await until(() => requests.length === 1, "manual pause");
    buttonNamed("Пауза").click();
    await until(() => buttonNamed("Продолжить"), "manual cancellation");
    check(summary().textContent === "0/12", "manual pause does not mark pending data as ready");
    closeLongVideo(handler);
    await open();
    check(summary().textContent === "12/12", "changed source did not erase original");
    await until(() => buttonNamed("Очистить"), "ready to clear");
    buttonNamed("Очистить").click();
    await until(() => summary().textContent === "0/12", "clear recording");
    check(!buttonNamed("Очистить"), "user-confirmed clear");
    closeLongVideo(handler);
    check(button.translateButton.getBoundingClientRect().width > 0 && !summary(), "normal controls restored");
  }
  return report;
};
