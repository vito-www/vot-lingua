import type { LinguaMediaBlob } from "../types";

/** Strips the `data:<mime>;base64,` prefix AnkiConnect does not want. */
export async function blobToLinguaMedia(
  blob: Blob,
  filename: string,
): Promise<LinguaMediaBlob> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });

  const commaIndex = dataUrl.indexOf(",");
  const data = commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : "";

  return {
    data,
    filename,
    mime: blob.type,
    bytes: blob.size,
  };
}

/**
 * Builds a filename that cannot collide inside `collection.media`, which is a
 * flat namespace shared with every other note the user has ever made.
 */
export function buildMediaFilename(
  videoId: string,
  startMs: number,
  extension: string,
): string {
  const safeId = (videoId || "video").replaceAll(/[^\w-]+/gu, "_").slice(0, 40);
  const stamp = Math.max(0, Math.round(startMs));
  const salt = Math.random().toString(36).slice(2, 7);
  return `vot-lingua_${safeId}_${stamp}_${salt}.${extension}`;
}
