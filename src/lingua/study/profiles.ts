import type { LinguaSettings } from "../settings";

export type StudyMode = "watch" | "listen" | "collect";
export type StudyProfile = {
  mode: StudyMode;
  sourceLanguage: string;
  nativeLanguage: string;
  preferences?: Partial<
    Pick<
      LinguaSettings,
      "linguaDualSubtitles" | "linguaListenFirst" | "linguaAutoPause"
    >
  >;
};
export const DEFAULT_STUDY_PROFILE: StudyProfile = {
  mode: "watch",
  sourceLanguage: "",
  nativeLanguage: "ru",
};
export const MODE_LABELS: Record<StudyMode, string> = {
  watch: "Смотрю",
  listen: "Тренирую слух",
  collect: "Собираю карточки",
};
export function modeSettings(mode: StudyMode): Partial<LinguaSettings> {
  return {
    linguaDualSubtitles: mode === "watch",
    linguaListenFirst: mode === "listen",
    linguaAutoPause: mode !== "watch",
  };
}
export function parseStudyProfile(value: unknown): StudyProfile | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Partial<StudyProfile>;
  if (p.mode !== "watch" && p.mode !== "listen" && p.mode !== "collect")
    return null;
  if (
    typeof p.sourceLanguage !== "string" ||
    typeof p.nativeLanguage !== "string"
  )
    return null;
  if (
    !/^(?:[a-z]{2,3}(?:-[a-zA-Z]{2,8})?)?$/.test(p.sourceLanguage) ||
    !/^[a-z]{2,3}(?:-[a-zA-Z]{2,8})?$/.test(p.nativeLanguage)
  )
    return null;
  const profile: StudyProfile = {
    mode: p.mode,
    sourceLanguage: p.sourceLanguage,
    nativeLanguage: p.nativeLanguage,
  };
  if (p.preferences && typeof p.preferences === "object") {
    profile.preferences = {};
    for (const key of [
      "linguaDualSubtitles",
      "linguaListenFirst",
      "linguaAutoPause",
    ] as const) {
      if (typeof p.preferences[key] === "boolean")
        profile.preferences[key] = p.preferences[key];
    }
  }
  return profile;
}
export function siteProfileKey(host: string): string {
  return `lingua-site-profile-v1:${host.toLowerCase()}`;
}
