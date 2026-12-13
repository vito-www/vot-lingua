import assert from "node:assert/strict";
import { test } from "node:test";
import {
  RecordingDraftStore,
  type DraftStorage,
  type RecordingDraft,
} from "../src/lingua/capture/drafts.ts";
import {
  draftCompare,
  DRAFT_PREFIX,
} from "../src/lingua/capture/draftCompare.ts";

function draft(id = "one"): RecordingDraft {
  return {
    id,
    textOnly: true,
    durationMs: 2000,
    trimStartMs: 0,
    trimEndMs: 2000,
    capture: {
      kind: "sentence",
      word: "",
      wordKey: "Hello there",
      wordTranslation: "",
      sentence: "Hello there",
      sentenceTranslation: "",
      wordStart: -1,
      wordEnd: -1,
      contexts: [],
      createdAt: 1,
      source: {
        title: "Test",
        url: "https://example.invalid/watch",
        host: "example.invalid",
        videoId: "test",
        startMs: 500,
        endMs: 2500,
        language: "en",
      },
    },
  };
}

function tabs() {
  const values = new Map<string, RecordingDraft>();
  const db: DraftStorage = {
    list: async () => [...values.keys()],
    get: async (key) => structuredClone(values.get(key)),
    set: async (key, value) => {
      values.set(key, structuredClone(value));
    },
    delete: async (key) => {
      values.delete(key);
    },
  };
  // Two independent stores using the same serialized background writer.
  const compare = draftCompare(db);
  const tab = () => new RecordingDraftStore({ ...db, compare });
  return { db, tab, a: tab(), b: tab() };
}

test("late translation is a one-field conditional patch; edited/deleted drafts stay untouched", async () => {
  const { a, b } = tabs();
  const first = draft();
  await a.save(first);
  const [other] = await b.list();
  other.capture.sentenceTranslation = "Ручной перевод";
  await b.save(other);
  assert.equal(
    await a.applyTranslation(first.id, first.revision, "late"),
    null,
  );
  assert.equal(
    await a.applyTranslation(first.id, other.revision, "late"),
    null,
  );
  assert.equal(
    (await a.list())[0].capture.sentenceTranslation,
    "Ручной перевод",
  );
  await b.remove(other);
  assert.equal(
    await a.applyTranslation(first.id, other.revision, "late"),
    null,
  );
  await assert.rejects(a.save(first), /другой вкладке/);
  assert.deepEqual(await a.list(), []);
  const fresh = draft("two");
  await a.save(fresh);
  const translated = await a.applyTranslation(
    fresh.id,
    fresh.revision,
    "Привет",
  );
  assert.equal(translated?.capture.sentenceTranslation, "Привет");
  assert.notEqual(translated?.revision, fresh.revision);
});

test("race: a deletion between translation read and CAS cannot resurrect a draft", async () => {
  const { a, db } = tabs();
  const first = draft();
  await a.save(first);
  const compare = draftCompare(db);
  const delayed = new RecordingDraftStore({
    ...db,
    compare: async (...args) => {
      await a.remove(first);
      return compare(...args);
    },
  });
  assert.equal(
    await delayed.applyTranslation(first.id, first.revision, "late"),
    null,
  );
  assert.deepEqual(await a.list(), []);
});

test("same draft in two tabs: only one claim can invoke Anki", async () => {
  const { a, b } = tabs();
  const first = draft();
  await a.save(first);
  const [other] = await b.list();
  let calls = 0;
  const add = async () => ({ status: "added" as const, noteId: ++calls });
  await Promise.allSettled([a.send(first, add), b.send(other, add)]);
  assert.equal(calls, 1);
  assert.deepEqual(await b.list(), []);
  await assert.rejects(b.send(other, add), /другой вкладке/);
  assert.equal(calls, 1);
});

