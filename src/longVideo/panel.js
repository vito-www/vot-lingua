function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

function level(name, initial) {
  const row = element("label");
  const input = element("input");
  input.type = "range";
  input.min = "0"; input.max = "100"; input.value = String(initial);
  const value = element("span", initial + "%");
  input.addEventListener("input", () => { value.textContent = input.value + "%"; });
  row.append(element("span", name), input, value);
  return { row, input };
}

export function createPanel(handler) {
  const toolbar = handler.uiManager?.votOverlayView?.votButton;
  const anchor = toolbar?.linguaControls;
  const host = element("details"), toggle = element("summary");
  host.name = "vot-lingua-actions";
  host.className = "vot-long-video";
  const title = element("span", "Части");
  toggle.title = "Озвучка по частям";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.append(title);
  const slot = element("div");
  slot.className = "vot-lingua-toolbar-panel";
  const root = slot.attachShadow({ mode: "closed" });
  const style = element("style", `
    :host{color-scheme:dark;display:block;width:250px;max-width:100%}
    section{font:500 13px/1.35 system-ui,sans-serif;color:#f5f5f6;background:#1b1b1efc;
      border:1px solid #ffffff29;border-radius:12px;padding:8px 10px;text-align:left;white-space:normal}
    header{display:flex;align-items:center;justify-content:space-between;gap:4px}
    button,input{font:inherit;color:inherit}button{background:#ffffff12;border:0;cursor:pointer;border-radius:8px;padding:6px 8px}
    button:hover{background:#ffffff25}button:focus-visible,input:focus-visible{outline:2px solid #accfff;outline-offset:1px}
    button:disabled{opacity:.6;cursor:default}
    header button{font:19px/1 system-ui;color:#ddd;padding:3px 7px;background:none}
    p{font-size:12px;color:#d1d1d4;margin:2px 0 6px;overflow-wrap:anywhere}
    nav{display:flex;flex-wrap:wrap;gap:5px;font-size:12px}
    label{display:grid;grid-template-columns:58px minmax(40px,1fr) 32px;align-items:center;gap:6px;margin:6px 0;font-size:12px}
    label span:last-child{font-variant-numeric:tabular-nums;text-align:right;color:#c3c3c9}
    input[type=range]{width:100%;margin:0;accent-color:#c5dfff}input[type=file]{max-width:100%;font-size:11px}
    @media(pointer:coarse){button{min-height:36px}input[type=range]{min-height:28px}}
    [hidden]{display:none!important}
  `);
  const panel = element("section"), header = element("header");
  const close = element("button", "×");
  close.title = "Остановить озвучку"; close.setAttribute("aria-label", close.title);
  const status = element("p", "Выберите parts.json для этой записи.");
  status.setAttribute("role", "status");
  const input = element("input"); input.type = "file"; input.accept = ".json,application/json";
  input.setAttribute("aria-label", "Список фрагментов видео");
  const progress = element("p"); progress.setAttribute("aria-live", "polite");
  const retry = element("button", "Повторить"), now = element("button", "Текущая часть");
  const archive = element("button", "Локальные части"), start = element("button", "Подготовить все");
  const clear = element("button", "Очистить"), stream = element("button", "Без сохранения");
  const actions = element("nav");
  for (const button of [now, archive, retry, start, clear, stream]) {
    button.hidden = true;
    button.type = "button";
    actions.append(button);
  }
  const mix = element("div"), voice = level("Озвучка", 100), original = level("Оригинал", 12);
  mix.append(voice.row, original.row); mix.hidden = true;
  header.append(element("strong", "Озвучка по частям"), close);
  panel.append(header, status, input, progress, actions, mix);
  root.append(style, panel);
  host.append(toggle, slot);
  function expand(open) { host.open = open; }
  const container = handler.video.closest("#movie_player") || handler.container || handler.video.parentElement;
  const position = container.style.position;
  const positioned = !anchor && getComputedStyle(container).position === "static";
  if (positioned) container.style.position = "relative";
  const mount = () => {
    if (anchor) {
      if (host.parentNode !== anchor) anchor.prepend(host);
      return;
    }
    const full = document.fullscreenElement;
    const target = full && full !== handler.video && full.contains(handler.video) && !full.contains(container) ? full : container;
    host.style.cssText = "position:absolute;top:10px;right:10px;z-index:50;pointer-events:auto;color:#fff;text-align:right";
    toggle.style.cssText = "background:#222;border-radius:9px;cursor:pointer;padding:7px;display:inline-block;font:13px system-ui";
    slot.style.cssText = "max-width:calc(100vw - 24px);max-height:50vh;overflow:auto";
    if (host.parentNode !== target) target.append(host);
  };
  mount();
  expand(true);
  const remove = () => {
    host.remove();
    if (positioned && container.style.position === "relative") container.style.position = position;
    toolbar?.translateButton?.focus?.({ preventScroll: true });
  };
  return { host, title, panel, close, status, input, retry, mix, voice: voice.input,
    original: original.input, toggle, expand, mount, remove, now, archive, start, progress, clear, stream };
}
