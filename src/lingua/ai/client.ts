import debug from "../../utils/debug";
import { GM_fetch } from "../../utils/gm";
import {
  DEFAULT_LOCAL_AI_BASE_URL,
  type LocalAiConfig,
  type LocalAiProbeResult,
} from "./types";

/**
 * Client for any OpenAI-compatible chat endpoint running on the user's machine.
 *
 * Transport note: local servers do not send CORS headers (LM Studio answers an
 * `OPTIONS` preflight with 400 and no `Access-Control-Allow-Origin`), so a
 * direct `fetch` from a video page is blocked by the browser. Every request
 * therefore goes through `GM_fetch` with `forceGmXhr`, which routes it via the
 * extension's service worker where CORS does not apply. Same path AnkiConnect
 * uses, for the same reason.
 *
 * Consequence: responses arrive whole rather than streamed, so callers must
 * keep generations short and show a pending state instead of a token stream.
 */

// OpenAI-compatible servers may expose only an id and object: "model".
// Treat known non-chat metadata as a veto, never as proof that chat works.
type ModelEntry = { id: string; type: string };
const isEmbedding = ({ id, type }: ModelEntry) =>
  /embed/iu.test(id + " " + type);
const isCandidate = (entry: ModelEntry) =>
  !isEmbedding(entry) &&
  !/rerank|whisper|tts|clip|vision-proj|speech-to-text|text-to-speech/iu.test(
    entry.id + " " + entry.type,
  ) &&
  !/^(?:audio|image|transcription|reranker)$/iu.test(entry.type);

function selectChatModel(
  entries: ModelEntry[],
  pinned: string | null,
): LocalAiProbeResult {
  const models = entries.map(({ id }) => id);
  const retry =
    "Загрузите чат-модель в LM Studio или на вашем сервере и повторите проверку.";
  if (!entries.length)
    return {
      status: "error",
      reason: "Сервер отвечает, но список моделей пуст. " + retry,
    };

  if (pinned) {
    const chosen = entries.find(({ id }) => id === pinned);
    if (!chosen)
      return {
        status: "error",
        reason:
          "Указанной модели нет на сервере. Проверьте имя или оставьте поле пустым.",
      };
    if (!isCandidate(chosen))
      return {
        status: "error",
        reason:
          "Указанная модель не подходит для чата. Укажите чат-модель или очистите поле для автоматического выбора.",
      };
    return { status: "ok", models, selected: chosen.id };
  }

  const candidate = entries.find(isCandidate);
  if (!candidate) {
    const reason = entries.every(isEmbedding)
      ? "Сервер отвечает, но в списке только модели эмбеддингов. Они не генерируют ответы."
      : "Сервер отвечает, но в списке нет модели для чата.";
    return {
      status: "error",
      reason: reason + " " + retry + " Поле «Модель» оставьте пустым.",
    };
  }
  return { status: "ok", models, selected: candidate.id };
}

export class LocalAiError extends Error {
  readonly kind: "unreachable" | "no-model" | "load-failed" | "bad-response";

  constructor(kind: LocalAiError["kind"], message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "LocalAiError";
    this.kind = kind;
  }
}

