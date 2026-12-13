import {
  defaultTranslationService,
  foswlyTranslateUrl,
} from "../../config/config";
import { DictionaryService } from "../../lingua/ai/dictionary";
import { AnkiConnectClient } from "../../lingua/anki/client";
import { buildLinguaNote, ensureLinguaModel } from "../../lingua/anki/noteModel";
import { LINGUA_DEFAULTS } from "../../lingua/settings";
import type { LinguaCapture } from "../../lingua/types";
import { ext, storageGet } from "../shared/webext";

/**
 * "Save what I selected" for ordinary pages.
 *
 * VOT's content scripts only run on video hosts, so on an article there is
 * nothing to hang a selection listener on. Rather than injecting the whole
 * bundle everywhere — which would mean the all-sites permission warning and a
 * 900 KB script on every page — the helper is injected into the current tab
 * only when the toolbar button is clicked. `activeTab` already grants exactly
 * that, and only for the tab the user clicked on.
 */

const MESSAGE_TYPE = "vot_lingua_selection";

type SelectionRequest =
  | { type: typeof MESSAGE_TYPE; action: "translate"; text: string }
  | {
      type: typeof MESSAGE_TYPE;
      action: "lookup" | "explain";
      text: string;
      sentence: string;
      /** Page language from `<html lang>`, empty when the page omits it. */
      lang: string;
    }
  | {
      type: typeof MESSAGE_TYPE;
      action: "add";
      text: string;
      sentence: string;
      wordStart?: number;
      translation: string;
      title: string;
      url: string;
      /** Page language from `<html lang>`, empty when the page omits it. */
      lang: string;
    };

function isSelectionRequest(value: unknown): value is SelectionRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { type?: unknown }).type === MESSAGE_TYPE
  );
}

async function readLinguaSettings() {
  const stored = await storageGet<Record<string, unknown>>({
    linguaAnkiEnabled: LINGUA_DEFAULTS.linguaAnkiEnabled,
    linguaAnkiUrl: LINGUA_DEFAULTS.linguaAnkiUrl,
    linguaAnkiApiKey: LINGUA_DEFAULTS.linguaAnkiApiKey,
    linguaAnkiDeck: LINGUA_DEFAULTS.linguaAnkiDeck,
    linguaAnkiMergeContexts: LINGUA_DEFAULTS.linguaAnkiMergeContexts,
    responseLanguage: "ru",
    linguaNativeLanguage: LINGUA_DEFAULTS.linguaNativeLanguage,
    translationService: defaultTranslationService,
    linguaAiEnabled: LINGUA_DEFAULTS.linguaAiEnabled,
    linguaAiBaseUrl: LINGUA_DEFAULTS.linguaAiBaseUrl,
    linguaAiApiKey: LINGUA_DEFAULTS.linguaAiApiKey,
    linguaAiModel: LINGUA_DEFAULTS.linguaAiModel,
  });

  const native =
    String(stored.linguaNativeLanguage || "").trim() ||
    String(stored.responseLanguage || "ru");

  return {
    ankiEnabled: Boolean(stored.linguaAnkiEnabled),
    ankiUrl: String(stored.linguaAnkiUrl || LINGUA_DEFAULTS.linguaAnkiUrl),
    ankiApiKey: String(stored.linguaAnkiApiKey || ""),
    deckName: String(stored.linguaAnkiDeck || LINGUA_DEFAULTS.linguaAnkiDeck),
    native,
    service: String(stored.translationService || defaultTranslationService),
    aiEnabled: Boolean(stored.linguaAiEnabled),
    aiBaseUrl: String(
      stored.linguaAiBaseUrl || LINGUA_DEFAULTS.linguaAiBaseUrl,
    ),
    aiApiKey: String(stored.linguaAiApiKey || ""),
    aiModel: String(stored.linguaAiModel || ""),
  };
}

/**
 * Translates without going through `core/translateApis`.
 *
 * That module reads its settings via `votStorage`, which is built on the GM
 * polyfills — and those live only in the page world. In a service worker there
 * is no GM bridge and no `localStorage`, so the call throws before it ever
 * reaches the network. Here the endpoint is hit directly with plain fetch and
 * the service is read straight from extension storage.
 */
