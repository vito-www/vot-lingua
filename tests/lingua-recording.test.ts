import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  MAX_RECORDING_MS,
  ManualRecording,
  recordingHotkey,
  recordingSentence,
} from "../src/lingua/capture/manualRecording.ts";
import type { SubtitleLine } from "../src/types/subtitles.ts";

class Video extends EventTarget {
  currentTime = 10;
  seeking = false;
  paused = false;
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }
}

function setup() {
  const video = new Video();
  const finished: number[][] = [];
  const cancelled: string[] = [];
  const recording = new ManualRecording(
    video as unknown as HTMLVideoElement,
    (start, end) => finished.push([start, end]),
    (reason) => cancelled.push(reason),
    () => {},
  );
  return { video, recording, finished, cancelled };
}

describe("manual video recording", () => {
  test("stops once, uses video time and pauses the player", () => {
    const { video, recording, finished } = setup();
    video.currentTime = 12.5;
    recording.stop();
    recording.stop();
    video.dispatchEvent(new Event("ended"));
    assert.deepEqual(finished, [[10_000, 12_500]]);
    assert.equal(video.paused, true);
  });

  test("a player pause finishes the interval", () => {
    const { video, finished } = setup();
    video.currentTime = 11;
    video.pause();
    assert.deepEqual(finished, [[10_000, 11_000]]);
  });

  test("the end of a video finishes the interval", () => {
    const { video, finished } = setup();
    video.currentTime = 15;
    video.dispatchEvent(new Event("ended"));
    assert.deepEqual(finished, [[10_000, 15_000]]);
  });

  test("the time limit saves once and releases its timer", (t) => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    t.mock.timers.enable({ apis: ["setInterval"] });
    const { video, finished } = setup();
    video.currentTime = 70;
    now = MAX_RECORDING_MS;
    t.mock.timers.tick(MAX_RECORDING_MS);
    t.mock.timers.tick(MAX_RECORDING_MS);
    assert.deepEqual(finished, [[10_000, 70_000]]);
    assert.equal(video.paused, true);
  });

  test("a seek cancels without saving, and removes listeners", () => {
    const { video, recording, finished, cancelled } = setup();
    video.dispatchEvent(new Event("seeking"));
    video.pause();
    recording.stop();
    assert.deepEqual(finished, []);
    assert.equal(cancelled.length, 1);
  });

  test("a pending seek cannot be saved before the seeking event", () => {
    const { video, recording, finished, cancelled } = setup();
    video.seeking = true;
    recording.stop();
    assert.deepEqual(finished, []);
    assert.equal(cancelled.length, 1);
  });

  test("cancel and source replacement never save a card", () => {
    for (const reason of ["escape", "emptied"]) {
      const { video, recording, finished, cancelled } = setup();
      if (reason === "escape") recording.cancel();
      else video.dispatchEvent(new Event("emptied"));
      recording.stop();
      assert.deepEqual(finished, []);
      assert.equal(cancelled.length, 1);
      assert.equal(video.paused, false);
    }
  });
});

describe("recording keys and transcript", () => {
  const key = (code: string, ctrlKey = false) => ({
    code,
    ctrlKey,
    shiftKey: false,
    altKey: false,
    metaKey: false,
  });

  test("reserves Ctrl+S only for an available recording context", () => {
    assert.equal(recordingHotkey(key("KeyS", true), false, true), "start");
    assert.equal(recordingHotkey(key("KeyS", true), false, false), null);
    assert.equal(
      recordingHotkey({ ...key("KeyS", true), shiftKey: true }, false, true),
      null,
    );
    assert.equal(
      recordingHotkey({ ...key("KeyS", true), metaKey: true }, false, true),
      null,
    );
  });

  test("Space and Escape belong to the player outside recording", () => {
    assert.equal(recordingHotkey(key("Space"), false, true), null);
    assert.equal(recordingHotkey(key("Escape"), false, true), null);
    assert.equal(recordingHotkey(key("Space"), true, true), "stop");
    assert.equal(recordingHotkey(key("Escape"), true, true), "cancel");
    assert.equal(recordingHotkey(key("Space", true), true, true), null);
  });

  test("includes overlapping cues, excluding adjacent boundary cues", () => {
    const lines = ["before", " first ", "second", "after"].map(
      (text, i) =>
        ({
          text,
          startMs: i * 1000,
          durationMs: 1000,
          tokens: [],
          speakerId: "",
        }) satisfies SubtitleLine,
    );
    assert.equal(recordingSentence(lines, 1000, 3000), "first second");
    assert.equal(recordingSentence(lines, 1500, 2100), "first second");
    assert.equal(recordingSentence(lines, 5000, 6000), "");
  });
});
