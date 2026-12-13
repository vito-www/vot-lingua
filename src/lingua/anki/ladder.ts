import debug from "../../utils/debug";
import type { AnkiConnectClient } from "./client";
import {
  GAP_MARK,
  LINGUA_GAP_TEMPLATE,
  LINGUA_LADDER_FIELDS,
  LINGUA_MODEL_NAME,
  LINGUA_PRODUCTION_TEMPLATE,
  MATURE_INTERVAL_DAYS,
} from "./noteModel";

/**
 * The maturation ladder: recognition → the word in context → the whole phrase.
 *
 * Switching production on for a whole deck is one decision taken on one
 * evening, and it lands as a doubled review count the next morning — for every
 * word at once, including the ones mined yesterday. The deck already knows
 * which words have settled, so the decision is made per word instead: a note
 * gains its next card when its current one has survived a three-week interval.
 *
 * Anki does the enforcing, not us. A card whose front renders empty is never
 * created, so a flag field is enough to hold a rung shut — and opening it is a
 * single field write, after which Anki generates the card on its own schedule.
 */

/** Notes flagged per pass, so a first run on a large deck cannot storm. */
const MAX_FLAGS_PER_RUN = 500;

/** Notes whose gap is filled in per install pass. */
const MAX_BACKFILL_PER_RUN = 1000;

/** Notes fetched per `notesInfo` call — whole fields come back with each one. */
const INFO_CHUNK = 200;

/** Field writes in flight at once. Localhost, so this is about politeness. */
const UPDATE_CONCURRENCY = 8;

export type LadderInstallReport = {
  /** Ladder fields that were missing and have now been appended. */
  addedFields: string[];
  /** Existing notes that gained a gap sentence. */
  filledGaps: number;
  /** Notes left over for the next pass, when the deck is large. */
  pendingGaps: number;
  /** Already-studied production cards kept alive through the change. */
  keptProduction: number;
};

export type RipenResult =
  | {
      status: "ok";
      /** Words that just gained the gap card. */
      gap: number;
      /** Words that just gained the production card. */
      production: number;
      /** Words left for the next pass. */
      pending: number;
    }
  | { status: "not-installed"; missing: string[] }
  | { status: "failed"; reason: string };

/** Local date, which is the calendar Anki's own day rollover follows. */
export function ripeStamp(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const BOLD_RUN = /<b\b[^>]*>([\s\S]*?)<\/b>/iu;

/**
 * Recovers a gap from a note mined before the `Gap` field existed.
 *
 * The rendered sentence already marks the word with `<b>`, which is the same
 * range `renderGap` would have cut — so the old notes carry their own answer
 * and the ladder does not have to skip a collection's entire history. Returns
 * "" when there is no marked word, which is the case for sentence cards.
 */
export function gapFromSentenceHtml(html: string): string {
  if (!html) return "";

  const match = BOLD_RUN.exec(html);
  if (!match?.[1].trim()) return "";

  return (
    html.slice(0, match.index) +
    GAP_MARK +
    html.slice(match.index + match[0].length)
  );
}

/**
 * Anki's own search does the selecting.
 *
 * `prop:ivl>=N` on a named template is the whole rule — "this card has held a
 * three-week interval" — and an empty flag field (`RipeGap:`) is how the note
 * says it has not been promoted yet. Reimplementing either on our side would
 * mean copying the scheduler's calendar and getting it wrong at rollover.
 */
export function gapStageQuery(days = MATURE_INTERVAL_DAYS): string {
  return `"note:${LINGUA_MODEL_NAME}" "card:Recognition" "prop:ivl>=${days}" "RipeGap:" -"Gap:"`;
}

export function productionStageQueries(days = MATURE_INTERVAL_DAYS): string[] {
  return [
    // The ordinary path: the middle rung has been held for three weeks.
    `"note:${LINGUA_MODEL_NAME}" "card:Gap" "prop:ivl>=${days}" "RipeProduction:"`,
    // Sentence cards have no single word to remove, so they have no middle
    // rung to mature — without this they would sit on recognition forever.
    `"note:${LINGUA_MODEL_NAME}" "card:Recognition" "prop:ivl>=${days}" "Gap:" "RipeProduction:"`,
  ];
}

type UpdateOutcome = { done: number; failure: string | null };

async function updateNotes(
  client: AnkiConnectClient,
  updates: { id: number; fields: Record<string, string> }[],
): Promise<UpdateOutcome> {
  let done = 0;
  let failure: string | null = null;

  for (let index = 0; index < updates.length; index += UPDATE_CONCURRENCY) {
    const chunk = updates.slice(index, index + UPDATE_CONCURRENCY);
    const results = await Promise.allSettled(
      chunk.map((note) => client.invoke("updateNoteFields", { note })),
    );

    for (const result of results) {
      if (result.status === "fulfilled") {
        done += 1;
        continue;
      }
      // One note that refuses to update must not hide the rest, but the reason
      // still has to reach the user rather than a silently smaller number.
      failure ??=
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason);
    }
  }

  return { done, failure };
}

