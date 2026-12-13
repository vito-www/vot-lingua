export async function jobHash(videoId, parts, requestLang, responseLang) {
  // URLs, including any query tokens, live only in this one-way fingerprint.
  const source = JSON.stringify(["long-v1", location.origin, videoId, requestLang, responseLang,
    { useLivelyVoice: false }, parts.map(({ start, end, url }) => [start, end, url])]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, "0")).join("");
}

export async function connectArchive(hash, parts, signal) {
  const { port1, port2 } = new MessageChannel();
  let current, closed = false, previous = Promise.resolve();
  function close() {
    if (closed) return;
    closed = true;
    port1.postMessage({ op: "close" });
    port1.close();
    current?.reject(Error("closed"));
    signal.removeEventListener("abort", close);
  }
  function wait(data) {
    return new Promise((resolve, reject) => {
      if (closed) { reject(Error("closed")); return; }
      const timer = setTimeout(() => close(), data ? 300000 : 60000);
      current = {
        resolve(value) { clearTimeout(timer); current = null; resolve(value); },
        reject(error) { clearTimeout(timer); current = null; reject(error); },
      };
      if (data) port1.postMessage(data);
    });
  }
  port1.onmessage = ({ data }) => {
    if (data?.ok) current?.resolve(data.value);
    else current?.reject(Error("archive"));
  };
  signal.throwIfAborted();
  signal.addEventListener("abort", close, { once: true });
  const open = wait();
  window.postMessage({ type: "vot-long-link-v1", hash, durations: parts.map(p => p.end - p.start) }, location.origin, [port2]);
  try { await open; } catch (error) { close(); throw error; }
  // Serialize seeks with checkpoints: at most one segment in transit.
  return (op, i, url, play = false) => {
    const next = previous.then(() => wait({ op, i, url, play }));
    previous = next.catch(() => {});
    return next;
  };
}

export function delay(ms, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    function abort() { clearTimeout(timer); reject(signal.reason); }
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

// The translation SDK does not accept AbortSignal. Release our queue as soon
// as it is paused, ignoring later settlement without scheduling another poll.
export function interruptible(request, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    request.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
