import { translate } from "../../core/translateApis";

/**
 * Translating one line, with the failures visible.
 *
 * The shared `translate` helper is built for the subtitle track, where showing
 * the original when the service is down is the right call: the viewer keeps
 * reading. On a card it is the opposite — an English sentence sitting in the
 * "translation" field looks like a successful capture and is discovered months
 * later, in the middle of a review, with no way to tell what happened.
 *
 * So every way the call can quietly not translate is turned back into a stated
 * reason: the API wrapper swallows its errors and hands back the input text, an
 * empty answer is possible, and both arrive looking exactly like success.
 */

/**
 * Discriminated by a string, not a boolean: the project compiles with
 * `strict: false`, and without `strictNullChecks` TypeScript will not narrow a
 * union keyed on `true`/`false` — the same reason `AnkiProbeResult` is shaped
 * this way.
 */
export type LineTranslation =
  | { status: "ok"; text: string }
  | { status: "failed"; reason: string };

function collapse(value: string): string {
  return value.replaceAll(/\s+/gu, " ").trim();
}

/** The API returns either a string or a one-element array, depending on path. */
function firstString(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return "";
}

export async function translateLine(
  text: string,
  fromLang: string,
  toLang: string,
  retry = false,
): Promise<LineTranslation> {
  const source = collapse(text);
  if (!source) {
    return { status: "failed", reason: "в реплике нет текста" };
  }

  let raw: unknown;
  try {
    // A GET may have cached an unchanged fallback. Explicit retry must make a
    // fresh request, so use the existing one-element POST batch transport.
    raw = await translate(retry ? [source] : source, fromLang, toLang);
    if (retry && Array.isArray(raw) && raw.length !== 1)
      return { status: "failed", reason: "неожиданное число строк перевода" };
  } catch (error) {
    return {
      status: "failed",
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  const translated = collapse(firstString(raw));

  if (!translated) {
    return {
      status: "failed",
      reason: "сервис перевода вернул пустой ответ",
    };
  }

  // The wrapper's failure path returns the input unchanged, so an unchanged
  // answer is the one symptom we get for a whole class of errors. Languages
  // that are the same make it meaningless, and there it is left alone.
  if (fromLang && toLang && fromLang !== toLang && translated === source) {
    return {
      status: "failed",
      reason: "сервис перевода вернул исходный текст",
    };
  }

  return { status: "ok", text: translated };
}
