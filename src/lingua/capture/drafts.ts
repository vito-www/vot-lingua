import type {
  LinguaAddOutcome,
  LinguaCapture,
  LinguaMediaBlob,
} from "../types";
import { assessAudio } from "./audioQuality";
import { readClipWav, trimDraftCapture } from "./trim";
import type { DraftCueRange } from "./cueRange";

import {
  DRAFT_PREFIX as PREFIX,
  draftCompare,
  type DraftCompare,
} from "./draftCompare";

type Receipt = Extract<
  LinguaAddOutcome,
  { status: "added" | "merged" | "partial" | "uncertain" }
>;
type Delivery = {
  id: string;
  revision: string;
  started: number;
  // No result: the browser may have closed while Anki was writing.
  result?: Receipt;
};

export type RecordingDraft = {
  /** revision only changes on edits; stamp also changes on delivery transitions. */
  revision?: string;
  stamp?: string;
  delivery?: Delivery;
  id: string;
  capture: LinguaCapture;
  /** Offsets in the original WAV, which is retained for reversible trimming. */
  trimStartMs: number;
  trimEndMs: number;
  durationMs: number;
  originalPicture?: LinguaMediaBlob;
  /** Quiet clips require an explicit acknowledgement after listening. */
  quietAudioAccepted?: boolean;
  /** Explicit text capture; manual recordings still require audio. */
  textOnly?: boolean;
  cues?: DraftCueRange;
};

export interface DraftStorage {
  compare?: DraftCompare<RecordingDraft>;
  list(): Promise<readonly string[]>;
  get(key: string): Promise<RecordingDraft | undefined>;
  set(key: string, draft: RecordingDraft): Promise<void>;
  delete(key: string): Promise<void>;
}

const conflict = () =>
  new Error(
    "Черновик изменён или удалён в другой вкладке. Откройте очередь заново.",
  );
const uncertain =
  "Отправка ещё идёт или ответ Anki не получен. Проверьте карточку в Anki перед повтором.";
const revisionOf = (draft: RecordingDraft) => draft.revision ?? "legacy";
function syncMetadata(target: RecordingDraft, source: RecordingDraft) {
  target.revision = revisionOf(source);
  target.stamp = source.stamp;
  if (source.delivery) target.delivery = structuredClone(source.delivery);
  else delete target.delivery;
}

// Chrome may reorder JSON keys and omit undefined properties on round-trip.
// Compare values, not serialization order (and never duplicate base64 strings).
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every(
    (key) => sameValue(left[key], right[key]),
  );
}
function content({ stamp, delivery, revision, ...draft }: RecordingDraft) {
  return { ...draft, quietAudioAccepted: Boolean(draft.quietAudioAccepted) };
}

export function deliveryNotice(draft: RecordingDraft): string {
  const receipt = draft.delivery;
  if (!receipt) return "";
  if (!receipt.result || receipt.result.status === "uncertain")
    return uncertain;
  if (receipt.result.status === "partial")
    return (
      receipt.result.reason +
      (receipt.revision === draft.revision
        ? ""
        : " Последние изменения остались в очереди.")
    );
  if (receipt.revision !== draft.revision)
    return "Предыдущая версия уже в Anki. Новые правки сохранены только в очереди. Сверьте версии перед отправкой.";
  return "Карточка уже в Anki. Повтор без правок завершит только очистку очереди.";
}

export function validateDraftForSending(draft: RecordingDraft): void {
  if (!draft.capture.sentence.trim()) throw new Error("Введите текст реплики");
  if (draft.textOnly && !draft.capture.audio) return;
  const capture = trimDraftCapture(draft);
  const quality = assessAudio(readClipWav(capture.audio).samples, 32768);
  if (
    quality.state === "silent" ||
    (quality.state === "quiet" && !draft.quietAudioAccepted)
  )
    throw new Error(quality.message);
}