export type ChatOptions = {
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type ChatJsonOptions<T> = ChatOptions & {
  schemaName: string;
  schema: Record<string, unknown>;
  /** Validates and narrows the parsed payload; returns null when unusable. */
  parse: (value: unknown) => T | null;
};

export class LocalAiClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | null;
  private readonly defaultTimeoutMs: number;
  private readonly defaultTemperature: number;

  private readonly pinnedModel: string | null;
  private resolvedModel: string | null = null;
  private readonly fetchImpl: typeof fetch | null;
  /** Remembers that this server rejected `json_schema`, to skip it next time. */
  private schemaModeSupported = true;

  constructor(config: Partial<LocalAiConfig> = {}) {
    this.baseUrl = (config.baseUrl || DEFAULT_LOCAL_AI_BASE_URL).replace(
      /\/+$/u,
      "",
    );
    this.apiKey = config.apiKey?.trim() ? config.apiKey.trim() : null;
    this.defaultTimeoutMs = config.timeoutMs ?? 30_000;
    this.defaultTemperature = config.temperature ?? 0.2;
    this.pinnedModel = config.model?.trim() || null;
    // A configured chat server may not expose /models to regular requests.
    // Keep direct pinned chat working, but always check the inventory in probe.
    if (this.pinnedModel && isCandidate({ id: this.pinnedModel, type: "" }))
      this.resolvedModel = this.pinnedModel;
    // Bound here, not at the call site: native `fetch` throws "Illegal
    // invocation" when it runs with `this` pointing at anything but the global
    // scope, and storing it on an instance is exactly that.
    this.fetchImpl = config.fetchImpl
      ? config.fetchImpl.bind(globalThis)
      : null;
  }

  /**
   * One transport for both worlds: plain `fetch` where host permissions apply,
   * the GM bridge where CORS would otherwise block a localhost request.
   */
  private send(
    path: string,
    init: { method: string; body?: string; signal?: AbortSignal },
    timeoutMs: number,
  ): Promise<Response> {
    const url = `${this.baseUrl}${path}`;
    const common = {
      method: init.method,
      headers: this.headers(),
      ...(init.body === undefined ? {} : { body: init.body }),
    };

    if (this.fetchImpl) {
      return this.fetchImpl(url, {
        ...common,
        signal: init.signal ?? AbortSignal.timeout(timeoutMs),
      });
    }

    return GM_fetch(url, {
      ...common,
      forceGmXhr: true,
      timeout: timeoutMs,
      signal: init.signal,
    });
  }

  get model(): string | null {
    return this.resolvedModel;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  private async inventory(signal?: AbortSignal): Promise<ModelEntry[]> {
    let response: Response;
    try {
      response = await this.send("/models", { method: "GET", signal }, 10_000);
    } catch (error) {
      // Carry the underlying reason: "failed to fetch" and "blocked by the
      // extension's host permissions" look identical once flattened, and the
      // fix for each is completely different.
      const cause = error instanceof Error ? error.message : String(error);
      throw new LocalAiError(
        "unreachable",
        `Нет ответа от ${this.baseUrl} (${cause})`,
        error,
      );
    }

    if (!response.ok) {
      throw new LocalAiError(
        "unreachable",
        `Models list: HTTP ${response.status}`,
      );
    }

    const payload = (await response.json()) as {
      data?: { id?: unknown; type?: unknown; object?: unknown }[];
    };
    if (!Array.isArray(payload?.data))
      throw new LocalAiError(
        "bad-response",
        "Сервер вернул некорректный список моделей.",
      );
    return payload.data.flatMap((entry) => {
      const id = typeof entry?.id === "string" ? entry.id.trim() : "";
      const type = typeof entry?.type === "string" ? entry.type : entry?.object;
      return id
        ? [{ id, type: typeof type === "string" ? type.trim() : "" }]
        : [];
    });
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    return (await this.inventory(signal)).map(({ id }) => id);
  }

  private async choose(signal?: AbortSignal): Promise<LocalAiProbeResult> {
    const entries = await this.inventory(signal);
    signal?.throwIfAborted();
    // A cached auto-selection is not a user pin. Re-check the current
    // inventory, then test exactly the id announced by verifyChat.
    const result = selectChatModel(entries, this.pinnedModel);
    this.resolvedModel = result.status === "ok" ? result.selected : null;
    return result;
  }

  async resolveModel(signal?: AbortSignal): Promise<string> {
    if (this.resolvedModel) return this.resolvedModel;
    const result = await this.choose(signal);
    if (result.status !== "ok")
      throw new LocalAiError("no-model", result.reason);
    return result.selected;
  }

  private async chatRaw(
    options: ChatOptions,
    responseFormat: Record<string, unknown> | undefined,
  ): Promise<string> {
    const model = await this.resolveModel(options.signal);
    options.signal?.throwIfAborted();

    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: "system", content: options.system },
        { role: "user", content: options.user },
      ],
      temperature: options.temperature ?? this.defaultTemperature,
      max_tokens: options.maxTokens ?? 320,
      stream: false,
    };

    if (responseFormat) {
      body.response_format = responseFormat;
    }

    let response: Response;
    try {
      response = await this.send(
        "/chat/completions",
        {
          method: "POST",
          body: JSON.stringify(body),
          signal: options.signal,
        },
        options.timeoutMs ?? this.defaultTimeoutMs,
      );
    } catch (error) {
      throw new LocalAiError("unreachable", "Local AI request failed", error);
    }

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      // A cold LM Studio answers 400 with "Failed to load model" when the
      // weights do not fit in VRAM; that is a setup problem, not a bad request.
      if (/failed to load model/iu.test(text)) {
        throw new LocalAiError(
          "load-failed",
          "The server could not load the model (most often not enough VRAM)",
        );
      }
      throw new LocalAiError(
        "bad-response",
        `Chat completion: HTTP ${response.status}`,
      );
    }

    const payload = (await response.json()) as {
      choices?: { message?: { content?: unknown } }[];
    };

    const content = payload.choices?.[0]?.message?.content;
    return typeof content === "string" ? content : "";
  }

  async chatText(options: ChatOptions): Promise<string> {
    return (await this.chatRaw(options, undefined)).trim();
  }

  /**
   * Asks for structured output, degrading through the three modes servers
   * actually support: strict schema, loose JSON mode, then plain text that we
   * salvage ourselves.
   */
  async chatJson<T>(options: ChatJsonOptions<T>): Promise<T> {
    const attempts: (Record<string, unknown> | undefined)[] = [];

    if (this.schemaModeSupported) {
      attempts.push({
        type: "json_schema",
        json_schema: {
          name: options.schemaName,
          strict: true,
          schema: options.schema,
        },
      });
    }
    attempts.push({ type: "json_object" });
    attempts.push(undefined);

    let lastError: unknown;

    for (const [index, responseFormat] of attempts.entries()) {
      try {
        const raw = await this.chatRaw(options, responseFormat);
        const parsed = options.parse(extractJson(raw));
        if (parsed) return parsed;

        lastError = new LocalAiError(
          "bad-response",
          "Model returned JSON that does not match the expected shape",
        );
      } catch (error) {
        lastError = error;

        // Setup failures will not be fixed by a looser response format.
        if (
          error instanceof LocalAiError &&
          (error.kind === "unreachable" || error.kind === "load-failed")
        ) {
          throw error;
        }

        if (index === 0) {
          debug.log("[lingua] server rejected json_schema, falling back");
          this.schemaModeSupported = false;
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new LocalAiError("bad-response", "Structured output failed");
  }

  /**
   * Forces the server to load the model before the user needs it.
   *
   * LM Studio loads weights lazily on the first request, which takes tens of
   * seconds. Without a warm-up the first clicked word would appear to hang.
   */
  async warmUp(signal?: AbortSignal): Promise<void> {
    await this.chatRaw(
      {
        system: "Reply with the single character: 1",
        user: "1",
        maxTokens: 2,
        temperature: 0,
        signal,
        // Cold start includes reading several GB from disk into VRAM.
        timeoutMs: 180_000,
      },
      undefined,
    );
  }

  /** A model inventory alone is not proof that chat works. No user text is sent. */
  async verifyChat(
    onModel: (id: string) => void,
    signal?: AbortSignal,
  ): Promise<string> {
    const probe = await this.probe(signal);
    signal?.throwIfAborted();
    if (probe.status !== "ok") throw new Error(probe.reason);
    onModel(probe.selected);
    const answer = await this.chatText({
      system: "Reply with the single character: 1",
      user: "1",
      temperature: 0,
      maxTokens: 32,
      timeoutMs: 180_000,
      signal,
    });
    signal?.throwIfAborted();
    if (!answer)
      throw new Error("Модель вернула пустой ответ. Проверьте настройки чата.");
    return probe.selected;
  }

  async probe(signal?: AbortSignal): Promise<LocalAiProbeResult> {
    try {
      return await this.choose(signal);
    } catch (error) {
      return {
        status: "error",
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

/**
 * Pulls a JSON value out of a model response. Even in JSON mode, small models
 * wrap output in code fences or prepend a sentence, and one salvage pass here
 * is far cheaper than a retry.
 */
export function extractJson(raw: string): unknown {
  const text = raw.trim();
  if (!text) return null;

  const candidates = [text];

  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(text);
  if (fenced?.[1]) {
    candidates.unshift(fenced[1].trim());
  }

  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next shape.
    }
  }

  return null;
}
