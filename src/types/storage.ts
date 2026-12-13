import type { ResponseLang } from "@vot.js/shared/types/data";
import type { SubtitleFontFamily, SubtitleFormat } from "../types/subtitles";
import type { LanguageSelectKey } from "./components/select";
import type { Position } from "./components/votButton";
import type { DetectService, TranslateService } from "./translateApis";

export type LocaleStorageKey =
  | "localePhrases"
  | "localeLang"
  | "localeHash"
  | "localeVersion"
  | "localeUpdatedAt"
  | "localeLangOverride";

export const subtitleResponseLanguageModes = ["auto", "original"] as const;
export type SubtitleResponseLanguageMode =
  (typeof subtitleResponseLanguageModes)[number];
export type ResponseLanguageSubtitles =
  | SubtitleResponseLanguageMode
  | Exclude<LanguageSelectKey, "auto">;

export type ConvertCategory = "numToBool" | "number" | "array" | "string";
export type ConvertDataItem = [oldName: string, newName?: string];
export type ConvertData = Record<ConvertCategory, ConvertDataItem[]>;

export const storageKeys = [
  "autoTranslate",
  "autoSubtitles",
  "dontTranslateLanguages",
  "enabledDontTranslateLanguages",
  "enabledAutoVolume",
  "enabledSmartDucking",
  "autoVolume",
  "buttonPos",
  "showVideoSlider",
  "syncVolume",
  "downloadWithName",
  "sendNotifyOnComplete",
  "subtitlesMaxLength",
  "subtitlesSmartLayout",
  "highlightWords",
  "subtitlesFontSize",
  "subtitlesFontFamily",
  "subtitlesOpacity",
  "subtitlesDownloadFormat",
  "responseLanguage",
  "responseLanguageSubtitles",
  "defaultVolume",
  "onlyBypassMediaCSP",
  "newAudioPlayer",
  "showPiPButton",
  "translateAPIErrors",
  "translationService",
  "detectService",
  "translationHotkey",
  "subtitlesHotkey",
  "m3u8ProxyHost",
  "proxyWorkerHost",
  "translateProxyEnabled",
  "translateProxyEnabledDefault",
  "audioBooster",
  "useLivelyVoice",
  "autoHideButtonDelay",
  "useAudioDownload",
  "compatVersion",
  "localePhrases",
  "localeLang",
  "localeHash",
  "localeVersion",
  "localeUpdatedAt",
  "localeLangOverride",
  "account",
  // --- VOT Lingua: language learning layer ---
  "linguaAnkiEnabled",
  "linguaAnkiUrl",
  "linguaAnkiApiKey",
  "linguaAnkiDeck",
  "linguaAnkiMergeContexts",
  "linguaAnkiLadder",
  "linguaAnkiRipenedAt",
  "linguaLeechRescue",
  "linguaAiEnabled",
  "linguaAiBaseUrl",
  "linguaAiApiKey",
  "linguaAiModel",
  "linguaNativeLanguage",
  "linguaDualSubtitles",
  "linguaListenFirst",
  "linguaAutoPause",
  "linguaHighlightKnown",
  "linguaContextLimit",
  "linguaMineHotkey",
  "linguaRecordingStartHotkey",
  "linguaRecordingStopHotkey",
  "linguaRecordingCancelHotkey",
  "linguaRecordingFromCueStart",
] as const;

export type TranslateProxyStatus = 0 | 1 | 2;
export type CompatibilityVersion = "" | "2025-05-09";

export type Account = {
  username: string | undefined;
  avatarId: string | undefined;
  expires: number;
  token: string;
};

