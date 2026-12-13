import type { StorageData } from "../types/storage";
import { DEFAULT_LOCAL_AI_BASE_URL } from "./ai/types";
import { ANKI_CONNECT_DEFAULT_URL } from "./anki/client";
import { LINGUA_MODEL_NAME } from "./anki/noteModel";

/** Keys owned by the language-learning layer. */
export type LinguaSettings = Pick<
  StorageData,
  | "linguaAnkiEnabled"
  | "linguaAnkiUrl"
  | "linguaAnkiApiKey"
  | "linguaAnkiDeck"
  | "linguaAnkiMergeContexts"
  | "linguaAnkiLadder"
  | "linguaLeechRescue"
  | "linguaAiEnabled"
  | "linguaAiBaseUrl"
  | "linguaAiApiKey"
  | "linguaAiModel"
  | "linguaNativeLanguage"
  | "linguaDualSubtitles"
  | "linguaListenFirst"
  | "linguaAutoPause"
  | "linguaHighlightKnown"
  | "linguaContextLimit"
  | "linguaMineHotkey"
  | "linguaRecordingStartHotkey"
  | "linguaRecordingStopHotkey"
  | "linguaRecordingCancelHotkey"
  | "linguaRecordingFromCueStart"
>;

/**
 * Everything ships off by default.
 *
 * The learning layer talks to servers on the user's own machine and writes into
 * their Anki collection; neither should start happening because they installed
 * a video translation extension. Each feature is switched on deliberately.
 */
export const LINGUA_DEFAULTS: LinguaSettings = {
  linguaAnkiEnabled: false,
  linguaAnkiUrl: ANKI_CONNECT_DEFAULT_URL,
  linguaAnkiApiKey: "",
  linguaAnkiDeck: LINGUA_MODEL_NAME,
  linguaAnkiMergeContexts: true,
  linguaAnkiLadder: false,
  linguaLeechRescue: false,

  linguaAiEnabled: false,
  linguaAiBaseUrl: DEFAULT_LOCAL_AI_BASE_URL,
  linguaAiApiKey: "",
  linguaAiModel: "",

  linguaNativeLanguage: "",
  linguaDualSubtitles: false,
  linguaListenFirst: false,
  linguaAutoPause: false,
  linguaHighlightKnown: false,
  linguaContextLimit: 5,
  // Written as KeyboardEvent.code so the binding survives a layout switch.
  // Harmless as a default: mining only runs when Anki is switched on.
  linguaMineHotkey: "alt+KeyS",
  linguaRecordingStartHotkey: "ctrl+KeyS",
  linguaRecordingStopHotkey: "Space",
  linguaRecordingCancelHotkey: "Escape",
  linguaRecordingFromCueStart: false,
};

/**
 * Language explanations are written in. Falls back to the voice-over target
 * language, which is the learner's own language in almost every setup.
 */
export function resolveNativeLanguage(data: Partial<StorageData>): string {
  const explicit = data.linguaNativeLanguage?.trim();
  if (explicit) return explicit;
  return data.responseLanguage ?? "ru";
}