/** One key per recording: two tabs creating drafts cannot overwrite a shared list. */
export class RecordingDraftStore {
  private readonly pending = new Map<string, Promise<void>>();
  private readonly sending = new Map<string, Promise<LinguaAddOutcome>>();
  private readonly compare: DraftCompare<RecordingDraft>;

  constructor(private readonly storage: DraftStorage) {
    this.compare = storage.compare ?? draftCompare(storage);
  }

  async list(): Promise<RecordingDraft[]> {
    const keys = (await this.storage.list()).filter((key) =>
      key.startsWith(PREFIX),
    );
    const drafts = await Promise.all(keys.map((key) => this.storage.get(key)));
    return drafts
      .filter((draft): draft is RecordingDraft =>
        Boolean(
          draft?.id &&
            (draft.capture?.audio ||
              (draft.textOnly && draft.capture?.sentence)) &&
            Number.isFinite(draft.durationMs),
        ),
      )
      .map((draft) => ({ ...draft, revision: revisionOf(draft) }))
      .sort((a, b) => b.capture.createdAt - a.capture.createdAt);
  }

  private async commit(
    id: string,
    before: RecordingDraft | undefined,
    after: RecordingDraft | null,
  ) {
    if (after) after.stamp = crypto.randomUUID();
    const expected = before ? (before.stamp ?? "") : null;
    if (!(await this.compare(PREFIX + id, expected, after))) throw conflict();
  }

  save(draft: RecordingDraft): Promise<void> {
    const snapshot = structuredClone(draft);
    const previous = this.pending.get(draft.id) ?? Promise.resolve();
    const task = previous
      .catch(() => {})
      .then(async () => {
        const current = await this.storage.get(PREFIX + draft.id);
        if (
          current
            ? revisionOf(current) !== draft.revision
            : draft.revision !== undefined
        )
          throw conflict();
        if (
          current?.revision &&
          sameValue(content(snapshot), content(current))
        ) {
          syncMetadata(draft, current);
          return;
        }
        snapshot.revision = crypto.randomUUID();
        if (current?.delivery) snapshot.delivery = current.delivery;
        else delete snapshot.delivery;
        await this.commit(draft.id, current, snapshot);
        syncMetadata(draft, snapshot);
      });
    this.pending.set(draft.id, task);
    void task
      .finally(() => {
        if (this.pending.get(draft.id) === task) this.pending.delete(draft.id);
      })
      .catch(() => {});
    return task;
  }

  async applyTranslation(id: string, revision: string, text: string) {
    const current = await this.storage.get(PREFIX + id);
    if (
      !current ||
      revisionOf(current) !== revision ||
      current.delivery ||
      current.capture.sentenceTranslation.trim()
    )
      return null;
    if (!text.trim()) return current;
    const next = {
      ...current,
      revision: crypto.randomUUID(),
      stamp: crypto.randomUUID(),
      capture: { ...current.capture, sentenceTranslation: text },
    };
    return (await this.compare(PREFIX + id, current.stamp ?? "", next))
      ? next
      : null;
  }

  /** Explicit deletion only. Automatic cleanup also checks the receipt below. */
  async remove(draft: RecordingDraft): Promise<void> {
    await this.pending.get(draft.id);
    const current = await this.storage.get(PREFIX + draft.id);
    if (
      !current ||
      revisionOf(current) !== draft.revision ||
      current.stamp !== draft.stamp
    )
      throw conflict();
    await this.commit(draft.id, current, null);
  }

  /** Explicit user acknowledgement after checking the actual Anki collection. */
  async acknowledge(draft: RecordingDraft) {
    const current = await this.storage.get(PREFIX + draft.id);
    if (
      !current?.delivery ||
      current.stamp !== draft.stamp ||
      current.delivery.id !== draft.delivery?.id
    )
      throw conflict();
    if (
      current.delivery.revision === current.revision &&
      current.delivery.result &&
      current.delivery.result.status !== "uncertain"
    )
      throw new Error(deliveryNotice(current));
    if (
      !current.delivery.result &&
      Date.now() - current.delivery.started < 120000
    )
      throw new Error(
        "Запрос ещё может выполняться. Подождите две минуты и проверьте Anki.",
      );
    const next = { ...current };
    delete next.delivery;
    await this.commit(draft.id, current, next);
    syncMetadata(draft, next);
  }

