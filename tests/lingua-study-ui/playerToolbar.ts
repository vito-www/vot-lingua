import { RECORDING_BINDINGS } from "../../src/lingua/capture/manualRecording";
import { createRecordingToolbar } from "../../src/lingua/ui/recordingToolbar";
import { createStudyToolbar } from "../../src/lingua/ui/studyToolbar";
import { resolveButtonLayout } from "../../src/ui/buttonPlacement";
import VOTButton from "../../src/ui/components/votButton";
import { createShadowMount, destroyShadowMount } from "../../src/ui/shadowMount";

export function checkPlayerToolbar(check: (ok: boolean, message: string) => void) {
  const parent = document.createElement("div");
  parent.style.cssText = "position:fixed;left:0;top:0";
  document.body.append(parent);
  const mount = createShadowMount({
    parent,
    rootClasses: ["vot-overlay-root"],
    rootStyles: { position: "relative", width: "100%", height: "100%" },
    hostStyles: { position: "absolute", inset: "0" },
  });
  const button = new VOTButton({ labelHtml: "Перевести видео" });
  mount.root.append(button.container);
  const noop = () => {};
  const anchor = button.linguaControls;
  let copied = 0;
  const study = createStudyToolbar(anchor, {
    mode: noop, replay: noop, practice: noop, translate: noop, capture: noop,
    drafts: noop, ask: noop, setup: noop, ruleNote: noop,
    phraseLink: () => { copied++; },
  });
  let started = 0;
  const recording = createRecordingToolbar(anchor, {
    start: () => { started++; }, stop: noop, cancel: noop, drafts: noop,
    checkAnki: noop, fromCueStart: noop,
  });
  const [learn, record] = anchor.querySelectorAll("details");
  try {
    for (const width of [320, 375, 640, 960]) {
      const height = Math.round(width * 9 / 16);
      Object.assign(parent.style, { width: width + "px", height: height + "px" });
      const layout = resolveButtonLayout(width > 550, "right");
      button.position = layout.position;
      button.direction = layout.direction;
      button.syncDropdownArrowPlacement();
      check(!button.dropdownArrow.hidden, "voice picker remains available");
      for (const canRecord of [false, true]) {
        study.update("listen", canRecord, false, "Alt+S", true);
        recording.update({
          status: "", anki: "Anki подключён", recording: false, busy: false,
          canRecord, fromCueStart: false, bindings: RECORDING_BINDINGS,
        });
        const controls = [
          button.translateButton, button.subtitlesButton,
          learn.querySelector("summary")!, record.querySelector("summary")!,
          button.pipButton, button.menuButton,
        ].map((el) => el.getBoundingClientRect());
        const run = width + "px, recording allowed: " + canRecord;
        check(controls.every((r, i) => r.width > 0 && r.left >= (controls[i - 1]?.right ?? 0)
          && r.right <= width && Math.abs(r.top - controls[0].top) < 1),
          "top-right actions fit in one row " + run);
        learn.open = true;
        const link = [...learn.querySelectorAll("button")].find((item) =>
          item.textContent === "Скопировать ссылку на реплику")!;
        const menu = learn.lastElementChild!.getBoundingClientRect();
        check(menu.left >= 0 && menu.right <= width && menu.bottom <= height &&
          menu.top >= controls[0].bottom, "study menu fits " + run);
        const oldCopies = copied;
        link.click();
        check(!link.hidden && copied === oldCopies + Number(canRecord) &&
          learn.open === !canRecord, "copy requires a deliberate usable click " + run);
        study.update("listen", canRecord, false, "Alt+S", false);
        check(link.hidden && link.disabled, "unsupported video hides sharing " + run);
        learn.open = true;
        record.open = true;
        check(!learn.open, "only one disclosure opens " + run);
        const box = record.lastElementChild!.getBoundingClientRect();
        check(box.left >= 0 && box.right <= width && box.bottom <= height &&
          box.top >= controls[0].bottom, "recording menu stays inside the player " + run);
        const start = [...anchor.querySelectorAll<HTMLButtonElement>(
          ".vot-lingua-recording-toolbar > button, .vot-lingua-panel-start",
        )].find((item) => item.getBoundingClientRect().width > 0);
        const before = started;
        start?.click();
        check(started === before + Number(canRecord), "recording state respected " + run);
        record.open = false;
      }
    }
  } finally {
    recording.dispose();
    study.dispose();
    destroyShadowMount(mount);
    parent.remove();
  }
}