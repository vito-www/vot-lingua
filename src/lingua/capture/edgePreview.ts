export function edgeWindow(
  durationSeconds: number,
  edge: "start" | "end",
): [number, number] {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0)
    throw new Error("Нет звука для прослушивания");
  return edge === "start"
    ? [0, Math.min(1.5, durationSeconds)]
    : [Math.max(0, durationSeconds - 1.5), durationSeconds];
}

/** Replaces the previous audition; never leaves a stale boundary on normal playback. */
export function createEdgePreview(
  audio: HTMLAudioElement,
  report: (error: unknown) => void,
) {
  let stopAt: number | null = null;
  let ready: (() => void) | null = null;
  const clear = () => {
    if (ready) audio.removeEventListener("loadedmetadata", ready);
    ready = null;
    stopAt = null;
  };
  const tick = () => {
    if (stopAt !== null && audio.currentTime >= stopAt) {
      audio.pause();
      clear();
    }
  };
  const ended = () => clear();
  audio.addEventListener("timeupdate", tick);
  audio.addEventListener("ended", ended);
  audio.addEventListener("error", ended);
  return {
    play(durationSeconds: number, edge: "start" | "end") {
      clear();
      audio.pause();
      const [from, to] = edgeWindow(durationSeconds, edge);
      ready = () => {
        ready = null;
        stopAt = to;
        audio.currentTime = from;
        void audio.play().catch((error) => {
          clear();
          report(error);
        });
      };
      if (audio.readyState >= 1) ready();
      else audio.addEventListener("loadedmetadata", ready, { once: true });
    },
    cancel() {
      clear();
      audio.pause();
    },
    dispose() {
      clear();
      audio.pause();
      audio.removeEventListener("timeupdate", tick);
      audio.removeEventListener("ended", ended);
      audio.removeEventListener("error", ended);
    },
  };
}
