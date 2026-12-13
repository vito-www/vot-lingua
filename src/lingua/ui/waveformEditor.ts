import { waveformPeaks } from "../capture/audioQuality";

export function createWaveformEditor(options: {
  samples: Int16Array;
  durationMs: number;
  getRange: () => [number, number];
  change: (startMs: number, endMs: number) => void;
  isBusy: () => boolean;
}) {
  const root = document.createElement("section");
  root.className = "vot-lingua-waveform";
  root.setAttribute("aria-label", "Волна аудио и границы фрагмента");
  const canvas = document.createElement("canvas");
  canvas.width = 600;
  canvas.height = 110;
  canvas.setAttribute("aria-hidden", "true");
  const hint = document.createElement("p");
  hint.textContent =
    "Перетащите границы на волне или используйте ползунки ниже.";
  const sliders = [
    document.createElement("input"),
    document.createElement("input"),
  ];
  const peaks = waveformPeaks(options.samples, 600);
  const max = Math.max(1, ...peaks);
  let cursor = -1;
  const update = () => {
    const [start, end] = options.getRange();
    sliders[0].value = String(start / 1000);
    sliders[1].value = String(end / 1000);
    const context = canvas.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, 600, 110);
    context.fillStyle = "#8ab4f8";
    for (let i = 0; i < peaks.length; i++) {
      const height = Math.max(1, (peaks[i] / max) * 88);
      context.fillRect((i * 600) / peaks.length, 55 - height / 2, 1, height);
    }
    const left = (start / options.durationMs) * 600;
    const right = (end / options.durationMs) * 600;
    context.fillStyle = "#0009";
    context.fillRect(0, 0, left, 110);
    context.fillRect(right, 0, 600 - right, 110);
    context.fillStyle = "#9ee6b0";
    context.fillRect(left, 0, 3, 110);
    context.fillRect(right - 3, 0, 3, 110);
    if (cursor >= 0) {
      context.fillStyle = "#fff";
      context.fillRect((cursor / options.durationMs) * 600, 0, 1, 110);
    }
  };
  const change = (index: number, value: number) => {
    if (options.isBusy()) return;
    let [start, end] = options.getRange();
    if (index === 0) start = Math.max(0, Math.min(end - 300, value));
    else end = Math.min(options.durationMs, Math.max(start + 300, value));
    options.change(Math.round(start), Math.round(end));
    update();
  };
  for (const [index, slider] of sliders.entries()) {
    slider.type = "range";
    slider.min = "0";
    slider.max = String(options.durationMs / 1000);
    slider.step = "0.01";
    slider.setAttribute(
      "aria-label",
      index ? "Конец звука, секунды" : "Начало звука, секунды",
    );
    slider.addEventListener("input", () =>
      change(index, slider.valueAsNumber * 1000),
    );
  }
  let dragging: number | null = null;
  const pointerTime = (event: PointerEvent) =>
    Math.max(
      0,
      Math.min(
        options.durationMs,
        ((event.clientX - canvas.getBoundingClientRect().left) /
          canvas.getBoundingClientRect().width) *
          options.durationMs,
      ),
    );
  canvas.addEventListener("pointerdown", (event) => {
    if (options.isBusy()) return;
    const time = pointerTime(event);
    const [start, end] = options.getRange();
    dragging = Math.abs(time - start) <= Math.abs(time - end) ? 0 : 1;
    canvas.setPointerCapture(event.pointerId);
    change(dragging, time);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (dragging !== null) change(dragging, pointerTime(event));
  });
  canvas.addEventListener("lostpointercapture", () => {
    dragging = null;
  });
  canvas.addEventListener("pointerup", () => {
    dragging = null;
  });
  root.append(canvas, hint, ...sliders);
  update();
  return {
    root,
    update,
    setCursor: (timeMs: number) => {
      cursor = timeMs;
      update();
    },
  };
}
