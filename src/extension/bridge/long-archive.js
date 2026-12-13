// ISOLATED world. A site cannot get a reusable key/handle or enumerate jobs.
// Each authorization is for one origin, one video fingerprint and one port.
export function checkPlayable(blob, duration) {
  return new Promise((resolve, reject) => {
    const player = new Audio();
    const src = URL.createObjectURL(blob);
    const timer = setTimeout(() => finish(false), 20000);
    function finish(ok) {
      clearTimeout(timer);
      player.oncanplay = player.onerror = null;
      player.removeAttribute("src");
      player.load();
      URL.revokeObjectURL(src);
      if (ok) resolve(); else reject(Error("decode"));
    }
    player.oncanplay = () => finish(Number.isFinite(player.duration) && player.duration > 0 &&
      Math.abs(player.duration - duration) <= Math.max(10, duration * 0.1));
    player.onerror = () => finish(false);
    player.preload = "auto";
    player.src = src;
  });
}

export function relayArchive(channel, hash, durations, connect, decode) {
  const length = durations.length;
  let port, waiting, busy = false, closed = false;
  function detach() {
    port?.disconnect();
    port = null;
    waiting?.reject(Error("closed"));
    waiting = null;
  }
  function stop() {
    closed = true;
    detach();
    channel.close();
    window.removeEventListener("pagehide", stop);
  }
  function send(message) {
    return new Promise((resolve, reject) => {
      waiting = { resolve, reject };
      port.postMessage(message);
    });
  }
  async function dispatch({ op, i, url, play }) {
    if (!port) {
      const current = connect();
      port = current;
      current.onDisconnect.addListener(() => {
        if (port === current) {
          port = null;
          waiting?.reject(Error("disconnected"));
          waiting = null;
        }
      });
      current.onMessage.addListener(({ ok, value }) => {
        if (port !== current) return;
        const request = waiting;
        waiting = null;
        if (ok) request?.resolve(value); else request?.reject(Error("archive"));
      });
      await send({ op: "open", hash, length });
    }
    if (op === "scan") {
      const done = [];
      for (let i = 0; i < length; i++) {
        if (await send({ op: "verify", i })) done.push(i);
      }
      return done;
    }
    if (op === "clear") {
      if (!navigator.userActivation.isActive || !window.confirm("VOT: удалить сохранённые части этой записи?"))
        throw Error("cancel");
      return send({ op: "clear" });
    }
    if (op !== "save" && op !== "load") throw Error("action");
    const result = await send({ op: op === "save" ? "begin" : "load", i, url });
    if (!result) return null;
    const chunks = [];
    let offset = 0;
    while (offset < result.size) {
      const bytes = decode(await send({ op: "chunk", i, offset }));
      if (!bytes.length) throw Error("empty");
      chunks.push(bytes);
      offset += bytes.length;
    }
    const audio = new Blob(chunks, { type: result.type });
    if (audio.size !== result.size) throw Error("length");
    await checkPlayable(audio, durations[i]);
    if (result.write) await send({ op: "commit", i });
    return op === "load" || play === true ? audio : true;
  }
  channel.onmessage = async ({ data }) => {
    if (data?.op === "close") { stop(); return; }
    if (busy) { stop(); return; }
    busy = true;
    try {
      const value = await dispatch(data);
      if (!closed) channel.postMessage({ ok: true, value });
    } catch {
      detach();
      if (!closed) channel.postMessage({ ok: false });
    } finally { busy = false; }
  };
  window.addEventListener("pagehide", stop, { once: true });
  channel.postMessage({ ok: true });
}

export function registerArchiveBridge(runtime, decode) {
  if (location.protocol !== "https:" || !runtime?.connect) return;
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== location.origin ||
        event.data?.type !== "vot-long-link-v1" || event.ports.length !== 1) return;
    const { hash, durations } = event.data;
    const length = durations?.length;
    const channel = event.ports[0];
    if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash) ||
        !Array.isArray(durations) || !length || length > 1000 ||
        !durations.every(n => Number.isFinite(n) && n > 0 && n <= 14400) ||
        !navigator.userActivation.isActive || !window.confirm(
          "VOT Lingua: открыть локальные части этой записи (" + length + ")?\n" +
          "Озвучка хранится в расширении до 7 дней. При воспроизведении она будет доступна странице " +
          location.origin + ". Подтверждайте только на доверенном сайте.")) {
      channel.postMessage({ ok: false });
      channel.close();
      return;
    }
    relayArchive(channel, hash, durations, () => runtime.connect({ name: "vot-long-v1" }), decode);
  });
}
