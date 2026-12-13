/** Wait for a decoded frame; assigning currentTime alone can capture the old shot. */
function seekFrame(video: HTMLVideoElement, seconds: number): Promise<void> {
  if (
    !video.seeking &&
    video.readyState >= 2 &&
    Math.abs(video.currentTime - seconds) < 0.01
  ) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      video.removeEventListener("seeked", ready);
      video.removeEventListener("loadeddata", ready);
      video.removeEventListener("error", failed);
      video.removeEventListener("emptied", failed);
    };
    const ready = () => {
      if (
        video.seeking ||
        video.readyState < 2 ||
        Math.abs(video.currentTime - seconds) > 0.05
      )
        return;
      cleanup();
      resolve();
    };
    const failed = () => {
      cleanup();
      reject(new Error("Не удалось загрузить выбранный кадр видео"));
    };
    const timeout = setTimeout(failed, 4000);
    video.addEventListener("seeked", ready);
    video.addEventListener("loadeddata", ready);
    video.addEventListener("error", failed);
    video.addEventListener("emptied", failed);
    try {
      video.currentTime = seconds;
    } catch {
      failed();
    }
  });
}

/** Temporarily select a frame, keeping the draft's audio and the viewing position intact. */
export async function withPausedVideoFrame<T>(
  video: HTMLVideoElement,
  timeMs: number,
  capture: () => Promise<T>,
): Promise<T> {
  const seconds = timeMs / 1000;
  if (
    !Number.isFinite(seconds) ||
    seconds < 0 ||
    (Number.isFinite(video.duration) && seconds > video.duration)
  ) {
    throw new Error("Выберите момент внутри видео");
  }
  const previousTime = video.currentTime;
  video.pause();
  try {
    await seekFrame(video, seconds);
    return await capture();
  } finally {
    video.pause();
    if (Math.abs(video.currentTime - previousTime) >= 0.01) {
      await seekFrame(video, previousTime);
    }
  }
}
