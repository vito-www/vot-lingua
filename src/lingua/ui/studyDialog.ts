import Dialog from "../../ui/components/dialog";
import { createShadowMount } from "../../ui/shadowMount";

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
export function action(text: string, run: () => void): HTMLButtonElement {
  const node = element("button", text);
  node.type = "button";
  node.className = "vot-lingua-check-button";
  node.addEventListener("click", run);
  return node;
}
export function studyDialog(title: string, onClose: () => void = () => {}) {
  const previous = document.activeElement;
  const mount = createShadowMount({
    parent: (document.fullscreenElement ?? document.body) as HTMLElement,
    hostStyles: {
      position: "fixed",
      inset: "0",
      "z-index": "2147483647",
      "pointer-events": "none",
    },
  });
  const dialog = new Dialog({ titleHtml: title, isTemp: true });
  dialog.container.style.pointerEvents = "auto";
  dialog.bodyContainer.classList.add("vot-lingua-study-dialog");
  dialog.container.addEventListener("keydown", (e) => e.stopPropagation());
  mount.root.append(dialog.container);
  const reparent = () =>
    (document.fullscreenElement ?? document.body).append(mount.host);
  document.addEventListener("fullscreenchange", reparent);
  dialog.addEventListener("close", () => {
    document.removeEventListener("fullscreenchange", reparent);
    mount.host.remove();
    if (previous instanceof HTMLElement && previous.isConnected)
      previous.focus();
    onClose();
  });
  return dialog;
}