  private async cleanup(confirmed: RecordingDraft): Promise<LinguaAddOutcome> {
    const delivery = confirmed.delivery;
    if (!delivery?.result || delivery.result.status === "uncertain")
      return { status: "uncertain", reason: uncertain };
    if (delivery.revision !== confirmed.revision)
      return { status: "failed", reason: deliveryNotice(confirmed) };
    if (delivery.result.status === "partial") return delivery.result;
    try {
      await this.commit(confirmed.id, confirmed, null);
    } catch {
      throw new Error(
        "Карточка уже в Anki, но черновик не удалён. Проверьте актуальную версию в очереди.",
      );
    }
    return delivery.result;
  }

  private async deliver(
    draft: RecordingDraft,
    add: (snapshot: RecordingDraft) => Promise<LinguaAddOutcome>,
  ): Promise<LinguaAddOutcome> {
    await this.save(draft);
    const current = await this.storage.get(PREFIX + draft.id);
    if (!current || current.stamp !== draft.stamp) throw conflict();
    if (current.delivery) return this.cleanup(current);
    validateDraftForSending(current);
    const attempt: Delivery = {
      id: crypto.randomUUID(),
      revision: current.revision,
      started: Date.now(),
    };
    const pending = { ...current, delivery: attempt };
    // Persist BEFORE calling Anki. A crash or failed receipt write then blocks
    // automatic retransmission instead of turning a timeout into a second send.
    await this.commit(draft.id, current, pending);
    syncMetadata(draft, pending);
    let result: LinguaAddOutcome;
    try {
      result = await add(structuredClone(current));
    } catch (error) {
      throw new Error(uncertain + " " + String(error));
    }

    // Another tab may have edited the note while Anki was busy. Attach the
    // receipt to the original revision without rolling back that edit.
    const latest = await this.storage.get(PREFIX + draft.id);
    if (latest?.delivery?.id !== attempt.id) throw new Error(uncertain);
    const next = { ...latest };
    if (result.status === "failed" || result.status === "duplicate")
      delete next.delivery;
    else next.delivery = { ...attempt, result };
    try {
      await this.commit(draft.id, latest, next);
    } catch {
      throw new Error("Не удалось записать результат отправки. " + uncertain);
    }
    if (draft.revision === next.revision) syncMetadata(draft, next);
    if (!next.delivery) return result;
    return this.cleanup(next);
  }

  send(
    draft: RecordingDraft,
    add: (snapshot: RecordingDraft) => Promise<LinguaAddOutcome>,
  ) {
    const running = this.sending.get(draft.id);
    if (running) return running;
    const task = this.deliver(draft, add);
    this.sending.set(draft.id, task);
    void task.finally(() => this.sending.delete(draft.id)).catch(() => {});
    return task;
  }

  /** Send sequentially so per-note duplicate checks see earlier successes in this batch. */
  async sendMany(
    drafts: readonly RecordingDraft[],
    add: (draft: RecordingDraft) => Promise<LinguaAddOutcome>,
    onResult?: (draft: RecordingDraft, outcome: LinguaAddOutcome) => void,
  ): Promise<LinguaAddOutcome[]> {
    const results: LinguaAddOutcome[] = [];
    for (const draft of [
      ...new Map(drafts.map((item) => [item.id, item])).values(),
    ]) {
      let outcome: LinguaAddOutcome;
      try {
        outcome = await this.send(draft, add);
      } catch (error) {
        outcome = {
          status: "failed",
          reason: error instanceof Error ? error.message : String(error),
        };
      }
      results.push(outcome);
      onResult?.(draft, outcome);
    }
    return results;
  }
}
