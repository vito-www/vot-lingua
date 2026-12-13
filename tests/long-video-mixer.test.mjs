import assert from "node:assert/strict";
import test from "node:test";
import { openLongVideo, closeLongVideo } from "../src/longVideo/player.js";

// Exercise the real panel, part selection, mixer and player. Only the DOM,
// transport and media clocks are synthetic; no files or network are needed.
class Element extends EventTarget {
  style = {};
  attrs = new Set();
  append(...items) { for (const item of items) item.parentNode = this; }
  attachShadow() { return new Element(); }
  setAttribute(name) { this.attrs.add(name); }
  toggleAttribute(name, on) { if (on) this.attrs.add(name); else this.attrs.delete(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  closest() { return null; }
  remove() { this.parentNode = null; }
  focus() {}
  emit(name) { this.dispatchEvent(new Event(name)); }
}

async function scenario(course, check) {
  const elements = [], tracks = [], requests = [];
  class Track extends Element {
    constructor() {
      super();
      Object.assign(this, { paused: true, seeking: false, readyState: 4,
        ended: false, currentTime: 0, duration: 10800 });
      tracks.push(this);
    }
    load() {}
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; this.onpause?.(); }
  }
  const doc = new Element();
  doc.createElement = (tag) => {
    const node = Object.assign(new Element(), { tag });
    elements.push(node);
    return node;
  };
  const id = course ? "gmuTjeQUbTM" : "test";
  const video = Object.assign(new Element(), {
    currentTime: course ? 19344 : 90, volume: 0.8, readyState: 4,
    duration: 86400, playbackRate: 1, muted: false, paused: false,
    seeking: false, ended: false, isConnected: true, currentSrc: "fake",
    parentElement: new Element(),
  });
  const handler = {
    video, videoData: { videoId: id },
    votClient: { async translateVideo({ videoData }) {
      requests.push(videoData.url);
      return { status: 1, translated: true, url: "mock:" + requests.length };
    } },
    proxifyAudio: url => url, unproxifyAudio: url => url,
  };
  const globals = { document: doc, window: new Element(), Audio: Track,
    location: { href: "https://www.youtube.com/watch?v=" + id },
    getComputedStyle: () => ({ position: "relative" }) };
  const saved = new Map();
  try {
    for (const [name, value] of Object.entries(globals)) {
      saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { value, configurable: true });
    }
    openLongVideo(handler, handler.videoData, "en", "ru");
    if (!course) {
      const file = elements.find(node => node.type === "file");
      const parts = Array.from({ length: 8 }, (_, i) => ({
        start: i * 10800, end: (i + 1) * 10800, url: "https://example.invalid/" + i + ".mp4",
      }));
      file.files = [{ size: 900, text: async () => JSON.stringify({ format: "vot-parts-v1", parts }) }];
      file.emit("change");
    }
    await new Promise(resolve => setImmediate(resolve));
    const [voice, original] = elements.filter(el => el.type === "range");
    const panel = elements.find(el => el.tag === "section");
    const close = elements.find(el => el.title === "Остановить озвучку");
    const track = tracks[0];
    track.onloadedmetadata();
    assert.equal(video.volume, 0.8, "metadata alone must not duck");
    track.onplaying();
    assert.equal(video.volume, 0.096);
    assert.equal(track.volume, 0.8);
    await check({ track, tracks, video, requests, panel, original, voice, close });
  } finally {
    closeLongVideo(handler);
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

test("CS50: drift seek and buffering recover without another playing event", () =>
  scenario(true, ({ track, video, panel }) => {
    assert.equal(track.currentTime, 3266);
    video.currentTime += 2;
    video.emit("timeupdate");
    assert.equal(track.currentTime, 3268);
    track.seeking = true;
    track.onseeking();
    assert.equal(video.volume, 0.8);
    track.seeking = false;
    track.onseeked?.();
    track.ontimeupdate?.();
    assert.equal(video.volume, 0.8, "seek with no progress must not duck");
    track.currentTime += 0.1;
    track.ontimeupdate?.();
    assert.equal(video.volume, 0.096, "restore ducking after seek");
    assert.ok(panel.attrs.has("data-playing"));
    track.readyState = 2;
    track.onwaiting();
    track.ontimeupdate?.();
    assert.equal(video.volume, 0.8, "waiting restores original");
    track.readyState = 4;
    track.oncanplay?.();
    track.ontimeupdate?.();
    assert.equal(video.volume, 0.8, "canplay with no progress must not duck");
    track.currentTime += 0.1;
    track.ontimeupdate?.();
    assert.equal(video.volume, 0.096, "restore ducking after waiting");
    video.emit("waiting");
    track.onplaying();
    assert.equal(video.volume, 0.8);
    video.emit("canplay");
    track.onplaying();
    assert.equal(video.volume, 0.096);
    video.paused = true;
    video.emit("pause");
    track.ontimeupdate?.();
    assert.equal(video.volume, 0.8);
  }));

test("24h: chapter boundary, stale events, muted original and error", () =>
  scenario(false, async ({ track, tracks, video, requests, original }) => {
    original.value = "0";
    original.emit("input");
    video.emit("volumechange");
    assert.equal(video.volume, 0);
    assert.equal(track.volume, 0.8);
    video.currentTime = 10800;
    video.emit("timeupdate");
    assert.equal(video.volume, 0.8);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests, ["https://example.invalid/0.mp4", "https://example.invalid/1.mp4"]);
    const next = tracks[1];
    next.onloadedmetadata();
    next.onplaying();
    assert.equal(next.currentTime, 0);
    track.onwaiting();
    track.onseeked?.();
    assert.equal(video.volume, 0);
    next.onerror();
    assert.equal(video.volume, 0.8);
    next.onplaying();
    assert.equal(video.volume, 0.8);
  }));

test("manual master volume, mute, voice slider, end and close", () =>
  scenario(false, ({ track, video, voice, close }) => {
    video.volume = 0.5;
    video.emit("volumechange");
    assert.equal(track.volume, 0.5);
    assert.equal(video.volume, 0.06);
    video.muted = true;
    video.emit("volumechange");
    assert.equal(track.muted, true);
    assert.equal(video.volume, 0.5);
    video.muted = false;
    video.emit("volumechange");
    voice.value = "0";
    voice.emit("input");
    assert.equal(track.volume, 0);
    assert.equal(video.volume, 0.5);
    voice.value = "100";
    voice.emit("input");
    track.ended = true;
    track.onended();
    assert.equal(video.volume, 0.5);
    track.ended = false;
    track.onplaying();
    assert.equal(video.volume, 0.06);
    close.emit("click");
    assert.equal(video.volume, 0.5);
    track.onplaying();
    assert.equal(video.volume, 0.5);
  }));

test("24h: all eight parts, rewind, rate change and end of video", () =>
  scenario(false, async ({ tracks, video, requests }) => {
    video.playbackRate = 1.5;
    for (let i = 1; i < 8; i++) {
      video.currentTime = i * 10800 + 12;
      video.emit("timeupdate");
      assert.equal(video.volume, 0.8);
      await new Promise(resolve => setImmediate(resolve));
      const track = tracks.at(-1);
      track.onloadedmetadata();
      track.onplaying();
      assert.equal(track.currentTime, 12);
      assert.equal(track.playbackRate, 1.5);
      assert.equal(video.volume, 0.096);
    }
    assert.equal(requests.length, 8);
    video.seeking = true;
    video.emit("seeking");
    assert.equal(video.volume, 0.8);
    video.currentTime = 10801;
    video.seeking = false;
    video.emit("seeked");
    const back = tracks.at(-1);
    back.onloadedmetadata();
    back.onplaying();
    assert.equal(requests.length, 8, "rewind uses cached translation");
    assert.equal(back.currentTime, 1);
    assert.equal(video.volume, 0.096);
    video.currentTime = 86400;
    video.ended = true;
    video.emit("ended");
    assert.equal(video.volume, 0.8);
    assert.equal(back.paused, true);
  }));