for (const edit of [false, true]) {
  test(
    "receipt survives failed deletion and restart, edited=" + edit,
    async () => {
      const { a, db, tab } = tabs();
      const first = draft();
      let calls = 0;
      const add = async () => ({ status: "added" as const, noteId: ++calls });
      const del = db.delete;
      db.delete = async () => {
        throw Error("offline storage");
      };
      await assert.rejects(a.send(first, add), /уже в Anki/);
      db.delete = del;
      const restarted = tab();
      const [item] = await restarted.list();
      assert.equal(item.delivery?.result?.status, "added");
      if (edit) item.capture.sentenceTranslation = "edited after confirmation";
      const outcome = await restarted.send(item, add);
      assert.equal(calls, 1);
      if (!edit) {
        assert.equal(outcome.status, "added");
        assert.deepEqual(await a.list(), []);
      } else {
        assert.equal(outcome.status, "failed");
        const [saved] = await a.list();
        assert.equal(
          saved.capture.sentenceTranslation,
          "edited after confirmation",
        );
        assert.notEqual(saved.delivery.revision, saved.revision);
      }
    },
  );
}

test("edit while Anki is writing is neither resent nor removed by the old receipt", async () => {
  const { a, b } = tabs();
  const first = draft();
  await a.save(first);
  const [other] = await b.list();
  const result = await a.send(first, async (frozen) => {
    other.capture.sentence = "new text";
    await b.save(other);
    assert.equal(frozen.capture.sentence, "Hello there");
    return { status: "added", noteId: 99 };
  });
  assert.equal(result.status, "failed");
  assert.equal((await a.list())[0].capture.sentence, "new text");
});

test("failure to persist the Anki response leaves a durable claim, not a blind retry", async () => {
  const { a, db, tab } = tabs();
  const save = db.set;
  let calls = 0;
  await assert.rejects(
    a.send(draft(), async () => {
      db.set = async () => {
        throw Error("quota");
      };
      return { status: "added", noteId: ++calls };
    }),
    /Проверьте/,
  );
  db.set = save;
  const reload = tab();
  const [item] = await reload.list();
  const result = await reload.send(item, async () => ({
    status: "added",
    noteId: ++calls,
  }));
  assert.equal(result.status, "uncertain");
  assert.equal(calls, 1);
  await assert.rejects(reload.acknowledge(item), /две минуты/);
});

test("legacy unversioned drafts can be edited and upgraded", async () => {
  const { a, db } = tabs();
  await db.set(DRAFT_PREFIX + "one", draft());
  const [legacy] = await a.list();
  legacy.capture.sentenceTranslation = "new";
  await a.save(legacy);
  assert.ok(legacy.stamp);
  assert.notEqual(legacy.revision, "legacy");
});

// The real Anki client and service use a synthetic fetch transport only.
async function anki(
  deck: string,
  respond: (action: string, params: any) => unknown,
) {
  Object.assign(globalThis, { DEBUG_MODE: true });
  const { AnkiConnectClient } = await import("../src/lingua/anki/client.ts");
  const { AnkiService } = await import("../src/lingua/anki/service.ts");
  const { LINGUA_MODEL_NAME: model, LINGUA_CLOZE_MODEL_NAME: cloze } =
    await import("../src/lingua/anki/noteModel.ts");
  const client = new AnkiConnectClient({
    url: "https://example.invalid",
    fetchImpl: (async (_url, init) => {
      const { action, params } = JSON.parse(String(init?.body));
      let result: unknown;
      if (action === "modelNames") result = [model, cloze];
      else if (action === "deckNames") result = [deck];
      else if (action === "canAddNotesWithErrorDetail")
        result = [{ canAdd: true }];
      else if (action === "addTags") result = null;
      else result = respond(action, params);
      return Response.json({ result, error: null });
    }) as typeof fetch,
  });
  return {
    service: new AnkiService(
      { deckName: deck, mergeContexts: true, url: client.url },
      client,
    ),
    model,
    cloze,
  };
}
const note = (noteId: number, modelName: string, key = "hello") => ({
  noteId,
  modelName,
  cards: [noteId * 10],
  fields: {
    Key: { value: key },
    Sentence: { value: "Hello there" },
    Audio: { value: "" },
    Word: { value: "hello" },
    Contexts: { value: "" },
  },
});
const card = (id: number, deckName: string) => ({
  cardId: id * 10,
  note: id,
  deckName,
});

