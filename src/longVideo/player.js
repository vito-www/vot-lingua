import { connectArchive, delay, interruptible, jobHash } from "./resume.js";
import { createPanel } from "./panel.js";
import { createMix } from "./mix.js";
import { readParts, partAt, courseParts } from "./parts.js";

const sessions = new WeakMap();
export function closeLongVideo(handler) { sessions.get(handler)?.(); }

export function openLongVideo(handler, videoData, requestLang, responseLang) {
  const existing = sessions.get(handler);
  if (existing) { existing(); return; }
  const video = handler.video;
  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : videoData.duration;
  const ui = createPanel(handler);
  const { host, close, status, input, retry, mix, mount } = ui;
  const levels = createMix(video);
  let playing = false;
  function setPlaying(value) {
    playing = value;
    ui.panel.toggleAttribute("data-playing", value);
    host.toggleAttribute("data-playing", value);
    gain();
  }
  const listeners = new AbortController();
  const listen = (node, name, callback) => node.addEventListener(name, callback, { signal: listeners.signal });
  let parts = [], current = -1, generation = 0, audio = null, localUrl, disposed = false;
  let ready = false, failed = false, buffering = video.readyState < 3, fileRead = 0;
  const cache = new Map();
  const source = video.currentSrc;
  function stopAudio() {
    setPlaying(false);
    live?.abort();
    live = null;
    if (localUrl) { URL.revokeObjectURL(localUrl); localUrl = null; }
    ready = false;
    if (audio) {
      const old = audio;
      audio = null;
      old.pause();
      old.removeAttribute("src");
      old.load();
    }
  }
  function dispose() {
    disposed = true;
    generation++;
    run?.abort();
    listeners.abort();
    stopAudio();
    ui.remove();
    sessions.delete(handler);
  }
  sessions.set(handler, dispose);
  function active(token) {
    if (!disposed && (!video.isConnected || handler.video !== video ||
        (source && video.currentSrc && source !== video.currentSrc) ||
        handler.videoData?.videoId !== videoData.videoId)) dispose();
    return !disposed && token === generation;
  }
  function fail(token, message) {
    if (!active(token)) return;
    stopAudio();
    failed = true;
    host.toggleAttribute("data-paused", true);
    status.textContent = message;
    retry.hidden = false;
  }
  function gain() {
    levels.update(audio, playing, Number(ui.voice.value) / 100, Number(ui.original.value) / 100);
  }
  function pauseVoice() {
    audio?.pause();
    setPlaying(false);
  }
  function sync() {
    if (!active(generation) || !parts.length) return;
    if (video.seeking) { pauseVoice(); return; }
    const index = partAt(parts, video.currentTime);
    if (index !== current) { select(index); return; }
    if (!audio || !ready || failed || index < 0) return;
    const offset = Math.max(0, video.currentTime - parts[index].start);
    if (Number.isFinite(audio.duration) && offset >= audio.duration) {
      pauseVoice();
      return;
    }
    if (Math.abs(audio.currentTime - offset) > 0.30) audio.currentTime = offset;
    audio.playbackRate = video.playbackRate;
    if (video.paused || video.seeking || video.ended || buffering) pauseVoice();
    else if (audio.paused) {
      const token = generation;
      audio.play().catch((error) => {
        if (active(token) && error.name !== "AbortError")
          fail(token, "Не удалось воспроизвести озвучку. Разрешите звук на сайте и нажмите «Повторить».");
      });
    }
  }
  function attach(url, token) {
    if (!active(token)) return;
    const player = new Audio();
    audio = player;
    gain();
    player.preload = "auto";
    // Some browsers resume after a seek or a stall without a new "playing".
    // A seek alone changes currentTime, so only use forward progress after it
    // completes. "canplay" alone does not mean the user can hear the voice.
    let lastPosition = player.currentTime;
    let seeking = false;
    function observeVoice(started) {
      if (audio !== player || !active(token)) return;
      const advanced = player.currentTime > lastPosition;
      lastPosition = player.currentTime;
      const audible = ready && !failed && !buffering && !seeking &&
        !video.paused && !video.seeking && !video.ended &&
        !player.paused && !player.seeking && !player.ended && player.readyState >= 3;
      const next = audible && (started || playing || advanced);
      if (next !== playing) setPlaying(next);
    }
    player.onplaying = () => observeVoice(true);
    player.ontimeupdate = () => observeVoice(false);
    player.onseeked = () => {
      seeking = false;
      lastPosition = player.currentTime;
    };
    player.onwaiting = player.onpause = player.onended = player.onseeking = (event) => {
      if (audio !== player || !active(token)) return;
      if (event?.type === "seeking" || player.seeking) seeking = true;
      lastPosition = player.currentTime;
      if (playing) setPlaying(false);
    };
    player.onloadedmetadata = () => {
      if (player !== audio || !active(token)) return;
      ready = true;
      status.textContent = `${partLabel(current)} · перевод готов`;
      sync();
    };
    player.onerror = () => {
      if (player !== audio) return;
      cache.delete(current);
      fail(token, "Не удалось загрузить дорожку перевода. Проверьте сеть и повторите запрос.");
    };
    player.src = url instanceof Blob ? (localUrl = URL.createObjectURL(url)) :
      handler.proxifyAudio(handler.unproxifyAudio(url));
  }
  const canArchive = typeof IS_EXTENSION !== "undefined" && IS_EXTENSION &&
    location.protocol === "https:" && typeof MessageChannel === "function" &&
    !navigator.userAgent.includes("Firefox/");
  let linked, fingerprint, run, live, mode = "choose";
  let saved = new Set();
  function showProgress(message = "") {
    if (disposed || !parts.length) return;
    const total = parts.length;
    const count = saved.size + "/" + total;
    const local = mode === "local";
    ui.title.textContent = local ? count : current >= 0 ? (current + 1) + "/" + total : "Части";
    ui.toggle.title = local ? "Сохранено " + count : "Озвучка · " + ui.title.textContent;
    ui.toggle.setAttribute("aria-label", ui.toggle.title);
    ui.progress.textContent = (local ? "Сохранено " + count + ". " : "") + message;
    ui.start.hidden = !local || saved.size === total;
    ui.start.textContent = run ? "Пауза" : saved.size || message ? "Продолжить" : "Подготовить все";
    ui.clear.hidden = !local || Boolean(run) || !saved.size;
    ui.archive.hidden = mode !== "choose";
    ui.stream.hidden = !local || Boolean(run) || !message || Boolean(audio);
    ui.now.hidden = mode !== "choose" && !(local && current >= 0 && !saved.has(current) && !run && !audio);
    ui.host.toggleAttribute("data-paused", local && !run && saved.size < total);
  }
  async function translate(index, signal) {
    const part = parts[index];
    while (true) {
      signal.throwIfAborted();
      if (cache.has(index)) return cache.get(index);
      const result = await interruptible(handler.votClient.translateVideo({
        videoData: { url: part.url, videoId: part.url, duration: part.end - part.start },
        translationHelp: [{ target: "video_file_url", targetUrl: part.url }],
        requestLang, responseLang, extraOpts: { useLivelyVoice: false },
        shouldSendFailedAudio: false,
      }), signal);
      signal.throwIfAborted();
      if (result.status === 1 && result.translated && result.url) {
        cache.set(index, result.url);
        return result.url;
      }
      if (![2, 3, 5].includes(result.status)) throw Error("translation");
      const wait = Math.min(60, Math.max(10, Number(result.remainingTime) || 20));
      await delay(wait * 1000, signal);
    }
  }
  async function request(index, token) {
    live = new AbortController();
    try {
      const url = await translate(index, live.signal);
      if (active(token)) attach(url, token);
    } catch {
      fail(token, "Ошибка перевода части " + (index + 1) + ". Проверьте сеть и повторите.");
    }
  }
  async function loadLocal(index, token) {
    try {
      const blob = await linked("load", index);
      if (!active(token)) return;
      if (!blob) {
        saved.delete(index);
        showProgress("Часть недоступна. Продолжите подготовку.");
        status.textContent = partLabel(index);
        return;
      }
      attach(blob, token);
    } catch {
      fail(token, "Не удалось открыть сохранённую часть. Повторите проверку.");
    }
  }
  function select(index, playNow = false) {
    generation++;
    stopAudio();
    current = index;
    retry.hidden = true;
    failed = false;
    showProgress();
    if (index < 0) { status.textContent = "Конец записи"; return; }
    status.textContent = partLabel(index);
    if (mode === "choose" || mode === "opening") return;
    if (mode === "local" && saved.has(index)) {
      void loadLocal(index, generation);
      return;
    }
    if (mode === "local" && !playNow) return;
    status.textContent += " · запрашиваю перевод…";
    if (cache.has(index)) attach(cache.get(index), generation);
    else void request(index, generation);
  }
  function partLabel(index) {
    return parts[index].title || "Часть " + (index + 1) + " из " + parts.length;
  }
  function useParts(list) {
    parts = list;
    input.hidden = true;
    mix.hidden = false;
    if (canArchive) {
      fingerprint = jobHash(videoData.videoId || videoData.url || location.href, parts, requestLang, responseLang);
      select(partAt(parts, video.currentTime));
      ui.expand(true);
      showProgress("Разовый просмотр или сохранение озвучки на 7 дней.");
    } else {
      mode = "stream";
      ui.expand(false);
      select(partAt(parts, video.currentTime));
    }
  }
  listen(ui.now, "click", () => {
    if (mode === "choose") mode = "stream";
    if (mode === "local") { void prepare(current); return; }
    select(partAt(parts, video.currentTime), true);
    ui.expand(false);
  });
  listen(ui.stream, "click", () => {
    if (run) return;
    mode = "stream";
    select(partAt(parts, video.currentTime), true);
    ui.expand(false);
  });
  async function scan() {
    saved = new Set(await linked("scan"));
  }
  listen(ui.archive, "click", async () => {
    if (mode !== "choose") return;
    mode = "opening";
    showProgress("Проверяю локальную озвучку…");
    try {
      linked = await connectArchive(await fingerprint, parts, listeners.signal);
      await scan();
      if (!active(generation)) return;
      mode = "local";
      select(partAt(parts, video.currentTime));
    } catch {
      mode = "choose";
      showProgress("Хранилище не открыто. Можно слушать без сохранения.");
    }
  });
  listen(ui.clear, "click", async () => {
    if (run || mode !== "local") return;
    try {
      await linked("clear");
      saved.clear();
      select(current);
    } catch { showProgress("Очистка отменена или недоступна."); }
  });
  async function prepare(only = null) {
    if (run || mode !== "local") return;
    run = new AbortController();
    const signal = run.signal;
    let index = -1, note = "";
    async function work(lock) {
      if (!lock) { note = "Подготовка уже идёт в другой вкладке."; return; }
      await scan();
      signal.throwIfAborted();
      for (let i = 0; i < parts.length; i++) {
        if (saved.has(i) || (only !== null && only !== i)) continue;
        index = i;
        if (!active(generation)) return;
        showProgress("Подготовка части " + (i + 1) + "…");
        const url = await translate(i, signal);
        signal.throwIfAborted();
        if (!active(generation)) return;
        // Proxy-only configurations must not silently bypass the selected route.
        const direct = handler.unproxifyAudio(url);
        if (handler.proxifyAudio(direct) !== direct) {
          note = "Прокси включён. Сохранение доступно только с прямой дорожкой.";
          return;
        }
        const blob = await linked("save", i, direct, current === i);
        if (!active(generation)) return;
        if (!blob) throw Error("empty");
        saved.add(i);
        cache.delete(i);
        showProgress();
        if (current === i && !audio) {
          if (blob instanceof Blob) attach(blob, generation);
          else await loadLocal(i, generation);
        }
        signal.throwIfAborted();
      }
      if (current >= 0 && saved.has(current) && !audio) select(current);
    }
    showProgress("Проверяю части…");
    try {
      if (navigator.locks) await navigator.locks.request("vot-audio-" + await fingerprint,
        { ifAvailable: true }, work);
      else await work(true);
    } catch {
      if (index >= 0) cache.delete(index);
      note = signal.aborted ? "Пауза." : "Не удалось сохранить" +
        (index >= 0 ? " часть " + (index + 1) : "") + ". Проверьте сеть и свободное место.";
    } finally {
      run = null;
      showProgress(note);
    }
  }
  function pauseJob() {
    run?.abort();
    if (run) showProgress("Пауза после текущей операции…");
  }
  listen(ui.start, "click", () => run ? pauseJob() : void prepare());
  listen(window, "offline", pauseJob);
  listen(input, "change", async () => {
    const file = input.files[0];
    if (!file) return;
    const id = ++fileRead;
    try {
      if (file.size > 1024 * 1024) throw Error("Файл списка превышает 1 МБ.");
      const data = JSON.parse(await file.text());
      if (!active(generation) || id !== fileRead) return;
      useParts(readParts(data, duration));
    } catch (error) { status.textContent = error.message; input.value = ""; }
  });
  listen(close, "click", dispose);
  listen(host, "keydown", event => {
    if (event.key === "Escape") { ui.expand(false); ui.toggle.focus(); }
  });
  listen(retry, "click", () => select(current));
  listen(ui.voice, "input", gain);
  listen(ui.original, "input", gain);
  listen(video, "volumechange", gain);
  listen(document, "fullscreenchange", mount);
  listen(window, "pagehide", dispose);
  listen(video, "emptied", dispose);
  for (const event of ["pause", "timeupdate", "seeking", "seeked", "ratechange", "ended"]) listen(video, event, sync);
  for (const event of ["playing", "canplay"]) listen(video, event, () => { buffering = false; sync(); });
  listen(video, "waiting", () => { buffering = true; sync(); });
  for (const event of ["keydown", "pointerdown", "click"]) listen(host, event, e => e.stopPropagation());
  const preset = courseParts(videoData, duration, location.href);
  if (preset) useParts(preset);
  else input.focus();
}