/**
 * Translations already fetched, so re-selecting the same word costs nothing.
 *
 * The backend rate-limits, and selecting text is a twitchy gesture: the same
 * word gets picked repeatedly while adjusting the selection by a character.
 * Without this, ordinary use walks straight into HTTP 429.
 */
const translationCache = new Map<string, string>();
const TRANSLATION_CACHE_LIMIT = 500;

async function handleTranslate(text: string): Promise<string> {
  const { native, service } = await readLinguaSettings();

  const cacheKey = JSON.stringify([service, native, text]);
  const cached = translationCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const response = await fetch(`${foswlyTranslateUrl}/translate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: [text], lang: native, service }),
    signal: AbortSignal.timeout(8000),
  });

  if (response.status === 429) {
    throw new Error("слишком часто, подождите несколько секунд");
  }

  if (!response.ok) {
    throw new Error(`Translate API: HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    translations?: unknown;
    error?: string;
  };

  if (data.error) {
    throw new Error(data.error);
  }

  const first = Array.isArray(data.translations) ? data.translations[0] : "";
  const translation = typeof first === "string" ? first : "";

  if (translation) {
    if (translationCache.size >= TRANSLATION_CACHE_LIMIT) {
      const oldest = translationCache.keys().next().value;
      if (oldest !== undefined) translationCache.delete(oldest);
    }
    translationCache.set(cacheKey, translation);
  }

  return translation;
}

/**
 * Builds the dictionary service for background use.
 *
 * `fetchImpl: fetch` is the whole point: local servers send no CORS headers, so
 * the page has to tunnel through the GM bridge — but here we already hold the
 * host permission and there is no bridge to tunnel through.
 */
async function buildDictionary() {
  const settings = await readLinguaSettings();
  if (!settings.aiEnabled) return null;

  return {
    service: new DictionaryService({
      baseUrl: settings.aiBaseUrl,
      apiKey: settings.aiApiKey,
      model: settings.aiModel,
      fetchImpl: fetch,
    }),
    native: settings.native,
  };
}

async function handleLookup(
  request: Extract<SelectionRequest, { action: "lookup" | "explain" }>,
) {
  const built = await buildDictionary();
  if (!built) {
    return { ok: false, error: "Локальная модель выключена в настройках" };
  }

  const payload = {
    word: request.text,
    sentence: request.sentence || request.text,
    // Taken from the page itself. Left empty the prompt said "write synonyms
    // in ." and the model fell back to the learner's language, which is the
    // one language they are useless in.
    sourceLang: request.lang,
    targetLang: built.native,
  };

  if (request.action === "explain") {
    return { ok: true, explanation: await built.service.explain(payload) };
  }

  return { ok: true, entry: await built.service.lookup(payload) };
}

async function handleAdd(request: Extract<SelectionRequest, { action: "add" }>) {
  const settings = await readLinguaSettings();
  if (!settings.ankiEnabled) {
    return { ok: false, error: "Синхронизация с Anki выключена в настройках" };
  }

  // Plain fetch here: the service worker holds the host permission for
  // 127.0.0.1 and has no GM bridge to route through.
  const client = new AnkiConnectClient({
    url: settings.ankiUrl,
    apiKey: settings.ankiApiKey,
    fetchImpl: fetch,
  });

  await ensureLinguaModel(client);
  await client.ensureDeck(settings.deckName);

  const selected = request.text.trim();
  const sentence = request.sentence.trim() || selected;
  const offset = request.wordStart;
  const wordStart =
    typeof offset === "number" &&
    Number.isInteger(offset) &&
    offset >= 0 &&
    sentence.startsWith(selected, offset)
      ? offset
      : sentence.indexOf(selected);

  const capture: LinguaCapture = {
    kind: selected.includes(" ") ? "sentence" : "word",
    word: selected,
    wordKey: selected.toLocaleLowerCase(),
    wordTranslation: request.translation,
    sentence,
    sentenceTranslation: "",
    wordStart,
    wordEnd: wordStart >= 0 ? wordStart + selected.length : -1,
    contexts: [],
    source: {
      title: request.title,
      url: request.url,
      host: (() => {
        try {
          return new URL(request.url).hostname;
        } catch {
          return "";
        }
      })(),
      videoId: "",
      startMs: 0,
      endMs: 0,
      // Primary subtag only: a page saying "en-US" must tag and match the rule
      // table exactly like a video whose language VOT reports as "en".
      language: String(request.lang || "")
        .toLowerCase()
        .split(/[-_]/u)[0],
    },
    createdAt: Date.now(),
  };

  const note = buildLinguaNote(capture, {
    deckName: settings.deckName,
    extraTags: ["vot::web"],
  });

  const [check] = await client.canAdd([note]);
  if (check && !check.canAdd) {
    return { ok: false, error: "Уже есть в колоде" };
  }

  await client.invoke("addNote", { note });
  return { ok: true };
}

