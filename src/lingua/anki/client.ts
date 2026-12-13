import debug from "../../utils/debug";
import { GM_fetch } from "../../utils/gm";
import type {
  AnkiAction,
  AnkiCanAddResult,
  AnkiEnvelope,
  AnkiFailureKind,
  AnkiNote,
  AnkiParams,
  AnkiProbeResult,
  AnkiResponse,
  AnkiResult,
} from "./types";

export const ANKI_CONNECT_DEFAULT_URL = "http://127.0.0.1:8765";
export const ANKI_CONNECT_MIN_VERSION = 6;

/** Any failure while talking to AnkiConnect, carrying a machine-readable cause. */
export class AnkiConnectError extends Error {
  readonly kind: AnkiFailureKind;
  readonly action: AnkiAction | null;

  constructor(
    kind: AnkiFailureKind,
    message: string,
    options: { action?: AnkiAction | null; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "AnkiConnectError";
    this.kind = kind;
    this.action = options.action ?? null;
  }
}

export type AnkiClientOptions = {
  url?: string;
  /** Addon `apiKey`, when the user enabled one in AnkiConnect's config. */
  apiKey?: string | null;
  timeoutMs?: number;
  /**
   * Transport override. The page context must route through `GM_fetch` to
   * escape CORS, but the service worker has host permissions and no GM bridge,
   * so it passes plain `fetch` instead.
   */
  fetchImpl?: typeof fetch;
};

export class AnkiConnectClient {
  readonly url: string;
  private readonly apiKey: string | null;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch | null;

  constructor(options: AnkiClientOptions = {}) {
    this.url = (options.url ?? ANKI_CONNECT_DEFAULT_URL).replace(/\/+$/u, "");
    this.apiKey = options.apiKey?.trim() ? options.apiKey.trim() : null;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    // Same binding as in the AI client: a native `fetch` stored on an instance
    // and called as a method throws "Illegal invocation".
    this.fetchImpl = options.fetchImpl
      ? options.fetchImpl.bind(globalThis)
      : null;
  }

  async invoke<A extends AnkiAction>(
    action: A,
    ...args: AnkiParams<A> extends never ? [] : [AnkiParams<A>]
  ): Promise<AnkiResult<A>> {
    const envelope: AnkiEnvelope<A> = { action, version: 6 };
    if (args.length) {
      envelope.params = args[0];
    }
    if (this.apiKey) {
      envelope.key = this.apiKey;
    }

    let response: Response;
    try {
      // AnkiConnect ignores Content-Type, and text/plain avoids a preflight.
      const common = {
        method: "POST",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: JSON.stringify(envelope),
        credentials: "omit",
        cache: "no-store",
      } as const;

      response = this.fetchImpl
        ? // Service worker: plain fetch, host permissions, no CORS to escape.
          await this.fetchImpl(this.url, {
            ...common,
            signal: AbortSignal.timeout(this.timeoutMs),
          })
        : // Page context: forced through the GM bridge so the request leaves
          // the service worker, since AnkiConnect rejects a video host's Origin.
          await GM_fetch(this.url, {
            ...common,
            timeout: this.timeoutMs,
            forceGmXhr: true,
          });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const kind: AnkiFailureKind = /timed?\s?out/iu.test(message)
        ? "timeout"
        : "unreachable";
      debug.warn("[lingua] AnkiConnect request failed", { action, message });
      throw new AnkiConnectError(
        kind,
        kind === "timeout"
          ? `Anki did not answer within ${this.timeoutMs}ms (action ${action})`
          : `Could not reach AnkiConnect at ${this.url}`,
        { action, cause: error },
      );
    }

    if (response.status === 403) {
      throw new AnkiConnectError(
        "forbidden",
        "AnkiConnect rejected the request Origin (webCorsOriginList)",
        { action },
      );
    }

    if (!response.ok) {
      throw new AnkiConnectError(
        "protocol",
        `AnkiConnect returned HTTP ${response.status}`,
        { action },
      );
    }

    let payload: AnkiResponse<AnkiResult<A>>;
    try {
      payload = (await response.json()) as AnkiResponse<AnkiResult<A>>;
    } catch (error) {
      throw new AnkiConnectError(
        "protocol",
        "AnkiConnect returned a non-JSON response",
        { action, cause: error },
      );
    }

    // v6 always answers with an object holding exactly `result` and `error`.
    if (typeof payload !== "object" || payload === null || !("error" in payload)) {
      throw new AnkiConnectError(
        "protocol",
        "AnkiConnect response does not match API version 6",
        { action },
      );
    }

    if (payload.error !== null && payload.error !== undefined) {
      const kind: AnkiFailureKind = /api key/iu.test(payload.error)
        ? "auth"
        : "anki";
      throw new AnkiConnectError(kind, payload.error, { action });
    }

    if ((action === "addNote" && (!Number.isSafeInteger(payload.result) || Number(payload.result) <= 0)) ||
        (action === "updateNoteFields" && payload.result !== null)) {
      throw new AnkiConnectError("protocol", "Anki did not confirm the write", { action });
    }
    return payload.result as AnkiResult<A>;
  }

  /** One-shot readiness check whose result is rendered in the settings view. */
  async probe(): Promise<AnkiProbeResult> {
    try {
      const version = await this.invoke("version");
      if (version < ANKI_CONNECT_MIN_VERSION) {
        return {
          status: "error",
          kind: "protocol",
          message: `AnkiConnect API v${ANKI_CONNECT_MIN_VERSION}+ required, found v${version}`,
        };
      }

      const [decks, models] = await Promise.all([
        this.invoke("deckNames"),
        this.invoke("modelNames"),
      ]);
      return { status: "ok", version, decks, models };
    } catch (error) {
      const failure =
        error instanceof AnkiConnectError
          ? error
          : new AnkiConnectError("unknown", String(error), { cause: error });
      return { status: "error", kind: failure.kind, message: failure.message };
    }
  }

  async ensureDeck(deckName: string): Promise<void> {
    const decks = await this.invoke("deckNames");
    if (!decks.includes(deckName)) {
      await this.invoke("createDeck", { deck: deckName });
    }
  }

  /**
   * Pre-flights notes so a duplicate surfaces as a quiet "already have it"
   * badge instead of an exception mid-playback. Older addon builds do not know
   * the detailed action — fall back to an optimistic answer there.
   */
  async canAdd(notes: AnkiNote[]): Promise<AnkiCanAddResult[]> {
    try {
      return await this.invoke("canAddNotesWithErrorDetail", { notes });
    } catch (error) {
      if (error instanceof AnkiConnectError && error.kind === "anki") {
        return notes.map(() => ({ canAdd: true }));
      }
      throw error;
    }
  }
}
