import debug from "../../utils/debug";
import type { LinguaMediaBlob } from "../types";
import { blobToLinguaMedia, buildMediaFilename } from "./mediaBlob";

/**
 * Grabs the current video frame for the card's picture field.
 *
 * Two failure modes are expected rather than exceptional, and both end up as a
 * card without a picture instead of a failed capture:
 *  - DRM playback (Widevine) renders in a protected path, so the canvas either
 *    stays black or `drawImage` throws;
 *  - a cross-origin video without CORS headers taints the canvas, and the throw
 *    only happens later, at `toBlob`.
 */

export type CaptureFrameOptions = {
  videoId: string;
  startMs: number;
  /** Longest edge of the stored image; 640 keeps cards light but legible. */
  maxWidth?: number;
  quality?: number;
};

const FRAME_MIME = "image/jpeg";

export async function captureFrame(
  video: HTMLVideoElement,
  options: CaptureFrameOptions,
): Promise<LinguaMediaBlob | null> {
  const { videoWidth, videoHeight } = video;
  if (!videoWidth || !videoHeight) {
    debug.warn("[lingua] frame capture skipped: no video dimensions");
    return null;
  }

  const maxWidth = options.maxWidth ?? 640;
  const scale = Math.min(1, maxWidth / videoWidth);
  const width = Math.max(1, Math.round(videoWidth * scale));
  const height = Math.max(1, Math.round(videoHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return null;

  try {
    context.drawImage(video, 0, 0, width, height);
  } catch (error) {
    debug.warn("[lingua] frame capture failed (protected content?)", error);
    return null;
  }

  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob(resolve, FRAME_MIME, options.quality ?? 0.82);
    } catch (error) {
      // Tainted canvas: the security error surfaces here, not at drawImage.
      debug.warn("[lingua] frame encode failed (tainted canvas)", error);
      resolve(null);
    }
  });

  if (!blob?.size) return null;

  return blobToLinguaMedia(
    blob,
    buildMediaFilename(options.videoId, options.startMs, "jpg"),
  );
}
