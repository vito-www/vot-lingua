import type { RecordingDraft } from "../capture/drafts";
import type { LinguaSource } from "../types";

/**
 * A shareable link is not a navigation URL: never forward page parameters,
 * credentials, fragments, captions, playlist IDs or session data.
 */
export function youtubeVideoId(href: string): string | null {
  if (!URL.canParse(href)) return null;
  const url = new URL(href);
  if (!/^https?:$/u.test(url.protocol) || url.username || url.password || url.port)
    return null;
  let id: string | null | undefined;
  if (url.hostname === "youtu.be") {
    id = /^\/([\w-]{11})\/?$/u.exec(url.pathname)?.[1];
  } else if (/^(?:(?:www|m|music)\.)?youtube\.com$/u.test(url.hostname)) {
    if (url.pathname === "/watch" && url.searchParams.getAll("v").length === 1)
      id = url.searchParams.get("v");
    else
      id = /^\/(?:shorts|embed|live)\/([\w-]{11})\/?$/u.exec(url.pathname)?.[1];
  } else if (/^(?:www\.)?youtube-nocookie\.com$/u.test(url.hostname)) {
    id = /^\/embed\/([\w-]{11})\/?$/u.exec(url.pathname)?.[1];
  }
  return id && /^[\w-]{11}$/u.test(id) ? id : null;
}

export function youtubePhraseLink(
  href: string,
  trackVideoId: string | null,
  startMs: number,
): string | null {
  const id = youtubeVideoId(href);
  if (!id || id !== trackVideoId || !Number.isFinite(startMs) || startMs < 0)
    return null;
  return "https://www.youtube.com/watch?v=" + id + "&t=" + Math.floor(startMs / 1000) + "s";
}

export function sourceJumpKey(href: string): string {
  const url = new URL(href);
  if (/(^|\.)youtube\.com$/.test(url.hostname) || url.hostname === "youtu.be") {
    url.searchParams.delete("t");
    url.searchParams.delete("start");
    url.searchParams.delete("time_continue");
  }
  if (/^#t=\d+(?:[hms.]|\d)*$/.test(url.hash)) url.hash = "";
  return `lingua-source-jump-v1:${url.href}`;
}
export function sourcePlaybackUrl(source: Pick<LinguaSource, "url" | "startMs">): string {
  const url = new URL(source.url);
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new Error("Недопустимый адрес исходного видео");
  const seconds = Math.floor(Math.max(0, source.startMs) / 1000);
  const embed = url.pathname.match(/^\/embed\/([\w-]+)\/?$/u);
  if (embed && /(^|\.)(youtube\.com|youtube-nocookie\.com)$/u.test(url.hostname)) {
    return `https://www.youtube.com/watch?v=${embed[1]}&t=${seconds}s`;
  }
  if (/(^|\.)youtube\.com$/.test(url.hostname) || url.hostname === "youtu.be")
    url.searchParams.set("t", `${seconds}s`);
  else if (/(^|\.)vimeo\.com$/.test(url.hostname)) url.hash = `t=${seconds}s`;
  return url.href;
}

export function sourceForDraft(draft: RecordingDraft): LinguaSource {
  const source = { ...draft.capture.source };
  if (
    draft.capture.audio &&
    draft.durationMs > 0 &&
    [draft.trimStartMs, draft.trimEndMs].every(Number.isFinite)
  ) {
    const scale = (source.endMs - source.startMs) / draft.durationMs;
    return {
      ...source,
      startMs: source.startMs + draft.trimStartMs * scale,
      endMs: source.startMs + draft.trimEndMs * scale,
    };
  }
  return source;
}