export function registerLinguaSelection(): void {
  ext?.action?.onClicked?.addListener?.((tab: { id?: number }) => {
    if (typeof tab.id !== "number") return;

    void ext.scripting?.executeScript?.({
      target: { tabId: tab.id },
      func: selectionHelper,
    });
  });

  ext?.runtime?.onMessage?.addListener?.(
    (
      message: unknown,
      _sender: unknown,
      sendResponse: ((value: unknown) => void) | undefined,
    ) => {
      if (!isSelectionRequest(message)) return;

      void (async () => {
        try {
          // A switch rather than a chain of `if`s: one member carries a union
          // discriminant ("lookup" | "explain"), and excluding both with `||`
          // leaves it in the type instead of narrowing it away.
          switch (message.action) {
            case "translate":
              sendResponse?.({
                ok: true,
                translation: await handleTranslate(message.text),
              });
              return;

            case "lookup":
            case "explain":
              sendResponse?.(await handleLookup(message));
              return;

            case "add":
              sendResponse?.(await handleAdd(message));
              return;
            default:
              sendResponse?.({ ok: false, error: "Неизвестное действие" });
          }
        } catch (error) {
          sendResponse?.({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      })();

      return true;
    },
  );
}

/**
 * Injected into the page. Serialized with `Function.prototype.toString`, so it
 * must not reference anything outside itself — no imports, no constants, no
 * closure variables. Everything it needs is inlined here on purpose.
 */
function selectionHelper(): void {
  const FLAG = "__votLinguaSelection";
  const scope = window as unknown as Record<string, unknown>;

  if (scope[FLAG]) {
    (scope[FLAG] as { destroy: () => void }).destroy();
    return;
  }

  const host = document.createElement("div");
  host.style.cssText = "position:absolute;z-index:2147483647;top:0;left:0;";
  const shadow = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    [hidden] { display: none !important; }
    .panel {
      position: absolute;
      min-width: 240px;
      max-width: 340px;
      padding: 12px 14px;
      border-radius: 14px;
      background: rgba(31,32,36,.97);
      border: 1px solid rgba(255,255,255,.1);
      box-shadow: 0 12px 30px rgba(0,0,0,.35);
      color: rgba(255,255,255,.92);
      font: 13px/1.45 -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    .term { font-size: 15px; font-weight: 600; margin-bottom: 4px; overflow-wrap: anywhere; }
    .tr { color: rgba(255,255,255,.72); margin-bottom: 10px; overflow-wrap: anywhere; }
    .row { display: flex; gap: 6px; }
    button {
      flex: 1; padding: 6px 10px; border-radius: 8px; cursor: pointer;
      border: 1px solid rgba(255,255,255,.16);
      background: transparent; color: inherit; font: inherit;
    }
    button:hover { background: rgba(255,255,255,.09); }
    .hint { margin-top: 8px; font-size: 11px; color: rgba(255,255,255,.45); }
    .toggle {
      display: flex; align-items: center; gap: 6px;
      margin-top: 10px; padding: 4px 0;
      font-size: 12px; color: rgba(255,255,255,.55);
      cursor: pointer; user-select: none;
    }
    .toggle:hover { color: rgba(255,255,255,.8); }
    .chev { transition: transform .15s; display: inline-block; }
    .chev.open { transform: rotate(180deg); }
    .ctxs { display: flex; flex-direction: column; gap: 6px; max-height: 180px; overflow-y: auto; }
    .ctx {
      padding: 5px 7px; border-radius: 8px; cursor: pointer;
      font-size: 12px; line-height: 1.4; color: rgba(255,255,255,.8);
      overflow-wrap: anywhere;
    }
    .ctx:hover { background: rgba(255,255,255,.08); }
    .ctx b { color: #8bb4f5; font-weight: 600; }
    .meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
    .pos { font-size: 12px; font-style: italic; color: rgba(255,255,255,.55); }
    .reg {
      padding: 1px 6px; border-radius: 999px; font-size: 11px;
      background: rgba(255,255,255,.1); color: rgba(255,255,255,.72);
    }
    .def { font-size: 13px; line-height: 1.45; margin-bottom: 6px; }
    .note { font-size: 12px; line-height: 1.4; color: rgba(255,255,255,.55); margin-bottom: 8px; }
    .syns { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; }
    .chip {
      padding: 2px 8px; border-radius: 999px; font-size: 12px;
      background: rgba(255,255,255,.08); color: rgba(255,255,255,.8);
    }
    .expl {
      margin-top: 10px; padding: 8px 10px; border-radius: 10px;
      background: rgba(255,255,255,.06); font-size: 12px; line-height: 1.55;
      white-space: pre-wrap; overflow-wrap: anywhere;
      max-height: 220px; overflow-y: auto;
    }
  `;
  shadow.append(style);

  const panel = document.createElement("div");
  panel.className = "panel";
  panel.hidden = true;
  shadow.append(panel);
  document.body.append(host);

  /**
   * Surface both a disconnected message channel and a synchronously invalidated
   * extension context. The background clients own the request timeouts: a local
   * UI deadline could report failure while Anki is still saving the note.
   */
  const send = (payload: Record<string, unknown>): Promise<any> =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { type: "vot_lingua_selection", ...payload },
          (response: unknown) => {
            const failure = chrome.runtime.lastError;
            resolve(
              response ?? {
                ok: false,
                error: failure?.message ?? "пустой ответ",
              },
            );
          },
        );
      } catch (error) {
        resolve({
          ok: false,
          error:
            "связь с расширением потеряна — перезагрузите страницу " +
            `(${error instanceof Error ? error.message : String(error)})`,
        });
      }
    });

  /** Widens a selection to the sentence around it, for card context. */
  const sentenceAround = (range: Range, selected: string) => {
    const node = range.startContainer;
    const block = (node instanceof Element ? node : node.parentElement)
      ?.closest("p,li,td,blockquote,h1,h2,h3,div");
    const fallback = { sentence: selected, wordStart: 0 };
    if (!block?.contains(range.endContainer)) return fallback;

    const prefix = range.cloneRange();
    prefix.selectNodeContents(block);
    prefix.setEnd(range.startContainer, range.startOffset);
    const raw = range.toString();
    const index = prefix.toString().length + raw.length - raw.trimStart().length;
    const text = block.textContent ?? "";
    if (!text.startsWith(selected, index)) return fallback;

    const before = text.slice(0, index);
    const start = Math.max(
      0,
      ...[".", "!", "?", "\n"].map((mark) => before.lastIndexOf(mark) + 1),
    );
    const endCandidates = [".", "!", "?", "\n"]
      .map((mark) => text.indexOf(mark, index + selected.length))
      .filter((position) => position >= 0);
    let end = index + selected.length;
    if (!/[.!?]$/u.test(selected)) {
      end = endCandidates.length ? Math.min(...endCandidates) + 1 : text.length;
    }
    return {
      sentence: text.slice(start, end).trim(),
      wordStart: text.slice(start, index).trimStart().length,
    };
  };

  /**
   * Other places the word appears on this page.
   *
   * On a video the contexts come from the subtitle track; here the article
   * itself is the track. Block elements are scanned rather than raw text nodes
   * so a sentence split across inline markup still reads as one sentence.
   *
   * At most one hit per block: the same word three times in one paragraph is
   * still one situation, and variety is the whole point of the list.
   */
  const findContexts = (
    word: string,
    exclude: string,
  ): { text: string; start: number; end: number; el: Element }[] => {
    const found: { text: string; start: number; end: number; el: Element }[] = [];
    const needle = word.toLowerCase();
    const blocks = document.querySelectorAll(
      "p,li,td,blockquote,h1,h2,h3,dd,figcaption",
    );

    for (const block of blocks) {
      if (found.length >= 6) break;
      if (host.contains(block)) continue;

      const text = (block.textContent || "").replace(/\s+/gu, " ").trim();
      if (!text || text.length > 2000) continue;

      const at = text.toLowerCase().indexOf(needle);
      if (at < 0) continue;

      const stops = [".", "!", "?", "…", ";"];
      const from = Math.max(
        0,
        ...stops.map((mark) => text.lastIndexOf(mark, at) + 1),
      );
      const ends = stops
        .map((mark) => text.indexOf(mark, at + needle.length))
        .filter((position) => position >= 0);
      const to = ends.length ? Math.min(...ends) + 1 : text.length;

      const snippet = text.slice(from, to).trim();
      if (!snippet || snippet === exclude) continue;
      if (found.some((entry) => entry.text === snippet)) continue;

      const localAt = snippet.toLowerCase().indexOf(needle);
      found.push({
        text: snippet,
        start: localAt,
        end: localAt + needle.length,
        el: block,
      });
    }

    return found;
  };

  let pendingSelection: ReturnType<typeof setTimeout> | undefined;
  const hide = () => {
    clearTimeout(pendingSelection);
    panel.hidden = true;
  };

  const show = async (range: Range, current: string) => {
    const rect = range.getBoundingClientRect();
    const { sentence, wordStart } = sentenceAround(range, current);
    let translation = "";
    panel.hidden = false;
    panel.innerHTML = "";
    host.style.transform = `translate(${rect.left + window.scrollX}px, ${
      rect.bottom + window.scrollY + 8
    }px)`;

    const term = document.createElement("div");
    term.className = "term";
    term.textContent = current;

    const tr = document.createElement("div");
    tr.className = "tr";
    tr.textContent = "Перевожу…";

    const toggle = document.createElement("div");
    toggle.className = "toggle";
    const chev = document.createElement("span");
    chev.className = "chev";
    chev.textContent = "▾";
    const toggleLabel = document.createElement("span");
    toggleLabel.textContent = "Контексты на странице";
    toggle.append(chev, toggleLabel);

    const contexts = document.createElement("div");
    contexts.className = "ctxs";
    contexts.hidden = true;

    // Computed on first expand, not on every selection: scanning the page is
    // wasted work for the majority of lookups that never open this.
    let filled = false;
    toggle.addEventListener("click", () => {
      // `hidden` is typed `boolean | "until-found"` in current DOM lib, so it
      // has to be narrowed before it can drive a boolean toggle.
      const opening = Boolean(contexts.hidden);
      contexts.hidden = !opening;
      chev.classList.toggle("open", opening);
      if (!opening || filled) return;
      filled = true;

      const found = findContexts(current, sentence);
      if (!found.length) {
        const empty = document.createElement("div");
        empty.className = "hint";
        empty.textContent = "Больше нигде на этой странице не встречается.";
        contexts.append(empty);
        return;
      }

      toggleLabel.textContent = `Контексты на странице (${found.length})`;

      for (const entry of found) {
        const item = document.createElement("div");
        item.className = "ctx";
        item.append(
          document.createTextNode(entry.text.slice(0, entry.start)),
        );
        const hit = document.createElement("b");
        hit.textContent = entry.text.slice(entry.start, entry.end);
        item.append(hit, document.createTextNode(entry.text.slice(entry.end)));

        item.addEventListener("click", () => {
          entry.el.scrollIntoView({ behavior: "smooth", block: "center" });
        });

        contexts.append(item);
      }
    });

    // Analysis block, filled in after the instant translation is already up.
    const card = document.createElement("div");
    card.hidden = true;

    const explanation = document.createElement("div");
    explanation.className = "expl";
    explanation.hidden = true;

    const row = document.createElement("div");
    row.className = "row";
    const explainButton = document.createElement("button");
    explainButton.textContent = "Объяснить";
    const addButton = document.createElement("button");
    addButton.textContent = "В Anki";
    addButton.disabled = true;
    row.append(explainButton, addButton);

    explainButton.addEventListener("click", async () => {
      explainButton.disabled = true;
      explainButton.textContent = "…";
      explanation.hidden = false;
      explanation.textContent = "Разбираю…";

      const result = await send({
        action: "explain",
        text: current,
        sentence,
        lang: document.documentElement.lang || "",
      });

      explanation.textContent =
        result?.explanation || `Не вышло: ${result?.error ?? "пусто"}`;
      explainButton.disabled = false;
      explainButton.textContent = "Объяснить";
    });

    panel.append(term, tr, card, toggle, contexts, explanation, row);

    addButton.addEventListener("click", async () => {
      addButton.disabled = true;
      addButton.textContent = "…";
      const result = await send({
        action: "add",
        text: current,
        sentence,
        wordStart,
        translation,
        title: document.title,
        url: location.href,
        lang: document.documentElement.lang || "",
      });
      addButton.textContent = result?.ok ? "Добавлено" : result?.error || "Ошибка";
      addButton.disabled = Boolean(result?.ok);
    });

    const response = await send({ action: "translate", text: current });
    if (!term.isConnected || panel.hidden) return;
    translation = response?.translation ?? "";
    addButton.disabled = false;
    // Surface the real reason: a generic "no translation" is indistinguishable
    // from silence and tells neither the user nor us anything.
    tr.textContent =
      translation || (response?.error ? `Ошибка: ${response.error}` : "Пусто");

    // Layered exactly like the video tooltip: the translation is up already,
    // and the model's analysis fills in behind it without holding it back.
    const analysis = await send({
      action: "lookup",
      text: current,
      sentence,
      lang: document.documentElement.lang || "",
    });
    const entry = analysis?.entry;
    if (!entry) return;

    card.hidden = false;

    if (entry.pos || (entry.register && entry.register !== "neutral")) {
      const meta = document.createElement("div");
      meta.className = "meta";
      if (entry.pos) {
        const pos = document.createElement("span");
        pos.className = "pos";
        pos.textContent = entry.pos;
        meta.append(pos);
      }
      if (entry.register && entry.register !== "neutral") {
        const reg = document.createElement("span");
        reg.className = "reg";
        reg.textContent = entry.register;
        meta.append(reg);
      }
      card.append(meta);
    }

    if (entry.definition) {
      const def = document.createElement("div");
      def.className = "def";
      def.textContent = entry.definition;
      card.append(def);
    }

    if (entry.senseNote) {
      const note = document.createElement("div");
      note.className = "note";
      note.textContent = entry.senseNote;
      card.append(note);
    }

    if (Array.isArray(entry.synonyms) && entry.synonyms.length) {
      const syns = document.createElement("div");
      syns.className = "syns";
      for (const synonym of entry.synonyms) {
        const chip = document.createElement("span");
        chip.className = "chip";
        chip.textContent = synonym;
        syns.append(chip);
      }
      card.append(syns);
    }
  };

  const onMouseUp = (event: MouseEvent) => {
    // Clicks inside our own panel must not be treated as a new selection:
    // clicking it collapses the page selection, and this handler would then
    // hide the panel before its own buttons ever received their click.
    // The shadow root is closed, so anything inside it retargets to the host.
    const target = event.target as Node | null;
    if (target === host || (target && host.contains(target))) return;

    // Deferred: the selection is not final while the mouse button is released.
    clearTimeout(pendingSelection);
    pendingSelection = setTimeout(() => {
      const selection = window.getSelection();
      const text = selection?.toString().trim() ?? "";

      if (!selection?.rangeCount || !text || text.length > 200) {
        hide();
        return;
      }

      void show(selection.getRangeAt(0), text);
    }, 10);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") hide();
  };

  document.addEventListener("mouseup", onMouseUp, true);
  document.addEventListener("keydown", onKeyDown, true);

  scope[FLAG] = {
    destroy() {
      clearTimeout(pendingSelection);
      document.removeEventListener("mouseup", onMouseUp, true);
      document.removeEventListener("keydown", onKeyDown, true);
      host.remove();
      delete scope[FLAG];
    },
  };
}