test("deck-scoped sentence and cloze lookup ignores other decks, escapes search operators", async () => {
  const deck = 'A "quoted" * _ ' + String.fromCharCode(92) + " class";
  const queries: string[] = [],
    writes: string[] = [];
  let scope: string;
  const { service, model, cloze } = await anki(deck, (action, params) => {
    switch (action) {
      case "findNotes":
        queries.push(params.query);
        return [1];
      case "notesInfo":
        return [
          note(
            1,
            scope,
            scope === cloze ? "cloze:hello there:0:5" : "Hello there",
          ),
        ];
      case "cardsInfo":
        return [card(1, "Another")];
      case "addNote":
        writes.push(params.note.deckName);
        return 42;
      default:
        throw Error(action);
    }
  });
  const capture = draft().capture;
  scope = model;
  assert.equal(await service.checkDuplicate(capture), null);
  assert.equal((await service.add(capture)).status, "added");
  capture.cloze = { start: 0, end: 5 };
  scope = cloze;
  assert.equal(await service.checkDuplicate(capture), null);
  assert.deepEqual(writes, [deck]);
  assert.ok(queries.length >= 4);
  const escaped = String.raw`"deck:A \"quoted\" \* \_ \\ class"`;
  for (const query of queries) assert.ok(query.startsWith(escaped), query);
});

test("same text across decks chooses the matching child, retains unmerged picture", async () => {
  let target = 0;
  const { service, model } = await anki("Mine", (action, params) => {
    if (action === "findNotes") return [1, 2];
    if (action === "notesInfo") return [note(1, model), note(2, model)];
    if (action === "cardsInfo")
      return params.cards[0] === 10
        ? [card(1, "Other")]
        : [card(2, "Mine::Sub")];
    if (action === "updateNoteFields") {
      target = params.note.id;
      return null;
    }
    throw Error(action);
  });
  const item = draft();
  item.capture.audio = {
    filename: "a.wav",
    data: "QQ==",
    bytes: 1,
    mime: "audio/wav",
  };
  item.capture.picture = {
    filename: "a.jpg",
    data: "QQ==",
    bytes: 1,
    mime: "image/jpeg",
  };
  assert.equal((await service.add(item.capture)).status, "partial");
  assert.equal(target, 2);
});

test("word context merge preserves local media, records partial receipt and does not retry", async () => {
  const { a, tab } = tabs();
  let updates = 0;
  const { service, model } = await anki("Mine", (action, params) => {
    if (action === "findNotes") return [1, 2];
    if (action === "notesInfo")
      return params.notes.map((id: number) => note(id, model));
    if (action === "cardsInfo")
      return params.cards[0] === 10 ? [card(1, "Other")] : [card(2, "Mine")];
    if (action === "updateNoteFields") {
      assert.equal(params.note.id, 2);
      assert.match(params.note.fields.Contexts, /there/);
      updates++;
      return null;
    }
    throw Error(action);
  });
  const item = draft();
  Object.assign(item.capture, {
    kind: "word",
    wordKey: "hello",
    word: "Hello",
    wordStart: 0,
    wordEnd: 5,
    picture: { filename: "a.jpg", data: "QQ==", bytes: 1, mime: "image/jpeg" },
  });
  const add = (d: RecordingDraft) => service.add(d.capture);
  assert.equal((await a.send(item, add)).status, "partial");
  const reopened = tab();
  const [pending] = await reopened.list();
  assert.equal(pending.capture.picture?.data, "QQ==");
  assert.equal((await reopened.send(pending, add)).status, "partial");
  assert.equal(updates, 1);
});

test("unconfirmed Anki mutation requires explicit review even after a restart", async () => {
  const { a, tab } = tabs();
  let writes = 0;
  const { service } = await anki("Mine", (action) => {
    if (action === "findNotes") return [];
    if (action === "addNote") {
      writes++;
      throw Error("timeout");
    }
    throw Error(action);
  });
  const add = (d: RecordingDraft) => service.add(d.capture);
  assert.equal((await a.send(draft(), add)).status, "uncertain");
  const reload = tab();
  const [saved] = await reload.list();
  saved.capture.sentenceTranslation = "manual edit";
  assert.equal((await reload.send(saved, add)).status, "uncertain");
  assert.equal(
    (await reload.list())[0].capture.sentenceTranslation,
    "manual edit",
  );
  assert.equal(writes, 1);
  await reload.acknowledge(saved);
  assert.equal(writes, 1, "acknowledging a check does not send anything");
  await reload.send(saved, add);
  assert.equal(writes, 2);
});
