import assert from "node:assert/strict";
import { test } from "node:test";

test("Chromium bridge serializes conflicting updates and conditional deletion across two tabs", async () => {
  const values = new Map<string, unknown>();
  const saved = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  let handler: (
    msg: unknown,
    from: unknown,
    reply: (value: unknown) => void,
  ) => boolean;
  const clone = (x: unknown) => JSON.parse(JSON.stringify(x));
  const chrome = {
    runtime: {
      onMessage: {
        addListener: (fn) => {
          handler = fn;
        },
      },
      sendMessage: (msg, reply) =>
        handler(clone(msg), {}, (res) => reply(clone(res))),
    },
    storage: {
      local: {
        get: (key, reply) =>
          queueMicrotask(() => reply(clone({ [key]: values.get(key) }))),
        set: (items, reply) =>
          queueMicrotask(() => {
            for (const [k, v] of Object.entries(items)) values.set(k, clone(v));
            reply();
          }),
        remove: (key, reply) =>
          queueMicrotask(() => {
            values.delete(key);
            reply();
          }),
      },
    },
  };
  try {
    Object.defineProperty(globalThis, "chrome", {
      value: chrome,
      configurable: true,
    });
    const { registerBackgroundStorageBridge } = await import(
      "../src/extension/background/storage-bridge.ts"
    );
    const { handleBridgeRequest } = await import(
      "../src/extension/bridge/request-handler.ts"
    );
    registerBackgroundStorageBridge();
    const key = "lingua-recording-draft-v1:one";
    const swap = (expected, stamp) =>
      handleBridgeRequest("gm_compareDraft", {
        key,
        expected,
        next: stamp && { id: "one", stamp },
      });
    assert.equal(await swap(null, "start"), true);
    const claims = await Promise.all([swap("start", "a"), swap("start", "b")]);
    assert.deepEqual(claims, [true, false]);
    assert.equal(await swap("start", null), false);
    assert.deepEqual(await handleBridgeRequest("gm_getValue", { key }), {
      id: "one",
      stamp: "a",
    });
    assert.equal(await swap("a", null), true);
    assert.equal(await swap("start", "late"), false);
    assert.equal(values.size, 0);
    await assert.rejects(
      handleBridgeRequest("gm_compareDraft", {
        key: "not-a-draft",
        expected: null,
        next: null,
      }),
    );
  } finally {
    if (saved) Object.defineProperty(globalThis, "chrome", saved);
    else Reflect.deleteProperty(globalThis, "chrome");
  }
});
