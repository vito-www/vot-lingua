import assert from "node:assert/strict";
import { test } from "node:test";
import { withPausedVideoFrame } from "../src/lingua/capture/seekFrame.ts";

class Video extends EventTarget {
  private time = 10;
  duration = 100;
  seeking = false;
  readyState = 4;
  paused = false;
  get currentTime() {
    return this.time;
  }
  set currentTime(value: number) {
    this.time = value;
    this.seeking = true;
    queueMicrotask(() => {
      this.seeking = false;
      this.dispatchEvent(new Event("seeked"));
    });
  }
  pause() {
    this.paused = true;
  }
}

test("captures the selected decoded frame and restores the viewing position", async () => {
  const video = new Video();
  const result = await withPausedVideoFrame(
    video as unknown as HTMLVideoElement,
    42_500,
    async () => {
      assert.equal(video.currentTime, 42.5);
      assert.equal(video.seeking, false);
      assert.equal(video.paused, true);
      return "selected image";
    },
  );
  assert.equal(result, "selected image");
  assert.equal(video.currentTime, 10);
  assert.equal(video.paused, true);
});

test("a capture failure still restores the video without replacing the picture", async () => {
  const video = new Video();
  await assert.rejects(
    withPausedVideoFrame(
      video as unknown as HTMLVideoElement,
      35_000,
      async () => {
        throw new Error("capture blocked");
      },
    ),
    /capture blocked/,
  );
  assert.equal(video.currentTime, 10);
});

test("rejects invalid timestamps before moving the video or capturing", async () => {
  const video = new Video();
  let captured = false;
  for (const timeMs of [-1, NaN, 101_000]) {
    await assert.rejects(
      withPausedVideoFrame(
        video as unknown as HTMLVideoElement,
        timeMs,
        async () => {
          captured = true;
        },
      ),
      /внутри видео/,
    );
  }
  assert.equal(captured, false);
  assert.equal(video.currentTime, 10);
});

test("a frame at the current position does not wait for an unnecessary seek event", async () => {
  const video = new Video();
  assert.equal(
    await withPausedVideoFrame(
      video as unknown as HTMLVideoElement,
      10_000,
      async () => "current",
    ),
    "current",
  );
  assert.equal(video.seeking, false);
});
