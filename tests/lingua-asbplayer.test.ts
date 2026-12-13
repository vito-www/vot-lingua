import assert from "node:assert/strict";
import { test } from "node:test";
import { sendAsbplayerTrack } from "../src/extension/background/asbplayer.ts";

type Port = Parameters<typeof sendAsbplayerTrack>[0];
type Listener = Parameters<Port["onMessage"]["addListener"]>[0];
type Request = { jsonrpc: string; id: string; method: string; params: object };

function peer(answer: (request: Request) => object | null) {
  const requests: Request[] = [];
  const listeners = new Set<Listener>();
  let closed = false;
  let onDisconnect: () => void;
  const port: Port = {
    onMessage: {
      addListener: (listener) => listeners.add(listener),
      removeListener: (listener) => listeners.delete(listener),
    },
    onDisconnect: {
      addListener: (listener) => {
        onDisconnect = listener;
      },
    },
    postMessage(message) {
      const request = message as Request;
      requests.push(request);
      queueMicrotask(() => {
        const reply = answer(request);
        if (!reply) return port.disconnect();
        for (const listener of listeners) {
          listener({
            jsonrpc: "2.0",
            id: "unrelated",
            error: { message: "other request" },
          });
          listener({ jsonrpc: "2.0", id: request.id, ...reply });
        }
      });
    },
    disconnect() {
      closed = true;
      onDisconnect();
    },
  };
  return { port, requests, closed: () => closed && !listeners.size };
}

const file = {
  name: "Урок.srt",
  base64: Buffer.from("1\n00:00:01,020 --> 00:00:02,350\nПривет 👋").toString(
    "base64",
  ),
};
const active = async () => {};

test("waits for approval and sends exactly one UTF-8 subtitle file", async () => {
  const asb = peer(({ method }) => ({
    result:
      method === "initialize"
        ? { state: "pending" }
        : method === "approval-state"
          ? { state: "approved" }
          : {},
  }));
  await sendAsbplayerTrack(asb.port, "1.2.3", file, active);
  assert.deepEqual(
    asb.requests.map((r) => r.method),
    ["initialize", "approval-state", "load-subtitles"],
  );
  assert.deepEqual(asb.requests[0].params, {
    name: "VOT Lingua",
    version: "1.2.3",
  });
  assert.deepEqual(asb.requests[2].params, { files: [file] });
  assert.ok(asb.closed());
});

test("refusal, disconnect and a changed active tab never publish the track", async () => {
  for (const result of [{ state: "denied" }, null, { state: "approved" }]) {
    const asb = peer(() => result && { result });
    await assert.rejects(
      sendAsbplayerTrack(asb.port, "1", file, async () => {
        throw new Error("tab changed");
      }),
    );
    assert.deepEqual(
      asb.requests.map((r) => r.method),
      ["initialize"],
    );
    assert.ok(asb.closed());
  }
});

test("propagates a load error and releases the port", async () => {
  const asb = peer(({ method }) =>
    method === "initialize"
      ? { result: { state: "approved" } }
      : { error: { message: "No media" } },
  );
  await assert.rejects(
    sendAsbplayerTrack(asb.port, "1", file, active),
    /No media/,
  );
  assert.ok(asb.closed());
});
