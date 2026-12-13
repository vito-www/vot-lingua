/**
 * AnkiConnect protocol types (API version 6).
 *
 * Only the actions VOT Lingua actually uses are modelled. The action map gives
 * `AnkiConnectClient.invoke` full parameter/result inference, so a typo in an
 * action name or a missing param is a compile error rather than a runtime
 * `{ error: "unsupported action" }` in the middle of a video.
 */

export type AnkiConnectVersion = 6;

export type AnkiDuplicateScope = "deck" | "collection";

export type AnkiDuplicateScopeOptions = {
  deckName?: string;
  checkChildren?: boolean;
  checkAllModels?: boolean;
};

export type AnkiNoteOptions = {
  allowDuplicate?: boolean;
  duplicateScope?: AnkiDuplicateScope;
  duplicateScopeOptions?: AnkiDuplicateScopeOptions;
};

/**
 * Media attached to a note. AnkiConnect accepts exactly one source per asset:
 * `data` (base64), `path` or `url`. We always send base64, because the frame
 * and the audio clip are produced in the browser and never touch the disk.
 */
export type AnkiMediaAsset = {
  filename: string;
  data: string;
  /** Note fields the `[sound:...]` / `<img>` reference is appended to. */
  fields: string[];
  skipHash?: string;
};

export type AnkiNote = {
  deckName: string;
  modelName: string;
  fields: Record<string, string>;
  tags: string[];
  options?: AnkiNoteOptions;
  audio?: AnkiMediaAsset[];
  video?: AnkiMediaAsset[];
  picture?: AnkiMediaAsset[];
};

export type AnkiNoteInfo = {
  noteId: number;
  modelName: string;
  tags: string[];
  fields: Record<string, { value: string; order: number }>;
  cards: number[];
};

export type AnkiCardInfo = {
  cardId: number;
  note: number;
  deckName: string;
  /** 0 = new, 1 = learning, 2 = review, 3 = relearning. */
  type: number;
  queue: number;
  /** Interval in days (negative values are seconds). */
  interval: number;
  factor: number;
  reps: number;
  lapses: number;
  due: number;
};

export type AnkiCanAddResult = {
  canAdd: boolean;
  error?: string;
};

export type AnkiCardTemplate = {
  Name?: string;
  Front: string;
  Back: string;
};

/** Maps an action to its `[params, result]` pair. */
export type AnkiActionMap = {
  version: [never, number];
  requestPermission: [
    never,
    {
      permission: "granted" | "denied";
      requireApikey?: boolean;
      version?: number;
    },
  ];
  deckNames: [never, string[]];
  createDeck: [{ deck: string }, number];
  modelNames: [never, string[]];
  modelFieldNames: [{ modelName: string }, string[]];
  /**
   * Appends a field to an existing note type. This is a schema change: Anki
   * marks the collection as needing a full upload on the next AnkiWeb sync, so
   * it only ever runs from an explicit action, never on the mining path.
   */
  modelFieldAdd: [
    { modelName: string; fieldName: string; index?: number },
    null,
  ];
  createModel: [
    {
      modelName: string;
      inOrderFields: string[];
      css?: string;
      isCloze?: boolean;
      cardTemplates: AnkiCardTemplate[];
    },
    unknown,
  ];
  modelTemplates: [{ modelName: string }, Record<string, unknown>];
  updateModelTemplates: [
    {
      model: {
        name: string;
        templates: Record<string, { Front: string; Back: string }>;
      };
    },
    null,
  ];
  addNote: [{ note: AnkiNote }, number];
  addNotes: [{ notes: AnkiNote[] }, (number | null)[]];
  canAddNotesWithErrorDetail: [{ notes: AnkiNote[] }, AnkiCanAddResult[]];
  updateNoteFields: [
    {
      note: {
        id: number;
        fields: Record<string, string>;
        /** Media may be attached to an existing note, not only a new one. */
        audio?: AnkiMediaAsset[];
        picture?: AnkiMediaAsset[];
      };
    },
    null,
  ];
  /** `tags` is one space-separated string, which is what the addon expects. */
  addTags: [{ notes: number[]; tags: string }, null];
  findNotes: [{ query: string }, number[]];
  notesInfo: [{ notes: number[] }, AnkiNoteInfo[]];
  findCards: [{ query: string }, number[]];
  cardsInfo: [{ cards: number[] }, AnkiCardInfo[]];
  storeMediaFile: [
    {
      filename: string;
      data?: string;
      path?: string;
      url?: string;
      deleteExisting?: boolean;
    },
    string,
  ];
  guiBrowse: [{ query: string }, number[]];
  sync: [never, null];
};

export type AnkiAction = keyof AnkiActionMap;

export type AnkiParams<A extends AnkiAction> = AnkiActionMap[A][0];
export type AnkiResult<A extends AnkiAction> = AnkiActionMap[A][1];

export type AnkiEnvelope<A extends AnkiAction> = {
  action: A;
  version: AnkiConnectVersion;
  params?: AnkiParams<A>;
  key?: string;
};

export type AnkiResponse<T> = {
  result: T | null;
  error: string | null;
};

/**
 * Failure classes. Each one maps to a different piece of advice in the UI,
 * because "Anki is closed" and "AnkiConnect refused our Origin" look identical
 * to the user otherwise.
 */
export type AnkiFailureKind =
  | "unreachable"
  | "forbidden"
  | "auth"
  | "protocol"
  | "timeout"
  | "anki"
  | "unknown";

/**
 * Discriminated by a string rather than a boolean on purpose: the project
 * compiles with `strict: false`, and without `strictNullChecks` TypeScript
 * fails to narrow a union keyed on a `true`/`false` literal.
 */
export type AnkiProbeResult =
  | { status: "ok"; version: number; decks: string[]; models: string[] }
  | { status: "error"; kind: AnkiFailureKind; message: string };
