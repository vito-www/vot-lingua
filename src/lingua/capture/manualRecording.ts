import type { SubtitleLine } from "../../types/subtitles";

// Leave ample room in the two-minute audio history, including at slow speeds.
export const MAX_RECORDING_MS = 60_000;

export const RECORDING_BINDINGS = {
  start: "ctrl+KeyS",
  stop: "Space",
  cancel: "Escape",
};
export type RecordingBindings = typeof RECORDING_BINDINGS;

export function sameRecordingBinding(left: string, right: string): boolean {
  const normalize = (value: string) => {
    const parts = value
      .toLowerCase()
      .split("+")
      .map((part) => part.trim());
    const code = parts.pop()?.replace(/^key/, "");
    return [...parts.sort(), code].join("+");
  };
  return normalize(left) === normalize(right);
}

export function matchesRecordingBinding(
  event: Pick<
    KeyboardEvent,
    "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
  >,
  binding: string,
): boolean {
  const parts = binding.toLowerCase().split("+");
  const code = parts.pop();
  return (
    code === event.code.toLowerCase() &&
    parts.includes("ctrl") === event.ctrlKey &&
    parts.includes("alt") === event.altKey &&
    parts.includes("shift") === event.shiftKey &&
    parts.includes("meta") === event.metaKey
  );
}

export function bindingFromEvent(event: KeyboardEvent): string {
  if (["Control", "Alt", "Shift", "Meta"].includes(event.key)) return "";
  return [
    event.ctrlKey && "ctrl",
    event.altKey && "alt",
    event.shiftKey && "shift",
    event.metaKey && "meta",
    event.code,
  ]
    .filter(Boolean)
    .join("+");
}

export function formatRecordingBinding(binding: string): string {
  return binding
    .replace("Key", "")
    .replace("Space", "Пробел")
    .replace("Escape", "Esc")
    .replace("ctrl", "Ctrl")
    .replace("alt", "Alt")
    .replace("shift", "Shift")
    .replace("meta", "Meta");
}

export function validateRecordingBinding(
  action: keyof RecordingBindings,
  binding: string,
  bindings: RecordingBindings,
  mineBinding = "",
): string {
  if (
    !binding ||
    (!binding.includes("+") &&
      (action === "start" || !["Space", "Escape"].includes(binding)))
  ) {
    return "Нужно сочетание с модификатором; для остановки и отмены можно также выбрать Пробел или Esc";
  }
  if (
    Object.entries(bindings).some(
      ([key, value]) => key !== action && sameRecordingBinding(value, binding),
    ) ||
    sameRecordingBinding(mineBinding, binding)
  )
    return "Это сочетание уже занято другой командой";
  return "";
}

export function recordingSentence(
  lines: readonly SubtitleLine[],
  startMs: number,
  endMs: number,
): string {
  return lines
    .filter(
      (line) =>
        line.startMs < endMs && line.startMs + line.durationMs > startMs,
    )
    .map((line) => line.text.trim())
    .filter(Boolean)
    .join(" ");
}

export function recordingHotkey(
  event: Pick<
    KeyboardEvent,
    "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
  >,
  active: boolean,
  available: boolean,
  bindings: RecordingBindings = RECORDING_BINDINGS,
): "start" | "stop" | "cancel" | null {
  if (active && matchesRecordingBinding(event, bindings.stop)) return "stop";
  if (active && matchesRecordingBinding(event, bindings.cancel))
    return "cancel";
  if ((active || available) && matchesRecordingBinding(event, bindings.start))
    return "start";
  return null;
}

/** Owns a continuous interval; a seek must never produce a misleading clip. */
export class ManualRecording {
  readonly startMs: number;
  private active = true;
  private readonly startedAt = performance.now();
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly onFinish: (startMs: number, endMs: number) => void,
    private readonly onCancel: (reason: string) => void,
    onTick: (seconds: number) => void,
    startMs = video.currentTime * 1000,
  ) {
    this.startMs = startMs;
    video.addEventListener("seeking", this.handleSeek);
    video.addEventListener("emptied", this.handleEmptied);
    video.addEventListener("pause", this.stop);
    video.addEventListener("ended", this.stop);
    this.timer = setInterval(() => {
      if (performance.now() - this.startedAt >= MAX_RECORDING_MS) {
        this.stop();
      } else {
        onTick(Math.max(0, (video.currentTime * 1000 - this.startMs) / 1000));
      }
    }, 200);
  }

  stop = (): void => {
    if (!this.active) return;
    if (this.video.seeking) {
      this.handleSeek();
      return;
    }
    const endMs = this.video.currentTime * 1000;
    this.dispose();
    // Finish synchronously so audio is copied before any translation/network wait.
    this.onFinish(this.startMs, endMs);
    this.video.pause();
  };

  cancel(reason = "Запись отменена"): void {
    if (!this.active) return;
    this.dispose();
    this.onCancel(reason);
  }

  private handleSeek = (): void => {
    this.cancel("Запись отменена из-за перемотки");
  };

  private handleEmptied = (): void => {
    this.cancel("Запись отменена: видео сменилось");
  };

  private dispose(): void {
    this.active = false;
    clearInterval(this.timer);
    this.video.removeEventListener("seeking", this.handleSeek);
    this.video.removeEventListener("emptied", this.handleEmptied);
    this.video.removeEventListener("pause", this.stop);
    this.video.removeEventListener("ended", this.stop);
  }
}
