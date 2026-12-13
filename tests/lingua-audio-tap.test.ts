import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Node's TS runner needs an extension for this browser module's logger import.
registerHooks({
  resolve(specifier, context, next) {
    if (
      context.parentURL?.endsWith("/capture/audioTap.ts") &&
      specifier === "../../utils/debug"
    ) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});
(globalThis as unknown as { DEBUG_MODE: boolean }).DEBUG_MODE = true;
const { AudioRingTap } = await import("../src/lingua/capture/audioTap.ts");

function setup(rate = 1) {
  const media = Object.assign(new EventTarget(), {
    currentTime: 0,
    playbackRate: rate,
    paused: false,
    seeking: false,
    readyState: 4,
  });
  const processor = {
    connect() {},
    disconnect() {},
    onaudioprocess: null as ((event: unknown) => void) | null,
  };
  const source = { connect() {}, disconnect() {} };
  const context = {
    sampleRate: 48_000,
    destination: {},
    createScriptProcessor: () => processor,
    createGain: () => ({ ...source, gain: { value: 0 } }),
  };
  const tap = new AudioRingTap({
    audioContext: context as unknown as AudioContext,
    sourceNode: source as unknown as AudioNode,
    media: media as unknown as HTMLMediaElement,
    historySeconds: 2,
  });
  assert.equal(tap.start(), true);
  const block = (amplitude = 0.25, advance = true) => {
    if (advance) media.currentTime += (4096 / 48000) * media.playbackRate;
    processor.onaudioprocess?.({
      inputBuffer: {
        length: 4096,
        numberOfChannels: 1,
        getChannelData: () => new Float32Array(4096).fill(amplitude),
      },
    });
  };
  return { tap, media, block };
}

test("a long pause cannot replace the captured sentence with silence", () => {
  const { tap, media, block } = setup();
  for (let i = 0; i < 12; i++) block();
  const before = tap.extract(100, 900, 0, 0);
  assert.ok(before);
  media.paused = true;
  for (let i = 0; i < 100; i++) block(0, false);
  assert.deepEqual(tap.extract(100, 900, 0, 0), before);
  tap.stop();
});

test("buffering callbacks at a stationary playhead do not fill history", () => {
  const { tap, block } = setup();
  block();
  const before = tap.bufferedSeconds;
  for (let i = 0; i < 100; i++) block(0, false);
  assert.equal(tap.bufferedSeconds, before);
  tap.stop();
});

test("a seek drops obsolete timestamps and the stale readiness signal", () => {
  const { tap, media, block } = setup();
  for (let i = 0; i < 12; i++) block();
  assert.equal(tap.hasRecentSignal, true);
  media.dispatchEvent(new Event("seeking"));
  assert.equal(tap.bufferedSeconds, 0);
  assert.equal(tap.hasRecentSignal, false);
  assert.equal(tap.extract(100, 900, 0, 0), null);
  tap.stop();
});

test("audio at 2x maps source timestamps to the correct number of samples", () => {
  const { tap, block } = setup(2);
  for (let i = 0; i < 12; i++) block();
  const clip = tap.extract(200, 1800, 0, 0);
  assert.ok(clip);
  assert.equal(clip.samples.length, 38400);
  assert.ok(Math.abs(clip.startMs - 200) < 0.1);
  assert.ok(Math.abs(clip.endMs - 1800) < 0.1);
  tap.stop();
});

test("a running but silent source is not reported ready", () => {
  const { tap, block } = setup();
  for (let i = 0; i < 12; i++) block(0);
  assert.equal(tap.isRunning, true);
  assert.equal(tap.hasRecentSignal, false);
  block();
  assert.equal(tap.hasRecentSignal, true);
  tap.stop();
});
