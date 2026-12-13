// Runs ONLY in the extension service worker. Never use page-origin IndexedDB.
export const TTL = 7 * 86400_000;
export const MAX_BYTES = 192 * 1024 * 1024;
const CHUNK = 512 * 1024;
const MAX_JOB = 2 * 1024 ** 3;
let opening;

export function audioSource(value) {
  const url = new URL(value);
  if (url.origin !== "https://vtrans.s3-private.mds.yandex.net" ||
      !url.pathname.startsWith("/tts/prod/") || url.username || url.password ||
      url.hash || /%2f|%5c/i.test(url.pathname)) throw Error("source");
  return url.href;
}

function openDB() {
  if (!opening) opening = new Promise((resolve, reject) => {
    const req = indexedDB.open("vot-long-audio-v1", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("parts").createIndex("expires", "expires");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch(error => { opening = null; throw error; });
  return opening;
}

// oncomplete, not request.onsuccess, is the checkpoint boundary.
async function transaction(mode, run) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("parts", mode, { durability: "strict" });
    tx.onabort = () => reject(tx.error || Error("aborted"));
    const request = run(tx.objectStore("parts"));
    tx.oncomplete = () => resolve(request?.result);
  });
}

function sweep() {
  return transaction("readwrite", store => {
    const req = store.index("expires").openKeyCursor(IDBKeyRange.upperBound(Date.now()));
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) { store.delete(cursor.primaryKey); cursor.continue(); }
    };
  });
}

// Fixed-size blocks bound memory even for three-hour MP3s.
async function fingerprint(blob) {
  const pieces = [];
  for (let start = 0; start < blob.size; start += 4 * 1024 ** 2) {
    const data = await blob.slice(start, start + 4 * 1024 ** 2).arrayBuffer();
    pieces.push(await crypto.subtle.digest("SHA-256", data));
  }
  const bytes = await new Blob(pieces).arrayBuffer();
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].join(".");
}

async function download(url, signal) {
  const response = await fetch(audioSource(url), {
    credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", signal,
  });
  const expected = Number(response.headers.get("content-length"));
  const type = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
  if (response.status !== 200 || !response.body || expected > MAX_BYTES ||
      (type && !type.startsWith("audio/") && type !== "application/octet-stream"))
    throw Error("response");
  const stream = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await stream.read();
      if (done) break;
      if ((size += value.length) > MAX_BYTES) throw Error("size");
      chunks.push(value);
    }
    if (!size || (expected && expected !== size)) throw Error("incomplete");
    return new Blob(chunks, { type: type.startsWith("audio/") ? type : "audio/mpeg" });
  } finally { await stream.cancel().catch(() => {}); }
}

export function createVault(origin, encode) {
  const controller = new AbortController();
  let group, count, pending, reading;
  const key = i => [group, i];
  async function checked(i) {
    const record = await transaction("readonly", store => store.get(key(i)));
    if (!record) return null;
    const valid = record.expires > Date.now() && record.audio instanceof Blob &&
      record.audio.size > 0 && record.audio.size <= MAX_BYTES &&
      record.digest === await fingerprint(record.audio);
    if (!valid) {
      // Only remove this exact revision, never another tab's replacement.
      await transaction("readwrite", store => {
        const req = store.get(key(i));
        req.onsuccess = () => { if (req.result?.revision === record.revision) store.delete(key(i)); };
      });
      return null;
    }
    return record.audio;
  }
  async function run({ op, hash, length, i, url, offset }) {
    controller.signal.throwIfAborted();
    if (!group && op === "open" && typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash) &&
        Number.isInteger(length) && length > 0 && length <= 1000) {
      await sweep();
      group = origin + "/" + hash;
      count = length;
      return true;
    }
    if (!group) throw Error("binding");
    if (op === "clear") {
      await transaction("readwrite", store => store.delete(IDBKeyRange.bound(key(0), key(count - 1))));
      pending = reading = null;
      return true;
    }
    if (!Number.isInteger(i) || i < 0 || i >= count) throw Error("index");
    if (op === "verify" || op === "load" || op === "begin") {
      pending = reading = null;
      let audio = await checked(i);
      if (op === "verify") return Boolean(audio);
      if (!audio && op === "begin") {
        audio = await download(url, AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]));
        pending = { i, audio };
      }
      if (!audio) return null;
      reading = { i, audio, offset: 0 };
      return { size: audio.size, type: audio.type, write: Boolean(pending) };
    }
    if (op === "chunk" && reading?.i === i && offset === reading.offset && offset < reading.audio.size) {
      const bytes = new Uint8Array(await reading.audio.slice(offset, offset + CHUNK).arrayBuffer());
      reading.offset += bytes.length;
      if (!pending && reading.offset === reading.audio.size) reading = null;
      return encode(bytes);
    }
    if (op === "commit" && pending?.i === i && reading?.offset === pending.audio.size) {
      const { audio } = pending;
      const digest = await fingerprint(audio);
      controller.signal.throwIfAborted();
      // Recount in the write transaction: the worker may have restarted,
      // and the same recording can be open in more than one tab.
      await transaction("readwrite", store => {
        let bytes = audio.size;
        const cursor = store.openCursor(IDBKeyRange.bound(key(0), key(count - 1)));
        cursor.onsuccess = () => {
          const item = cursor.result;
          if (!item) {
            store.put({ audio, digest, expires: Date.now() + TTL, revision: crypto.randomUUID() }, key(i));
            return;
          }
          if (item.key[1] !== i) bytes += item.value.audio?.size || 0;
          if (bytes > MAX_JOB || controller.signal.aborted) store.transaction.abort();
          else item.continue();
        };
      });
      pending = reading = null;
      return true;
    }
    throw Error("unsupported");
  }
  return { run, close() { controller.abort(); pending = reading = null; } };
}

export function registerArchive(runtime, encode) {
  runtime?.onConnect?.addListener(port => {
    if (port.name !== "vot-long-v1") return;
    const sender = port.sender;
    if (sender?.id !== runtime.id || !Number.isInteger(sender?.tab?.id) ||
        !sender?.origin?.startsWith("https://") || !URL.canParse(sender.url) || new URL(sender.url).origin !== sender.origin) {
      port.disconnect(); return;
    }
    const vault = createVault(sender.origin, encode);
    port.onDisconnect.addListener(() => vault.close());
    let busy = false;
    port.onMessage.addListener(async data => {
      if (busy) { vault.close(); port.disconnect(); return; }
      busy = true;
      let result;
      try { result = { ok: true, value: await vault.run(data) }; }
      catch { result = { ok: false }; }
      busy = false;
      try { port.postMessage(result); } catch { vault.close(); }
    });
  });
}
