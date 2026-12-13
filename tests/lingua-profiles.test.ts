import assert from "node:assert/strict";
import { test } from "node:test";
import {
  modeSettings,
  parseStudyProfile,
  siteProfileKey,
} from "../src/lingua/study/profiles.ts";

test("study modes do not enable external connections or overwrite credentials", () => {
  for (const mode of ["watch", "listen", "collect"] as const) {
    assert.equal("linguaAiEnabled" in modeSettings(mode), false);
    assert.equal("linguaAnkiEnabled" in modeSettings(mode), false);
  }
});
test("invalid persisted profiles fall back without applying arbitrary settings", () => {
  for (const value of [
    null,
    {},
    { mode: "unknown", sourceLanguage: "en", nativeLanguage: "ru" },
    { mode: "watch", sourceLanguage: 4, nativeLanguage: "ru" },
  ])
    assert.equal(parseStudyProfile(value), null);
  assert.deepEqual(
    parseStudyProfile({
      mode: "listen",
      sourceLanguage: "en",
      nativeLanguage: "ru",
      linguaAiEnabled: true,
    }),
    { mode: "listen", sourceLanguage: "en", nativeLanguage: "ru" },
  );
  assert.notEqual(siteProfileKey("youtube.com"), siteProfileKey("vimeo.com"));
  assert.equal(siteProfileKey("YouTube.com"), siteProfileKey("youtube.com"));
});