/** Writes one field on every note the query returns, up to `limit`. */
async function flagNotes(
  client: AnkiConnectClient,
  query: string,
  field: string,
  stamp: string,
  limit: number,
): Promise<{ flagged: number; pending: number; failure: string | null }> {
  const ids = await client.invoke("findNotes", { query });
  if (!ids.length) return { flagged: 0, pending: 0, failure: null };

  const batch = ids.slice(0, limit);
  const { done, failure } = await updateNotes(
    client,
    batch.map((id) => ({ id, fields: { [field]: stamp } })),
  );

  return { flagged: done, pending: ids.length - batch.length, failure };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * A missing note type or field reads as "the ladder was never installed".
 *
 * Matched on Anki's own wording rather than on the error class, so this module
 * keeps to type-only imports from the transport. None of the transport's other
 * failures come close to these phrases: an unreachable Anki says it could not
 * be reached, and a timeout says it did not answer.
 */
function isMissingSchema(error: unknown): boolean {
  return /no such field|not found|invalid search|does not exist/iu.test(
    describe(error),
  );
}

/**
 * Brings an existing note type up to the ladder: three fields, two gated
 * templates, and a gap recovered for everything mined before today.
 *
 * Adding fields is a schema change, so this only ever runs from the button in
 * settings — never from the mining path, where it would quietly cost the user a
 * full AnkiWeb upload in the middle of a video.
 */
export async function installLadder(
  client: AnkiConnectClient,
): Promise<LadderInstallReport> {
  const existing = await client.invoke("modelFieldNames", {
    modelName: LINGUA_MODEL_NAME,
  });

  const addedFields: string[] = [];
  for (const field of LINGUA_LADDER_FIELDS) {
    if (existing.includes(field)) continue;
    await client.invoke("modelFieldAdd", {
      modelName: LINGUA_MODEL_NAME,
      fieldName: field,
    });
    addedFields.push(field);
  }

  await installTemplates(client);

  // Order matters: the rescue below searches by template name, which only
  // becomes a valid search term once the template exists.
  const keptProduction = await keepStudiedProductionCards(client);
  const gaps = await backfillGaps(client);

  debug.log("[lingua] ladder installed", {
    addedFields,
    keptProduction,
    filledGaps: gaps.filled,
  });

  return {
    addedFields,
    filledGaps: gaps.filled,
    pendingGaps: gaps.pending,
    keptProduction,
  };
}

/**
 * Adds the two gated templates, leaving every other template untouched —
 * including a Recognition card the user has since edited to their own taste.
 * The call replaces the whole set rather than merging into it, so what is not
 * ours has to be read back and sent again.
 */
async function installTemplates(client: AnkiConnectClient): Promise<void> {
  const current = await client.invoke("modelTemplates", {
    modelName: LINGUA_MODEL_NAME,
  });

  const templates: Record<string, { Front: string; Back: string }> = {};

  for (const [name, value] of Object.entries(current ?? {})) {
    const template = value as { Front?: string; Back?: string };
    templates[name] = {
      Front: template.Front ?? "",
      Back: template.Back ?? "",
    };
  }

  for (const template of [LINGUA_GAP_TEMPLATE, LINGUA_PRODUCTION_TEMPLATE]) {
    templates[template.Name ?? ""] = {
      Front: template.Front,
      Back: template.Back,
    };
  }

  await client.invoke("updateModelTemplates", {
    model: { name: LINGUA_MODEL_NAME, templates },
  });
}

/**
 * Keeps production cards that are already in circulation.
 *
 * Gating the template means every existing production card suddenly renders an
 * empty front, and Anki treats those as empty cards. Their scheduling — months
 * of it, in a deck that switched production on early — would be thrown away by
 * the next "Empty cards" run. A card with reviews behind it has earned its
 * place, so its note is flagged ripe immediately and nothing changes for it.
 */
async function keepStudiedProductionCards(
  client: AnkiConnectClient,
): Promise<number> {
  const query = `"note:${LINGUA_MODEL_NAME}" "card:Production" -"is:new" "RipeProduction:"`;

  const { flagged, failure } = await flagNotes(
    client,
    query,
    "RipeProduction",
    ripeStamp(),
    // Deliberately unbounded in practice: a half-rescued deck is worse than a
    // slow install, because the other half loses its scheduling.
    Number.MAX_SAFE_INTEGER,
  );

  if (failure) {
    debug.warn("[lingua] could not keep every production card", failure);
  }

  return flagged;
}

/** Fills `Gap` for notes mined before the field existed. */
async function backfillGaps(
  client: AnkiConnectClient,
): Promise<{ filled: number; pending: number }> {
  const ids = await client.invoke("findNotes", {
    query: `"note:${LINGUA_MODEL_NAME}" "Gap:" -"Word:"`,
  });

  if (!ids.length) return { filled: 0, pending: 0 };

  const batch = ids.slice(0, MAX_BACKFILL_PER_RUN);
  const updates: { id: number; fields: Record<string, string> }[] = [];

  for (let index = 0; index < batch.length; index += INFO_CHUNK) {
    const notes = await client.invoke("notesInfo", {
      notes: batch.slice(index, index + INFO_CHUNK),
    });

    for (const note of notes) {
      const gap = gapFromSentenceHtml(note.fields.Sentence?.value ?? "");
      if (!gap) continue;
      updates.push({ id: note.noteId, fields: { Gap: gap } });
    }
  }

  const { done, failure } = await updateNotes(client, updates);
  if (failure) {
    debug.warn("[lingua] could not fill every gap", failure);
  }

  return { filled: done, pending: ids.length - batch.length };
}

/**
 * One pass of promotions. Cheap enough to run on any video that loads: two
 * searches that usually return nothing, and a field write per word that has
 * come of age since the last pass.
 */
export async function ripenLadder(
  client: AnkiConnectClient,
  options: { days?: number } = {},
): Promise<RipenResult> {
  const days = options.days ?? MATURE_INTERVAL_DAYS;

  try {
    const fields = await client.invoke("modelFieldNames", {
      modelName: LINGUA_MODEL_NAME,
    });
    const missing = LINGUA_LADDER_FIELDS.filter(
      (field) => !fields.includes(field),
    );
    if (missing.length) {
      return { status: "not-installed", missing };
    }

    const stamp = ripeStamp();
    let pending = 0;
    let failure: string | null = null;

    const gap = await flagNotes(
      client,
      gapStageQuery(days),
      "RipeGap",
      stamp,
      MAX_FLAGS_PER_RUN,
    );
    pending += gap.pending;
    failure ??= gap.failure;

    let production = 0;
    for (const query of productionStageQueries(days)) {
      const stage = await flagNotes(
        client,
        query,
        "RipeProduction",
        stamp,
        MAX_FLAGS_PER_RUN,
      );
      production += stage.flagged;
      pending += stage.pending;
      failure ??= stage.failure;
    }

    if (failure && !gap.flagged && !production) {
      return { status: "failed", reason: failure };
    }

    if (gap.flagged || production) {
      debug.log("[lingua] ladder ripened", {
        gap: gap.flagged,
        production,
        pending,
      });
    }

    return { status: "ok", gap: gap.flagged, production, pending };
  } catch (error) {
    if (isMissingSchema(error)) {
      return { status: "not-installed", missing: [...LINGUA_LADDER_FIELDS] };
    }
    return { status: "failed", reason: describe(error) };
  }
}