export type StorageData = {
  autoTranslate: boolean;
  autoSubtitles: boolean;
  dontTranslateLanguages: LanguageSelectKey[];
  enabledDontTranslateLanguages: boolean;
  enabledAutoVolume: boolean;
  /**
   * Smart Auto-Volume ducking: only lower original video volume while translated
   * audio is actually audible.
   *
   * When disabled, Auto-Volume behaves like a classic constant ducking.
   */
  enabledSmartDucking: boolean;
  autoVolume: number;
  buttonPos: Position;
  showVideoSlider: boolean;
  syncVolume: boolean;
  downloadWithName: boolean;
  sendNotifyOnComplete: boolean;
  subtitlesMaxLength: number;
  /**
   * Automatically adapts subtitle typography/line length to the current player size.
   * Enabled by default for new users.
   */
  subtitlesSmartLayout: boolean;
  highlightWords: boolean;
  subtitlesFontSize: number;
  subtitlesFontFamily: SubtitleFontFamily;
  subtitlesOpacity: number;
  subtitlesDownloadFormat: SubtitleFormat;
  responseLanguage: ResponseLang;
  responseLanguageSubtitles: ResponseLanguageSubtitles;
  defaultVolume: number;
  onlyBypassMediaCSP: boolean;
  newAudioPlayer: boolean;
  showPiPButton: boolean;
  translateAPIErrors: boolean;
  translationService: TranslateService;
  detectService: DetectService;
  translationHotkey: null | string;
  subtitlesHotkey: null | string;
  m3u8ProxyHost: string;
  proxyWorkerHost: string;
  translateProxyEnabled: TranslateProxyStatus;
  translateProxyEnabledDefault: boolean;
  audioBooster: boolean;
  useLivelyVoice: boolean;
  autoHideButtonDelay: number;
  useAudioDownload: boolean;
  compatVersion: CompatibilityVersion;
  // for have empty object if info isn't provided
  account: Partial<Account>;
  localePhrases: string;
  localeLang: string;
  localeHash: string;
  localeVersion: string;
  localeUpdatedAt: number;
  localeLangOverride: string;

  // --- VOT Lingua: language learning layer ---

  /** Master switch for the Anki bridge; everything else stays inert when off. */
  linguaAnkiEnabled: boolean;
  linguaAnkiUrl: string;
  /** Only needed when the user set `apiKey` in AnkiConnect's own config. */
  linguaAnkiApiKey: string;
  linguaAnkiDeck: string;
  /**
   * On re-encountering a mined word, append the new sentence to the existing
   * note instead of refusing it as a duplicate. This is what makes a word
   * accumulate situations across videos.
   */
  linguaAnkiMergeContexts: boolean;
  /**
   * Promote words to the next rung on their own schedule: the gap card when
   * recognition has held three weeks, production when the gap card has. Off
   * means the gated cards stay dormant and the deck keeps its current shape.
   */
  linguaAnkiLadder: boolean;
  /** When the last promotion pass ran, so it happens daily rather than hourly. */
  linguaAnkiRipenedAt: number;
  /**
   * Bring words Anki marked as leeches back into watching: mark them in the
   * subtitles and offer the places they are spoken in this video.
   */
  linguaLeechRescue: boolean;

  /** Local OpenAI-compatible server for the dictionary card. */
  linguaAiEnabled: boolean;
  linguaAiBaseUrl: string;
  linguaAiApiKey: string;
  /** Empty means "pick the first chat model the server reports". */
  linguaAiModel: string;
  /**
   * Language explanations are written in. Empty follows `responseLanguage`,
   * which is the right default but wrong for anyone learning *into* a third
   * language.
   */
  linguaNativeLanguage: string;

  linguaDualSubtitles: boolean;
  /**
   * Keep the line hidden until it has finished playing, so watching with
   * subtitles stays listening practice instead of quietly turning into reading.
   */
  linguaListenFirst: boolean;
  linguaAutoPause: boolean;
  linguaHighlightKnown: boolean;
  /** How many other occurrences to show and to store on a card. */
  linguaContextLimit: number;
  linguaMineHotkey: null | string;
  linguaRecordingStartHotkey: string;
  linguaRecordingStopHotkey: string;
  linguaRecordingCancelHotkey: string;
  linguaRecordingFromCueStart: boolean;
};

// intentionally breaking type if StorageData has an extra keys
export type StorageKey = keyof StorageData extends (typeof storageKeys)[number]
  ? (typeof storageKeys)[number]
  : never;
