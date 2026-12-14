import { translate } from "../core/translateApis";
import { Notifier } from "../notify";
import { findActiveSubtitleLineIndices } from "../subtitles/activeCues";
import { serializeSrt } from "../subtitles/standards";
import type { ProcessedSubtitles, SubtitleLine } from "../types/subtitles";
import { createShadowMount } from "../ui/shadowMount";
import debug from "../utils/debug";
import { votStorage } from "../utils/storage";
import {
  acquireMediaSource,
  getSharedAudioContext,
  hasSharedMediaSource,
  setSharedAudioContext,
} from "../videoHandler/mediaSourceRegistry";
import { LocalAiError } from "./ai/client";
import { DictionaryService } from "./ai/dictionary";
import type { DictionaryEntry } from "./ai/types";
import { AnkiConnectClient } from "./anki/client";
import { ripenLadder } from "./anki/ladder";
import { AnkiService } from "./anki/service";
import { assessAudio } from "./capture/audioQuality";
import { AudioRingTap } from "./capture/audioTap";
import { type RecordingDraft, RecordingDraftStore } from "./capture/drafts";
import type { DraftCompare } from "./capture/draftCompare";
import { captureFrame } from "./capture/frame";
import {
  formatRecordingBinding,
  ManualRecording,
  recordingHotkey,
  recordingSentence,
} from "./capture/manualRecording";
import { blobToLinguaMedia, buildMediaFilename } from "./capture/mediaBlob";
import { withPausedVideoFrame } from "./capture/seekFrame";
import { readClipWav, trimDraftCapture } from "./capture/trim";
import { buildClipWav } from "./capture/wav";
import { detectGrammar } from "./grammar";
import {
  LINGUA_DEFAULTS,
  type LinguaSettings,
  resolveNativeLanguage,
} from "./settings";
import {
  buildConcordance,
  type ConcordanceIndex,
  EMPTY_CONCORDANCE,
  findContexts,
} from "./study/concordance";
import { KnownWordsIndex } from "./study/knownWords";
import { LineTranslationStore } from "./study/lineTranslations";
import { ListenFirstController } from "./study/listenFirst";
import { PlaybackController } from "./study/playbackController";
import { buildReconstructionItems } from "./study/reconstruction";
import { TargetLineIndex } from "./study/targetLines";
import { translateLine } from "./study/translateLine";
import { hasFunctionWordSupport } from "./text/functionWords";
import { isLikelyProperNoun } from "./text/properNoun";
import { toWordKey } from "./text/wordKey";
import type { LinguaCapture } from "./types";
import {
  openProblemWordsDialog,
  type ProblemPlace,
  type ProblemWord,
} from "./ui/problemWordsDialog";
import { openReconstructionDialog } from "./ui/reconstructionDialog";
import {
  openRecordingDraft,
  openRecordingDraftList,
} from "./ui/recordingDraftDialog";
import { createRecordingToolbar } from "./ui/recordingToolbar";
import { openSearchDialog } from "./ui/searchDialog";
import { openVocabularyDialog } from "./ui/vocabularyDialog";
import { createWordCard } from "./ui/wordCard";
import {
  captureCueIndex,
  extendCueRange,
  snapshotCueRange,
} from "./capture/cueRange";
import {
  youtubePhraseLink,
  youtubeVideoId,
  sourceJumpKey,
  sourcePlaybackUrl,
  sourceForDraft,
} from "./study/sourceNavigation";
import { createStudyToolbar } from "./ui/studyToolbar";
import { openStudySetup } from "./ui/studySetup";
import { openRuleNote } from "./ui/obsidianDialog";
import { openCapturePreview } from "./ui/capturePreview";
import { openAiChat } from "./ui/aiChatDialog";
import { openConnectionDialog } from "./ui/connectionDialog";
import { copyPhraseUrl, openPhraseTranslation } from "./ui/phraseActions";
import {
  DEFAULT_STUDY_PROFILE,
  modeSettings,
  parseStudyProfile,
  siteProfileKey,
  type StudyProfile,
  type StudyMode,
} from "./study/profiles";

/**
 * Ties the learning layer to the subtitle widget.
 *
 * Kept as a single module-level object because there is exactly one active
 * video overlay at a time, and because the widget should be able to ask for
 * enrichment in one call without learning about services, caches or settings.
 */

/**
 * How long a promotion pass waits before running again.
 *
 * Intervals are measured in days, so checking more than once a day cannot find
 * anything new — and the pass costs two searches against a local Anki, which is
 * cheap but not free.
 */
const RIPEN_INTERVAL_MS = 12 * 60 * 60 * 1000;

/**
 * Places offered per problem word. Three is the whole idea: one encounter is a
 * coincidence, and a list of eleven is a reading assignment.
 */
const PLACES_PER_PROBLEM_WORD = 3;

/**
 * How long "press again to mine it without sound" stays armed. Long enough to
 * read the notification, short enough that the next line's press is not taken
 * as an answer to the previous line's question.
 */
const SILENT_MINE_CONFIRM_MS = 8000;

export type DecorateOptions = {
  /** Tooltip body VOT already built and filled with the instant translation. */
  container: HTMLElement;
  word: string;
  wordStart?: number;
  exactSelection?: boolean;
  wordTranslation?: string;
  sentence: string;
  sentenceTranslation: string;
  video?: HTMLVideoElement;
  seek?: (timeMs: number) => void;
  /** Re-applies the tooltip content so it resizes and repositions. */
  refresh: () => void;
};

const EMPTY_LINES: readonly SubtitleLine[] = [];

class LinguaRuntime {
  private profile: StudyProfile | null = null;
  private studyToolbar: ReturnType<typeof createStudyToolbar> | null = null;
  private captureBusy = false;
  private chatOpen = false;
  private setupOpen = false;
  private firstRunChecked = false;

  get preferredStudyLanguage(): string | undefined {
    return this.profile?.sourceLanguage || undefined;
  }
  async ensureSettingsLoaded(): Promise<void> {
    if (!this.settingsLoaded) await this.loadSettings();
  }

  private async persistSettings(patch: Partial<LinguaSettings>): Promise<void> {
    for (const [key, value] of Object.entries(patch))
      await votStorage.setRaw(key, value);
    await this.loadSettings(false);
  }

  openConnection(kind: "ai" | "anki"): void {
    openConnectionDialog(kind, this.settings, (patch) =>
      this.persistSettings(patch),
    );
  }

  openStudySettings(firstRun = false): void {
    if (this.setupOpen) return;
    this.video?.pause();
    this.setupOpen = true;
    openStudySetup({
      profile: this.profile ?? {
        ...DEFAULT_STUDY_PROFILE,
        nativeLanguage: this.nativeLanguage,
      },
      firstRun,
      save: async (profile, perSite) => {
        const valid = parseStudyProfile(profile);
        if (!valid) throw new Error("Укажите языки кодами, например en и ru");
        if (perSite)
          await votStorage.setRaw(siteProfileKey(location.hostname), valid);
        else {
          await votStorage.setRaw("lingua-study-profile-v1", valid);
          await votStorage.deleteRaw(siteProfileKey(location.hostname));
        }
        await votStorage.setRaw("lingua-onboarding-v1", true);
        await this.loadSettings();
      },
      replay: () => this.playback?.replayCurrent(),
      capture: () => void this.mineCurrentLine(),
      onClose: () => {
        this.setupOpen = false;
        void votStorage
          .setRaw("lingua-onboarding-v1", true)
          .catch((error) => debug.warn("[lingua] onboarding", error));
      },
    });
  }

  private async applyStudyMode(mode: StudyMode): Promise<void> {
    await votStorage.setRaw(siteProfileKey(location.hostname), {
      ...(this.profile ?? DEFAULT_STUDY_PROFILE),
      preferences: undefined,
      nativeLanguage: this.nativeLanguage,
      mode,
    });
    await this.loadSettings();
  }

  askAi(sentence?: string, word?: string, wordStart?: number): void {
    if (this.chatOpen) return;
    this.chatOpen = true;
    this.video?.pause();
    openAiChat({
      sentence: sentence ?? this.lines[this.activeLineIndex()]?.text ?? "",
      word,
      language: this.nativeLanguage,
      wordStart,
      config: this.settings.linguaAiEnabled
        ? {
            baseUrl: this.settings.linguaAiBaseUrl,
            apiKey: this.settings.linguaAiApiKey,
            model: this.settings.linguaAiModel,
          }
        : null,
      setup: () => this.openConnection("ai"),
      onClose: () => {
        this.chatOpen = false;
      },
    });
  }

  private async showCurrentTranslation(): Promise<void> {
    const index = this.activeLineIndex();
    const line = this.lines[index];
    if (!line) return;
    this.video?.pause();
    this.listenFirst?.revealCurrent();
    const track = this.track;
    const source = this.sourceLanguage;
    const target = this.nativeLanguage;
    openPhraseTranslation(
      line.text,
      () => track === this.track && source === this.sourceLanguage && target === this.nativeLanguage,
      (retry) => this.resolveLineTranslation(index, line, retry),
    );
  }

  private async copyPhraseLink(): Promise<void> {
    const video = this.video;
    if (!video) return;
    const line = this.lines[captureCueIndex(this.lines, video.currentTime * 1000)];
    if (!line) {
      this.showRecordingStatus("На этом месте ещё нет реплики.");
      return;
    }
    const link = youtubePhraseLink(location.href, this.trackVideoId, line.startMs);
    if (!link) {
      this.showRecordingStatus("Для ссылки откройте субтитры текущего видео YouTube.");
      return;
    }
    if (await copyPhraseUrl(link))
      this.showRecordingStatus("Ссылка на начало реплики скопирована.");
  }

  private openObsidianRule(): void {
    const video = this.video;
    if (!video) return;
    const index = captureCueIndex(this.lines, video.currentTime * 1000);
    const line = this.lines[index];
    if (!line) {
      this.showRecordingStatus("На этом месте ещё нет реплики.");
      return;
    }
    video.pause();
    openRuleNote({
      sentence: line.text,
      rules: detectGrammar(line.text, this.sourceLanguage || "en").map((match) =>
        match.title.replace(/[<>:"/\\|?*]/gu, " ").trim(),
      ),
      title: document.title,
      url: location.href,
      startMs: line.startMs,
      translation: this.resolveLineTranslation(index, line),
    });
  }

  private async queueCapture(
    capture: LinguaCapture,
    translation?: Promise<{ text: string; failure: string }>,
    selectionRange?: { startMs: number; endMs: number },
    isCurrent: () => boolean = () => true,
  ): Promise<void> {
    if (!isCurrent()) return;
    const durationMs = capture.audio
      ? (() => {
          const wav = readClipWav(capture.audio);
          return (wav.samples.length / wav.sampleRate) * 1000;
        })()
      : Math.max(0, capture.source.endMs - capture.source.startMs);
    const draft: RecordingDraft = {
      id: crypto.randomUUID(),
      capture,
      durationMs,
      trimStartMs: 0,
      trimEndMs: durationMs,
      textOnly: !capture.audio,
      cues: snapshotCueRange(
        this.lines,
        selectionRange?.startMs ?? capture.source.startMs,
        selectionRange?.endMs ?? capture.source.endMs,
      ),
    };
    if (
      selectionRange &&
      capture.audio &&
      capture.source.endMs > capture.source.startMs
    ) {
      const scale =
        durationMs / (capture.source.endMs - capture.source.startMs);
      const start = Math.max(
        0,
        (selectionRange.startMs - capture.source.startMs) * scale,
      );
      const end = Math.min(
        durationMs,
        (selectionRange.endMs - capture.source.startMs) * scale,
      );
      if (end - start >= 300) {
        draft.trimStartMs = start;
        draft.trimEndMs = end;
      }
    }
    await this.recordingDrafts.save(draft);
    this.showRecordingStatus("Карточка сохранена в очереди");
    if (translation) {
      const result = await translation;
      // A late translation must never resurrect a sent/deleted card or
      // overwrite an edit in another tab, even on a failed translation.
      const current = await this.recordingDrafts.applyTranslation(
        draft.id, draft.revision, result.text,
      );
      if (!current || !isCurrent() || this.draftDialogOpen ||
          sourceJumpKey(location.href) !== sourceJumpKey(capture.source.url)) return;
      this.previewCapture(current);
      return;
    }
    if (isCurrent()) this.previewCapture(draft);
  }

  private previewCapture(draft: RecordingDraft): void {
    if (
      !draft.cues &&
      sourceJumpKey(location.href) === sourceJumpKey(draft.capture.source.url)
    ) {
      draft.cues = snapshotCueRange(
        this.lines,
        draft.capture.source.startMs,
        draft.capture.source.endMs,
      );
    }
    this.video?.pause();
    this.draftDialogOpen = true;
    openCapturePreview({
      draft,
      store: this.recordingDrafts,
      send: (selected) => this.addRecordingDraft(selected),
      editAudio: (selected) => this.openDraft(selected),
      setupAnki: () => this.openConnection("anki"),
      extend: (selected, direction) => this.extendDraft(selected, direction),
      openSource: (selected) => this.openCaptureSource(selected),
      ask: (sentence, word, start) => this.askAi(sentence, word, start),
      translateExpression: async (word) => {
        const result = await translateLine(
          word,
          draft.capture.source.language,
          draft.capture.source.translationLanguage || this.nativeLanguage,
        );
        if (result.status !== "ok") throw new Error(result.reason);
        return result.text;
      },
      onClose: () => {
        this.draftDialogOpen = false;
        this.updateRecordingToolbar();
      },
    });
  }
  private settings: LinguaSettings = { ...LINGUA_DEFAULTS };
  private async extendDraft(
    draft: RecordingDraft,
    direction: -1 | 1,
  ): Promise<RecordingDraft> {
    if (
      !this.video ||
      location.hostname !== draft.capture.source.host ||
      extractVideoId(location.href) !== draft.capture.source.videoId
    )
      throw new Error(
        "Откройте исходное видео кнопкой «К сцене», затем добавьте соседнюю реплику",
      );
    let next = extendCueRange(draft, direction);
    const { startMs, endMs } = next.capture.source;
    const clip = this.tap?.extract(startMs, endMs, 0, 0);
    if (
      clip &&
      clip.startMs <= startMs + 100 &&
      clip.endMs >= endMs - 100 &&
      assessAudio(clip.samples).state !== "silent"
    ) {
      next.capture.audio = await blobToLinguaMedia(
        buildClipWav(clip.samples, clip.sampleRate),
        buildMediaFilename(next.capture.source.videoId, startMs, "wav"),
      );
      const decoded = readClipWav(next.capture.audio);
      next.durationMs = (decoded.samples.length / decoded.sampleRate) * 1000;
      next.trimStartMs = 0;
      next.trimEndMs = next.durationMs;
      next.capture.source.startMs = clip.startMs;
      next.capture.source.endMs = clip.endMs;
    } else next = await this.rerecordDraft(next, next.capture);
    next.textOnly = false;
    const result = await translateLine(
      next.capture.sentence,
      next.capture.source.language,
      next.capture.source.translationLanguage || this.nativeLanguage,
    );
    next.capture.sentenceTranslation =
      result.status === "ok" ? result.text : "";
    await this.recordingDrafts.save(next);
    return next;
  }

  private openCaptureSource(draft: RecordingDraft): void {
    const source = sourceForDraft(draft);
    if (
      this.video &&
      sourceJumpKey(location.href) === sourceJumpKey(source.url)
    ) {
      this.video.currentTime = Math.max(0, source.startMs / 1000);
      void this.video
        .play()
        .catch((error) => this.showRecordingStatus(String(error)));
      return;
    }
    const href = sourcePlaybackUrl(source);
    const opened = window.open("about:blank", "_blank");
    if (!opened)
      throw new Error(
        "Браузер заблокировал вкладку. Разрешите открытие исходного видео.",
      );
    opened.opener = null;
    void votStorage
      .setRaw(sourceJumpKey(source.url), {
        timeMs: source.startMs,
        createdAt: Date.now(),
      })
      .then(() => {
        opened.location.href = href;
      })
      .catch((error) => {
        opened.close();
        this.showRecordingStatus(String(error));
      });
  }

  private async restoreSourceJump(video: HTMLVideoElement): Promise<void> {
    const key = sourceJumpKey(location.href);
    const jump = await votStorage.getRaw<
      { timeMs: number; createdAt: number } | undefined
    >(key);
    if (
      !jump ||
      !Number.isFinite(jump.timeMs) ||
      Date.now() - jump.createdAt > 300000 ||
      this.video !== video
    )
      return;
    const seek = () => {
      if (this.video !== video || sourceJumpKey(location.href) !== key) return;
      video.currentTime = Math.max(0, jump.timeMs / 1000);
      video.pause();
      void votStorage
        .deleteRaw(key)
        .catch((error) => debug.warn("[lingua] source jump", error));
    };
    if (video.readyState >= 1) seek();
    else video.addEventListener("loadedmetadata", seek, { once: true });
  }
  private settingsLoaded = false;
  private nativeLanguage = "ru";
  private sourceLanguage = "";

  private dictionary: DictionaryService | null = null;
  private anki: AnkiService | null = null;
  private index: ConcordanceIndex = EMPTY_CONCORDANCE;

  /** Aborts the in-flight lookup when the user clicks another word. */
  private pending: AbortController | null = null;

  private video: HTMLVideoElement | null = null;
  private tap: AudioRingTap | null = null;
  /** Held so the captured stream is not collected while the tap reads it. */
  private tapStream: MediaStream | null = null;
  private track: ProcessedSubtitles | null = null;
  private captureContextRevision = 0;
  private trackVideoId: string | null = null;
  private get lines(): readonly SubtitleLine[] {
    return this.track?.subtitles ?? EMPTY_LINES;
  }
  private maxCueDurationMs = 0;
  /** Translation of the line currently on screen, pushed by the widget. */
  private currentTranslation = "";
  private readonly notifier = new Notifier();
  private hotkeyBound = false;
  private recording: ManualRecording | null = null;
  private recordingSaving = false;
  private recordingStarting = false;
  private draftDialogOpen = false;
  private readonly recordingDrafts = new RecordingDraftStore({
    // The extension background serializes writes from different tabs/origins.
    compare: typeof IS_EXTENSION !== "undefined" && IS_EXTENSION
      ? (key, expected, next) => {
          const bridge = (globalThis as typeof globalThis & {
            GM?: { compareDraft?: DraftCompare<RecordingDraft> };
          }).GM?.compareDraft;
          if (!bridge) throw new Error("Обновите вкладку после обновления VOT Lingua");
          return bridge(key, expected, next);
        }
      : undefined,
    list: () => votStorage.listRaw(),
    get: (key) => votStorage.getRaw<RecordingDraft | undefined>(key),
    set: (key, draft) => votStorage.setRaw(key, draft),
    delete: (key) => votStorage.deleteRaw(key),
  });
  private recordingToolbar: ReturnType<typeof createRecordingToolbar> | null =
    null;
  private recordingToolbarTimer: ReturnType<typeof setInterval> | undefined;
  private recordingAnchor: HTMLElement | null = null;

  setRecordingAnchor(anchor: HTMLElement): void {
    if (this.recordingAnchor === anchor) return;
    this.recordingToolbar?.dispose();
    this.recordingToolbar = null;
    this.studyToolbar?.dispose();
    this.studyToolbar = null;
    clearInterval(this.recordingToolbarTimer);
    this.recordingAnchor = anchor;
    this.ensureRecordingToolbar();
  }

  clearRecordingAnchor(anchor: HTMLElement): void {
    if (this.recordingAnchor !== anchor) return;
    this.recordingAnchor = null;
    this.ensureRecordingToolbar();
  }
  private ankiRecordingStatus = "Anki: ещё не проверен";
  private ankiProbePending = false;
  private ankiProbeAt = 0;
  private recordingStatus: HTMLElement | null = null;
  private recordingStatusHost: HTMLElement | null = null;
  private recordingStatusTimer: ReturnType<typeof setTimeout> | undefined;
  private playback: PlaybackController | null = null;
  private drill: ReturnType<typeof openReconstructionDialog> | null = null;
  private readonly knownWords = new KnownWordsIndex();
  private lineTranslations: LineTranslationStore | null = null;
  private onTranslationChanged?: () => void;
  private targets: TargetLineIndex | null = null;
  private listenFirst: ListenFirstController | null = null;
  /** Rendered subtitle block; replaced on every render, so never cached. */
  private subtitlesBlock: HTMLElement | null = null;
  /** One offer of the rescue list per track, not one per collection refresh. */
  private problemsAnnounced = false;
  /** Same for today's review queue. */
  private dueAnnounced = false;
  /** Line whose silent capture has been offered, and when. */
  private silentMineLineIndex = -1;
  private silentMineArmedAt = 0;
  /** Word already queried as a likely name, so the next click means "yes". */
  private properNounAsked = "";
  /** VOT's shadow portal, the only place a dialog can be mounted with styles. */
  private portal: HTMLElement | null = null;

  async loadSettings(warmAi = true): Promise<void> {
    const data = await votStorage.getValues({
      ...LINGUA_DEFAULTS,
      responseLanguage: "ru",
    });

    this.settings = data as unknown as LinguaSettings;
    this.nativeLanguage = resolveNativeLanguage(data as never);
    this.profile =
      parseStudyProfile(
        await votStorage.getRaw(siteProfileKey(location.hostname)),
      ) ??
      parseStudyProfile(await votStorage.getRaw("lingua-study-profile-v1"));
    if (this.profile) {
      Object.assign(
        this.settings,
        modeSettings(this.profile.mode),
        this.profile.preferences,
      );
      this.nativeLanguage = this.profile.nativeLanguage;
    }
    this.settingsLoaded = true;

    // Services are rebuilt rather than reconfigured: both are cheap, and this
    // way a settings change can never leave a half-updated client behind.
    this.rebuildDictionary();

    this.anki = this.settings.linguaAnkiEnabled
      ? new AnkiService({
          url: this.settings.linguaAnkiUrl,
          apiKey: this.settings.linguaAnkiApiKey,
          deckName: this.settings.linguaAnkiDeck,
          mergeContexts: this.settings.linguaAnkiMergeContexts,
        })
      : null;

    if (warmAi && this.dictionary) {
      this.dictionary.warmUpInBackground();
    }

    // Settings arrive after the track usually has: everything below refuses to
    // start while the features still look disabled, so retry now that they
    // do not. Without this the audio tap silently never started.
    this.ensureTap();
    this.ensurePlayback();
    this.refreshKnownWords();
    this.ensureDualSubtitles();
    this.ensureListenFirst();
    this.ankiProbeAt = 0;
    this.ensureRecordingToolbar();
    if (!this.firstRunChecked && this.recordingAnchor && this.lines.length) {
      this.firstRunChecked = true;
      if (!(await votStorage.getRaw("lingua-onboarding-v1")))
        this.openStudySettings(true);
    }
  }

  private rebuildDictionary(): void {
    this.pending?.abort();
    this.dictionary = this.settings.linguaAiEnabled
      ? new DictionaryService({
          baseUrl: this.settings.linguaAiBaseUrl,
          apiKey: this.settings.linguaAiApiKey,
          model: this.settings.linguaAiModel,
        })
      : null;
  }

  get isActive(): boolean {
    return Boolean(this.dictionary || this.anki || this.index.totalWords);
  }

  /** Bind track, language and renderer atomically, before starting requests. */
  setSubtitles(
    subtitles: ProcessedSubtitles | null,
    language = "",
    onTranslationChanged?: () => void,
  ): void {
    if (this.track !== subtitles || this.sourceLanguage !== language) {
      this.captureContextRevision++;
    }
    this.sourceLanguage = language;
    this.onTranslationChanged = onTranslationChanged;
    this.recording?.cancel("Запись отменена: субтитры сменились");
    this.problemsAnnounced = false;
    this.dueAnnounced = false;
    if (this.track?.subtitles !== subtitles?.subtitles) {
      this.drill?.close();
    }
    this.track = subtitles;
    this.trackVideoId = subtitles ? youtubeVideoId(location.href) : null;
    this.index = this.lines.length
      ? buildConcordance(this.lines)
      : EMPTY_CONCORDANCE;

    this.maxCueDurationMs = this.lines.reduce(
      (longest, line) => Math.max(longest, Math.max(0, line.durationMs)),
      0,
    );

    debug.log("[lingua] concordance rebuilt", {
      lines: this.lines.length,
      uniqueWords: this.index.uniqueWords,
    });

    this.ensureTap();
    this.ensurePlayback();
    this.refreshKnownWords();
    this.ensureDualSubtitles(false);
    this.ensureListenFirst();
  }

  releaseSubtitles(owner: () => void): void {
    // A previous overlay can be destroyed after its successor is mounted.
    if (this.onTranslationChanged !== owner) return;
    this.setSubtitles(null);
    this.setSubtitlesBlock(null);
    this.attachMedia(null);
  }

  /** Rebuilds the listen-first masker for the current track. */
  private ensureListenFirst(): void {
    this.listenFirst?.detach();
    this.listenFirst = null;

    if (!this.video || !this.lines.length) return;

    this.listenFirst = new ListenFirstController({
      video: this.video,
      lines: this.lines,
      maxCueDurationMs: this.maxCueDurationMs,
      // Resolved lazily: lit-html replaces the block on every render, so a
      // reference captured now would be stale within a frame.
      getBlock: () => this.subtitlesBlock,
    });

    this.listenFirst.setEnabled(this.settings.linguaListenFirst);
  }

  /** Called by the widget after each render with the live subtitle block. */
  setSubtitlesBlock(block: HTMLElement | null): void {
    this.subtitlesBlock = block;
  }

  /** Handed over by the settings view, which is where the portal is known. */
  setPortal(portal: HTMLElement | null): void {
    this.portal = portal;
  }

  /** Opens search over everything said in this video. */
  openSearch(): void {
    if (!this.portal) return;

    openSearchDialog({
      lines: this.lines,
      portal: this.portal,
      onSeek: (startMs) => {
        if (this.video) {
          this.video.currentTime = Math.max(0, (startMs - 60) / 1000);
        }
      },
    });
  }

  /** Opens the video's word list, sorted by how much each word unlocks. */
  openVocabulary(): void {
    if (!this.portal) return;

    openVocabularyDialog({
      index: this.index,
      // Deliberately not `isWordKnown`: that one is gated on the dimming
      // setting, and the list must reflect the collection either way.
      isKnown: (surface) =>
        this.knownWords.isLoaded && this.knownWords.isKnown(surface),
      hasCollection: this.knownWords.isLoaded,
      portal: this.portal,
      onSeek: (startMs) => {
        if (this.video) {
          this.video.currentTime = Math.max(0, (startMs - 60) / 1000);
        }
      },
    });
  }

  /** Applies the listen-first setting without waiting for a track reload. */
  setListenFirst(enabled: boolean): void {
    this.settings.linguaListenFirst = enabled;
    this.listenFirst?.setEnabled(enabled);
  }

  private ensureDualSubtitles(refresh = true): void {
    const from = this.sourceLanguage;
    const to = this.nativeLanguage;
    const enabled = this.settings.linguaDualSubtitles && this.lines.length &&
      !(from && from === to);
    if (!enabled) {
      if (!this.lineTranslations) return;
      this.lineTranslations = null;
    } else {
      if (this.lineTranslations?.matches(this.lines, from, to)) return;
      const store = new LineTranslationStore(
        this.lines,
        from,
        to,
        translate,
        () => {
          if (store === this.lineTranslations) this.onTranslationChanged?.();
        },
        (chunk) => debug.warn("[lingua] subtitle batch unavailable", chunk),
      );
      this.lineTranslations = store;
    }
    if (refresh) this.onTranslationChanged?.();
  }

  /** The widget already resolved the media frame, including overlapping cues. */
  translationForFrame(track: ProcessedSubtitles, index: number): string {
    return track === this.track ? this.lineTranslations?.read(index) ?? "" : "";
  }

  /**
   * Pulls the collection's words so the widget can dim what is already known.
   *
   * Fired on track change rather than on demand: the widget asks per token
   * while rendering, and that path has to answer from memory.
   */
  private refreshKnownWords(): void {
    // Gated on Anki alone, not on the highlight setting: the target-line search
    // needs the same data even when the user does not want words dimmed.
    if (!this.anki) return;

    void this.knownWords.load(this.anki.connect).then(() => {
      this.rebuildTargets();
      this.announceDue();
      this.announceProblemWords();
      void this.ripen();
    });
  }

  /**
   * Mentions today's review queue once per track.
   *
   * Not a scheduled reminder — the moment already picked itself. You are at the
   * machine, about to spend half an hour on input, and the deck is the other
   * half of the same habit. A notification at eight in the evening asks you to
   * stop what you were doing; this one costs a glance at a line you were going
   * to read anyway.
   *
   * No setting of its own: it needs Anki switched on, which is a deliberate act
   * already, and one line per video is less clutter than a checkbox to govern
   * one line per video.
   */
  private announceDue(): void {
    if (this.dueAnnounced) return;

    const due = this.knownWords.dueCount;
    if (!due) return;

    this.dueAnnounced = true;
    this.notifier.send({
      text: `На повторении сегодня: ${due}. Двадцать минут — и слова из этого ролика останутся`,
    });
  }

  /**
   * Promotes words that have come of age since the last pass.
   *
   * Runs off a video load rather than a timer: this is when the extension is
   * awake anyway, and a day of watching is the natural unit — the deck cannot
   * have matured anything in between.
   */
  private async ripen(): Promise<void> {
    if (!this.anki || !this.settings.linguaAnkiLadder) return;

    const last = Number(await votStorage.get("linguaAnkiRipenedAt", 0)) || 0;
    if (Date.now() - last < RIPEN_INTERVAL_MS) return;

    // Claimed before the pass runs, not after: with Anki closed every video
    // that loads would otherwise start another attempt.
    await votStorage.set("linguaAnkiRipenedAt", Date.now());

    const result = await ripenLadder(this.anki.connect);

    if (result.status === "not-installed") {
      this.notifier.send({
        text: "Лестница не установлена в колоде: откройте настройки и переключите «Лестница созревания» заново",
      });
      return;
    }

    if (result.status === "failed") {
      debug.warn("[lingua] ripening failed", result.reason);
      return;
    }

    const parts: string[] = [];
    if (result.gap) parts.push(`${result.gap} на пропуск`);
    if (result.production) parts.push(`${result.production} на производство`);
    if (!parts.length) return;

    const tail = result.pending
      ? `, ещё ${result.pending} в следующий раз`
      : "";
    this.notifier.send({ text: `Созрело слов: ${parts.join(", ")}${tail}` });

    // The new cards change what counts as known, and the collection was read
    // before they existed.
    await this.knownWords.load(this.anki.connect, { force: true });
  }

  /**
   * Recomputes which lines have exactly one unknown word. Cheap enough to redo
   * whenever the collection changes — it is one pass over the subtitle text.
   */
  private rebuildTargets(): void {
    this.targets =
      this.lines.length && this.knownWords.isLoaded
        ? new TargetLineIndex(this.lines, (surface) =>
            this.knownWords.isKnown(surface),
          )
        : null;

    if (this.targets?.targetCount) {
      debug.log("[lingua] target lines found", this.targets.targetCount);
    }
  }

  /** Whether the line on screen is a one-unknown-word mining candidate. */
  isActiveLineTarget(): boolean {
    const index = this.activeLineIndex();
    return index >= 0 && Boolean(this.targets?.isTarget(index));
  }

  private activeLineIndex(): number {
    const video = this.video;
    if (!video || !this.lines.length) return -1;

    const active = findActiveSubtitleLineIndices(
      Math.max(0, video.currentTime * 1000),
      this.lines,
      this.maxCueDurationMs || Number.POSITIVE_INFINITY,
    );

    return active.length ? active[0] : -1;
  }

  /** Jumps to the next or previous line worth mining. */
  private stepToTarget(direction: -1 | 1): void {
    const targets = this.targets;
    const video = this.video;
    if (!targets || !video) return;

    if (!targets.targetCount) {
      this.notifier.send({
        text: this.knownWords.isLoaded
          ? "В этом видео нет строк с одним незнакомым словом"
          : "Список известных слов ещё не загружен",
      });
      return;
    }

    const from = this.activeLineIndex();
    const next = targets.nextTarget(
      from >= 0 ? from : direction === 1 ? -1 : this.lines.length,
      direction,
    );

    if (next < 0) {
      this.notifier.send({ text: "Больше таких строк в эту сторону нет" });
      return;
    }

    const line = this.lines[next];
    video.currentTime = Math.max(0, (line.startMs - 60) / 1000);

    const analysis = targets.analysisFor(next);
    this.notifier.send({
      text: analysis?.target
        ? `Новое слово: ${analysis.target}`
        : "Строка для добычи",
    });
  }

  /**
   * Answers whether a word on screen is already in the collection. Synchronous
   * on purpose — it is called for every token of every rendered line.
   */
  /**
   * Whether words can be coloured by status yet.
   *
   * Without this guard an unloaded collection makes every word look new, and
   * the line turns solid red — which says nothing and ruins readability.
   */
  isKnownIndexReady(): boolean {
    return this.settings.linguaHighlightKnown && this.knownWords.isLoaded;
  }

  isWordKnown(surface: string): boolean {
    if (!this.settings.linguaHighlightKnown) return false;
    if (!this.knownWords.isLoaded) return false;

    return this.knownWords.isKnown(surface);
  }

  /**
   * Whether the word is in today's review queue.
   *
   * Meeting a due word inside real speech is the best review there is — the
   * context and the voice come for free, and the deck is what you would have
   * been staring at otherwise.
   */
  isWordDue(surface: string): boolean {
    if (!this.knownWords.isLoaded) return false;
    return this.knownWords.isDue(surface);
  }

  /**
   * Whether the deck has given up on this word.
   *
   * Marked in the line for the same reason due words are: the word is being
   * failed on a card every few days, and here it is in a sentence, spoken, with
   * everything a card cannot carry around it.
   */
  isWordLeech(surface: string): boolean {
    if (!this.settings.linguaLeechRescue) return false;
    if (!this.knownWords.isLoaded) return false;
    return this.knownWords.isLeech(surface);
  }

  /**
   * Problem words the deck reported, matched against what is said here.
   *
   * Scanned occurrence-first rather than leech-first: the crude stemmer only
   * widens a lookup in one direction, so asking "is this spoken word a leech?"
   * catches an inflected form on screen, while asking "where does this leech
   * appear?" would miss it.
   */
  private collectProblemWords(): ProblemWord[] {
    if (!this.knownWords.leechCount || !this.index.totalWords) return [];

    const words: ProblemWord[] = [];

    for (const [, bucket] of this.index.occurrences) {
      const first = bucket[0];
      if (!first || !this.knownWords.isLeech(first.surface)) continue;

      const places: ProblemPlace[] = [];
      const seenLines = new Set<number>();

      for (const occurrence of bucket) {
        if (places.length >= PLACES_PER_PROBLEM_WORD) break;
        // The same word twice in one line is one situation, not two.
        if (seenLines.has(occurrence.lineIndex)) continue;
        seenLines.add(occurrence.lineIndex);

        const line = this.index.lines[occurrence.lineIndex];
        if (!line) continue;

        places.push({
          text: line.text,
          startMs: occurrence.startMs,
          matchStart: occurrence.matchStart,
          matchEnd: occurrence.matchEnd,
        });
      }

      if (!places.length) continue;

      words.push({
        word: first.surface,
        translation: this.knownWords.leechTranslation(first.surface),
        count: bucket.length,
        places,
      });
    }

    words.sort(
      (left, right) =>
        right.count - left.count || left.word.localeCompare(right.word),
    );

    return words;
  }

  /** Mentions the rescue list once per track, when there is one to offer. */
  private announceProblemWords(): void {
    if (!this.settings.linguaLeechRescue || this.problemsAnnounced) return;

    const words = this.collectProblemWords();
    if (!words.length) return;

    this.problemsAnnounced = true;
    this.notifier.send({
      text: `Проблемных слов в ролике: ${words.length}. Alt+J покажет, где они звучат`,
    });
  }

  /**
   * Opens the reconstruction drill over this video's lines.
   *
   * Prefer lines with familiar words when Anki has enough coverage.
   */
  openReconstruction(): void {
    if (this.recording || this.drill) return;

    const lang = this.sourceLanguage || "en";
    const lines = this.lines;
    const video = this.video;
    const source = video?.currentSrc;
    const start = video?.currentTime ?? 0;
    const wasPlaying = video && !video.paused;
    let previewed = false;
    const selection = { lang, limit: 5 };
    let items = buildReconstructionItems(lines, {
      ...selection,
      unknownCountFor: (index) =>
        this.targets?.analysisFor(index)?.unknownCount ?? 0,
    });
    // A small Anki deck only describes part of the learner's vocabulary.
    if (!items.length && this.targets) {
      items = buildReconstructionItems(lines, selection);
    }
    if (items.length) video?.pause();
    this.drill = openReconstructionDialog({
      items,
      lang,
      supported: hasFunctionWordSupport(lang),
      onPlay: (item) => {
        if (this.playback?.previewLine(item.lineIndex)) previewed = true;
      },
      onClose: () => {
        this.drill = null;
        if (
          !items.length || !video || this.video !== video ||
          video.currentSrc !== source || this.lines !== lines
        ) return;
        if (previewed) {
          this.playback?.cancelPreview();
          video.pause();
          video.currentTime = start;
        }
        if (wasPlaying) void video.play().catch(() => {});
      },
    });
  }

  /** Opens the list of problem words and the places they are spoken in. */
  openProblemWords(): void {
    if (!this.portal) return;

    openProblemWordsDialog({
      words: this.collectProblemWords(),
      totalLeeches: this.knownWords.leechCount,
      hasCollection: this.knownWords.isLoaded,
      portal: this.portal,
      onSeek: (startMs) => {
        if (this.video) {
          this.video.currentTime = Math.max(0, (startMs - 60) / 1000);
        }
      },
    });
  }

  /** Re-reads the collection, e.g. right after a card was mined. */
  async reloadKnownWords(): Promise<void> {
    if (!this.anki) return;
    await this.knownWords.load(this.anki.connect, { force: true });
  }

  /**
   * Rebuilds the cue-based playback control. It holds the line list directly,
   * so it has to be recreated whenever the track changes.
   */
  private ensurePlayback(): void {
    this.playback?.detach();
    this.playback = null;

    if (!this.video || !this.lines.length || this.recording) return;

    this.playback = new PlaybackController({
      video: this.video,
      lines: this.lines,
      maxCueDurationMs: this.maxCueDurationMs,
    });

    this.playback.setAutoPause(this.settings.linguaAutoPause);
  }

  /**
   * Applies the ladder setting live. Called by settings *after* the note type
   * has actually been updated, so the pass below never runs against a
   * collection that has no flag fields yet.
   */
  setLadder(enabled: boolean): void {
    this.settings.linguaAnkiLadder = enabled;
    if (enabled) void this.ripen();
  }

  /** Applies the rescue setting without waiting for a track reload. */
  setLeechRescue(enabled: boolean): void {
    this.settings.linguaLeechRescue = enabled;
    if (enabled) this.announceProblemWords();
  }

  /** Applies the auto-pause setting without waiting for a track reload. */
  setAutoPause(enabled: boolean): void {
    this.settings.linguaAutoPause = enabled;
    this.playback?.setAutoPause(enabled);
  }

  /**
   * Binds to the player. Called whenever a track loads, so the audio buffer
   * starts filling as early as possible — it can only capture what has already
   * played.
   */
  attachMedia(video: HTMLVideoElement | null): void {
    if (this.video === video) {
      this.ensureTap();
      return;
    }

    this.captureContextRevision++;
    this.video?.removeEventListener("playing", this.refreshRecordingAudio);
    this.video?.removeEventListener("loadeddata", this.refreshRecordingAudio);
    this.recording?.cancel("Запись отменена: видео сменилось");
    this.tap?.stop();
    this.tap = null;
    // Captured tracks keep the element's audio pipeline alive; release them
    // with the tap rather than leaving one per watched video behind.
    for (const track of this.tapStream?.getTracks() ?? []) {
      track.stop();
    }
    this.tapStream = null;
    this.playback?.detach();
    this.playback = null;
    this.video = video;
    this.drill?.close();
    if (video)
      void this.restoreSourceJump(video).catch((error) =>
        debug.warn("[lingua] source jump", error),
      );
    video?.addEventListener("playing", this.refreshRecordingAudio);
    video?.addEventListener("loadeddata", this.refreshRecordingAudio);
    this.bindHotkey();
    this.ensureRecordingToolbar();

    // Load settings here rather than on the first word click: the audio buffer
    // has to be recording long before the user asks for anything.
    if (!this.settingsLoaded) {
      void this.loadSettings();
    }

    this.ensureTap();
    this.ensurePlayback();
    this.ensureListenFirst();
  }

  /** The translated line currently rendered, used when mining a sentence. */
  setCurrentTranslation(text: string): void {
    this.currentTranslation = text;
  }

  /**
   * Starts the rolling audio capture.
   *
   * Creates the AudioContext when VOT has not: VOT only builds its audio graph
   * once the voice-over player starts, so watching with subtitles alone would
   * otherwise never capture anything. Publishing ours is safe because the
   * player's own `initAudioContext()` is a bare `new AudioContext()` — VOT
   * adopting ours is indistinguishable from it building its own.
   */
  private readonly refreshRecordingAudio = (): void => {
    // captureStream may initially have no audio track while metadata loads.
    // Retry it once playback starts instead of keeping a silent fallback.
    if (
      this.tap &&
      !this.tapStream &&
      !this.recording &&
      !this.video?.paused &&
      !this.tap.hasRecentSignal
    ) {
      this.tap.stop();
      this.tap = null;
    }
    this.ensureTap();
    this.updateRecordingToolbar();
  };

  private ensureTap(): void {
    if (!this.video) return;
    if (
      this.tapStream &&
      !this.tapStream
        .getAudioTracks()
        .some((track) => track.readyState === "live")
    ) {
      this.recording?.cancel(
        "Звуковая дорожка сменилась — начните запись заново",
      );
      this.tap?.stop();
      this.tap = null;
      for (const track of this.tapStream.getTracks()) track.stop();
      this.tapStream = null;
    }
    if (this.tap) return;
    if (!this.settingsLoaded || !this.lines.length) return;

    let audioContext = getSharedAudioContext();

    if (!audioContext) {
      try {
        audioContext = new AudioContext();
        setSharedAudioContext(audioContext);
      } catch (error) {
        debug.warn("[lingua] could not create an AudioContext", error);
        return;
      }
    }

    // Critical: sourcing the element detaches it from the speakers, and the
    // registry's passthrough only carries audio while the context is running.
    // Routing the video through a suspended context would mute it outright, so
    // wait for a running context instead of taking that risk.
    if (audioContext.state !== "running") {
      void audioContext.resume().then(
        () => {
          if (audioContext.state === "running") this.ensureTap();
        },
        () => {
          debug.log("[lingua] audio context still suspended, capture deferred");
        },
      );
      return;
    }

    const source = this.resolveTapSource(audioContext, this.video);
    if (!source) return;

    const tap = new AudioRingTap({
      audioContext,
      sourceNode: source,
      media: this.video,
    });

    if (tap.start()) {
      this.tap = tap;
    }
  }

  /**
   * Picks where the tap reads audio from.
   *
   * `captureStream()` comes first because it has no exclusivity: it hands back
   * an independent copy of what the element is playing, leaves the element
   * connected to the speakers, and cannot collide with whoever already owns
   * the element's `MediaElementAudioSourceNode`. That collision is permanent —
   * `createMediaElementSource` may be called once per element for the lifetime
   * of the page — so relying on it first meant losing audio for good whenever
   * ducking or the audio player got there first.
   *
   * The shared source node stays as a fallback for players that refuse to
   * expose a stream.
   */
  private resolveTapSource(
    audioContext: AudioContext,
    video: HTMLVideoElement,
  ): AudioNode | undefined {
    const capture = video as HTMLVideoElement & {
      captureStream?: () => MediaStream;
      mozCaptureStream?: () => MediaStream;
    };
    const grab = capture.captureStream ?? capture.mozCaptureStream;

    if (typeof grab === "function") {
      try {
        const stream = grab.call(video);
        // Audio tracks only appear once the element actually has audio; an
        // empty stream would make createMediaStreamSource throw.
        if (stream.getAudioTracks().length) {
          this.tapStream = stream;
          debug.log("[lingua] tap reading from captureStream()");
          return audioContext.createMediaStreamSource(stream);
        }
        for (const track of stream.getTracks()) track.stop();
      } catch (error) {
        debug.log("[lingua] captureStream unavailable", error);
      }
    }

    return acquireMediaSource(audioContext, video, "lingua-tap");
  }

  private bindHotkey(): void {
    if (this.hotkeyBound) return;
    this.hotkeyBound = true;

    const heldKeys = new Set<string>();
    document.addEventListener(
      "keydown",
      (event) => {
        // Never steal a key from a page the user is typing into.
        if (event.composedPath().some((target) => isTextEntry(target))) return;
        if (event.isComposing) return;

        // Consume a held stop key even after its first keydown ended recording.
        if (heldKeys.has(event.code)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        if (this.draftDialogOpen) return;

        const action = this.resolveHotkeyAction(event);
        if (!action) return;

        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.repeat) return;
        heldKeys.add(event.code);
        action();
      },
      true,
    );
    document.addEventListener(
      "keyup",
      (event) => {
        if (!heldKeys.delete(event.code)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
    window.addEventListener("blur", () => heldKeys.clear());
  }

  /**
   * Maps a keypress to an action. Playback shortcuts are fixed rather than
   * configurable: four more bindings in settings would cost more than they are
   * worth, and these sit on modifiers the hosts leave alone.
   */
  private resolveHotkeyAction(event: KeyboardEvent): (() => void) | null {
    const recordingAction = recordingHotkey(
      event,
      Boolean(this.recording),
      Boolean(this.video && this.lines.length),
      this.recordingBindings,
    );
    if (recordingAction === "start") return () => this.startRecording();
    if (recordingAction === "stop") return () => this.recording?.stop();
    if (recordingAction === "cancel") return () => this.recording?.cancel();

    const mineBinding = this.settings.linguaMineHotkey;
    if (mineBinding && matchesHotkey(event, mineBinding)) {
      return () => {
        if (!this.recording && !this.recordingSaving)
          void this.mineCurrentLine();
      };
    }

    // A single modifier, and Alt specifically: Ctrl+Shift needs two hands, and
    // Alt+arrow / Alt+D are taken by the browser itself (history, address bar).
    if (!event.altKey || event.ctrlKey || event.shiftKey) return null;

    const playback = this.playback;
    if (!playback) return null;

    switch (event.code) {
      case "KeyR":
        return () => {
          const looping = playback.toggleRepeat();
          this.notifier.send({
            text: looping ? "Повтор реплики включён" : "Повтор выключен",
          });
        };
      // Comma and period, the usual previous/next pair in players. Alt+Z was
      // the obvious choice but NVIDIA's overlay claims it globally, so the
      // browser never receives the key at all.
      case "Comma":
        return () => playback.step(-1);
      case "Period":
        return () => playback.step(1);
      case "KeyC":
        return () => playback.replayCurrent();
      case "KeyG":
        return () => {
          if (playback.replaySlowly()) {
            this.notifier.send({ text: "Медленно, эта реплика" });
          }
        };
      case "KeyH":
        return () => {
          const shadowing = playback.toggleShadowing();
          this.notifier.send({
            text: shadowing
              ? "Шэдоуинг: реплика, затем пауза для повтора вслух"
              : "Шэдоуинг выключен",
          });
        };
      // Q and W step between mining candidates rather than plain lines.
      case "KeyQ":
        return () => this.stepToTarget(-1);
      case "KeyW":
        return () => this.stepToTarget(1);
      // Escape hatch for listen-first: show the line without waiting it out.
      case "KeyV":
        return () => {
          this.listenFirst?.revealCurrent();
        };
      case "KeyL":
        return () => this.openVocabulary();
      case "KeyK":
        return () => this.openSearch();
      case "KeyJ":
        return () => this.openProblemWords();
      // N for "набрать". Alt+D would have been the obvious pick for a dictation
      // drill, but the browser takes it for the address bar.
      case "KeyN":
        return () => this.openReconstruction();
      case "KeyP":
        return () => {
          const enabled = !playback.isAutoPauseEnabled;
          this.setAutoPause(enabled);
          void votStorage.set("linguaAutoPause", enabled);
          this.notifier.send({
            text: enabled ? "Автопауза включена" : "Автопауза выключена",
          });
        };
      default:
        return null;
    }
  }

  private get recordingBindings() {
    return {
      start: this.settings.linguaRecordingStartHotkey,
      stop: this.settings.linguaRecordingStopHotkey,
      cancel: this.settings.linguaRecordingCancelHotkey,
    };
  }

  setRecordingSettings(settings: Partial<LinguaSettings>): void {
    Object.assign(this.settings, settings);
    if (this.profile) {
      for (const key of [
        "linguaDualSubtitles",
        "linguaListenFirst",
        "linguaAutoPause",
      ] as const) {
        if (settings[key] !== undefined) {
          this.profile.preferences ??= {};
          this.profile.preferences[key] = settings[key];
        }
      }
      if (settings.linguaNativeLanguage)
        this.profile.nativeLanguage = settings.linguaNativeLanguage;
      void votStorage
        .setRaw(siteProfileKey(location.hostname), this.profile)
        .catch((error) => this.showRecordingStatus(String(error)));
    }
    if (settings.linguaNativeLanguage)
      this.nativeLanguage = settings.linguaNativeLanguage;
    this.ensureDualSubtitles();
    this.listenFirst?.setEnabled(this.settings.linguaListenFirst);
    this.playback?.setAutoPause(this.settings.linguaAutoPause);
    if (Object.keys(settings).some((key) => key.startsWith("linguaAi")))
      this.rebuildDictionary();
    if (Object.keys(settings).some((key) => key.startsWith("linguaAnki"))) {
      this.anki = this.settings.linguaAnkiEnabled
        ? new AnkiService({
            url: this.settings.linguaAnkiUrl,
            apiKey: this.settings.linguaAnkiApiKey,
            deckName: this.settings.linguaAnkiDeck,
            mergeContexts: this.settings.linguaAnkiMergeContexts,
          })
        : null;
      this.ankiRecordingStatus = "Anki: ещё не проверен";
      this.ankiProbeAt = 0;
    }
    this.updateRecordingToolbar();
  }

  private ensureRecordingToolbar(): void {
    if (!this.recordingAnchor) {
      this.studyToolbar?.dispose();
      this.studyToolbar = null;
      clearInterval(this.recordingToolbarTimer);
      this.recordingToolbarTimer = undefined;
      this.recordingToolbar?.dispose();
      this.recordingToolbar = null;
      return;
    }
    if (!this.studyToolbar) {
      this.studyToolbar = createStudyToolbar(this.recordingAnchor, {
        mode: (mode) => {
          void this.applyStudyMode(mode).catch((error) =>
            this.showRecordingStatus(String(error)),
          );
        },
        replay: () => this.playback?.replayCurrent(),
        practice: () => this.openReconstruction(),
        translate: () => {
          void this.showCurrentTranslation().catch((error) =>
            this.showRecordingStatus(String(error)),
          );
        },
        capture: () => void this.mineCurrentLine(),
        drafts: () => this.openRecordingDrafts(),
        ask: () => this.askAi(),
        setup: () => this.openStudySettings(),
        ruleNote: () => this.openObsidianRule(),
        phraseLink: () => void this.copyPhraseLink(),
        subtitleFile: typeof IS_EXTENSION !== "undefined" && IS_EXTENSION
          ? () => {
              if (!this.video || !this.track?.subtitles.length) return null;
              const name = (this.video.title || document.title || "VOT Lingua")
                .replace(/[<>:"/\\|?*]/gu, "_")
                .slice(0, 120);
              return { name: name + ".srt", text: serializeSrt(this.track) };
            }
          : undefined,
      });
    }
    if (!this.recordingToolbar) {
      this.recordingToolbar = createRecordingToolbar(this.recordingAnchor, {
        start: () => this.startRecording(),
        stop: () => this.recording?.stop(),
        cancel: () => this.recording?.cancel(),
        drafts: () => this.openRecordingDrafts(),
        checkAnki: () => void this.checkRecordingAnki(),
        fromCueStart: (value) => {
          void votStorage
            .set("linguaRecordingFromCueStart", value)
            .then(() => {
              this.setRecordingSettings({ linguaRecordingFromCueStart: value });
            })
            .catch(() =>
              this.showRecordingStatus(
                "Не удалось сохранить настройку начала записи",
              ),
            );
        },
      });
      this.recordingToolbarTimer = setInterval(() => {
        if (this.video && !this.video.paused) this.ensureTap();
        this.updateRecordingToolbar();
        if (
          this.settingsLoaded &&
          this.anki &&
          Date.now() - this.ankiProbeAt > 30_000
        )
          void this.checkRecordingAnki();
      }, 1000);
    }
    this.updateRecordingToolbar();
  }

  private updateRecordingToolbar(): void {
    if (
      this.settingsLoaded &&
      this.recordingAnchor &&
      this.lines.length &&
      !this.firstRunChecked
    ) {
      this.firstRunChecked = true;
      void votStorage
        .getRaw("lingua-onboarding-v1")
        .then((done) => {
          if (!done && !this.draftDialogOpen && !this.chatOpen)
            this.openStudySettings(true);
        })
        .catch((error) => debug.warn("[lingua] onboarding", error));
    }
    this.studyToolbar?.update(
      this.profile?.mode ?? "",
      Boolean(this.video && this.lines.length),
      this.captureBusy || this.draftDialogOpen || Boolean(this.recording),
      this.settings.linguaMineHotkey,
      Boolean(this.trackVideoId && this.trackVideoId === youtubeVideoId(location.href)),
    );
    const soundReady =
      this.tap?.isRunning &&
      this.tap.hasRecentSignal &&
      (!this.tapStream ||
        this.tapStream
          .getAudioTracks()
          .some((track) => track.readyState === "live")) &&
      getSharedAudioContext()?.state === "running";
    const status = this.recording
      ? "● Идёт запись"
      : this.recordingSaving
        ? "Готовлю предпросмотр…"
        : !this.lines.length
          ? "Нет субтитров — загрузите дорожку"
          : !soundReady
            ? "Звук не готов — нажмите «Запись» для подключения"
            : this.tap.bufferedSeconds < 0.3
              ? "Звук прогревается — запустите видео"
              : "Готово к записи";
    this.recordingToolbar?.update({
      status,
      anki: this.anki
        ? this.ankiRecordingStatus
        : "Anki выключен — доступны локальные черновики",
      recording: Boolean(this.recording),
      busy:
        this.recordingStarting || this.recordingSaving || this.draftDialogOpen,
      canRecord: Boolean(
        this.video && this.lines.length && this.settingsLoaded,
      ),
      fromCueStart: this.settings.linguaRecordingFromCueStart,
      bindings: this.recordingBindings,
    });
  }

  private async checkRecordingAnki(): Promise<void> {
    if (this.ankiProbePending || !this.anki) return;
    const anki = this.anki;
    this.ankiProbePending = true;
    this.ankiProbeAt = Date.now();
    this.ankiRecordingStatus = "Anki: проверяю подключение…";
    this.updateRecordingToolbar();
    try {
      const version = await new AnkiConnectClient({
        url: this.settings.linguaAnkiUrl,
        apiKey: this.settings.linguaAnkiApiKey,
        timeoutMs: 2500,
      }).invoke("version");
      if (this.anki === anki)
        this.ankiRecordingStatus =
          version >= 6
            ? `Anki подключён · проверено ${new Date().toLocaleTimeString()}`
            : "AnkiConnect устарел — обновите дополнение";
    } catch {
      if (this.anki === anki)
        this.ankiRecordingStatus =
          "Anki не подключён — запись останется в черновиках";
    } finally {
      this.ankiProbePending = false;
      this.updateRecordingToolbar();
    }
  }

  openRecordingDrafts(): void {
    if (this.draftDialogOpen || this.recording || this.recordingSaving) return;
    this.video?.pause();
    this.draftDialogOpen = true;
    openRecordingDraftList({
      store: this.recordingDrafts,
      send: (draft) => this.addRecordingDraft(draft),
      onSelect: (draft) => this.previewCapture(draft),
      openSource: (draft) => this.openCaptureSource(draft),
      onClose: () => {
        this.draftDialogOpen = false;
        this.updateRecordingToolbar();
      },
    });
    this.updateRecordingToolbar();
  }

  private async addRecordingDraft(draft: RecordingDraft) {
    if (!this.anki)
      return {
        status: "failed" as const,
        reason: "Включите синхронизацию с Anki в настройках",
      };
    const outcome = await this.anki.add(
      draft.textOnly && !draft.capture.audio
        ? draft.capture
        : trimDraftCapture(draft),
    );
    if (outcome.status === "added" || outcome.status === "merged") {
      this.ankiRecordingStatus = "Anki подключён";
    }
    return outcome;
  }

  private async rerecordDraft(
    selected: RecordingDraft,
    capture: LinguaCapture = trimDraftCapture(selected),
  ): Promise<RecordingDraft> {
    const video = this.video;
    if (!video) throw new Error("Откройте исходное видео для записи звука");
    const isDraftVideo = () =>
      this.video === video &&
      extractVideoId(location.href) === capture.source.videoId &&
      location.hostname === capture.source.host;

    const { startMs, endMs } = capture.source;
    if (!isDraftVideo())
      throw new Error("Откройте исходное видео для повторной записи");
    if (endMs - startMs > 120000)
      throw new Error("Записывайте фрагменты не длиннее 120 секунд");
    this.playback?.detach();
    this.playback = null;
    const previousRate = video.playbackRate;
    try {
      return await withPausedVideoFrame(video, startMs, async () => {
        this.ensureTap();
        const context = getSharedAudioContext();
        if (context?.state !== "running") await context?.resume();
        this.ensureTap();
        const tap = this.tap;
        if (!tap?.isRunning) throw new Error(this.describeAudioGap());
        video.playbackRate = 1;
        await video.play();
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            clearInterval(tick);
            clearTimeout(timeout);
          };
          const fail = (message: string) => {
            cleanup();
            reject(new Error(message));
          };
          const timeout = setTimeout(
            () => fail("Видео не проигралось — прежний звук сохранён"),
            endMs - startMs + 10000,
          );
          const tick = setInterval(() => {
            if (!isDraftVideo() || video.seeking)
              return fail("Видео изменилось — повторите запись");
            if (video.currentTime * 1000 >= endMs - 20) {
              cleanup();
              resolve();
            } else if (video.paused || video.ended)
              fail("Видео остановилось раньше конца реплики");
          }, 20);
        });
        const clip = tap.extract(startMs, endMs, 0, 0);
        if (
          !clip ||
          clip.startMs > startMs + 100 ||
          clip.endMs < endMs - 100 ||
          assessAudio(clip.samples).state === "silent"
        )
          throw new Error(
            "Звук не захвачен полностью — прежняя запись сохранена",
          );
        const audio = await blobToLinguaMedia(
          buildClipWav(clip.samples, clip.sampleRate),
          buildMediaFilename(capture.source.videoId, startMs, "wav"),
        );
        const decoded = readClipWav(audio);
        const durationMs = (decoded.samples.length / decoded.sampleRate) * 1000;
        return {
          ...selected,
          durationMs,
          trimStartMs: 0,
          trimEndMs: durationMs,
          quietAudioAccepted: false,
          capture: {
            ...capture,
            audio,
            source: {
              ...capture.source,
              startMs: clip.startMs,
              endMs: clip.endMs,
            },
          },
        };
      });
    } finally {
      video.pause();
      video.playbackRate = previousRate;
      this.ensurePlayback();
    }
  }

  private openDraft(draft: RecordingDraft): void {
    this.draftDialogOpen = true;
    const video = this.video;
    const isDraftVideo = () =>
      this.video === video &&
      location.hostname === draft.capture.source.host &&
      extractVideoId(location.href) === draft.capture.source.videoId;
    const frameEndMs =
      video && Number.isFinite(video.duration) && video.duration > 0
        ? video.duration * 1000
        : draft.capture.source.endMs;
    openRecordingDraft({
      draft,
      store: this.recordingDrafts,
      checkDuplicate: async (selected) => {
        if (!this.anki) throw new Error("Anki выключен");
        return this.anki.checkDuplicate(selected.capture);
      },
      rerecord:
        video && isDraftVideo()
          ? (selected) => this.rerecordDraft(selected)
          : undefined,
      framePicker:
        video && isDraftVideo()
          ? {
              endMs: frameEndMs,
              capture: async (timeMs) => {
                if (!isDraftVideo())
                  throw new Error(
                    "Откройте исходное видео, чтобы заменить кадр",
                  );
                const picture = await withPausedVideoFrame(
                  video,
                  timeMs,
                  () => {
                    if (!isDraftVideo())
                      throw new Error("Видео сменилось — кадр не обновлён");
                    return captureFrame(video, {
                      videoId: draft.capture.source.videoId,
                      startMs: timeMs,
                    });
                  },
                );
                if (!isDraftVideo())
                  throw new Error("Видео сменилось — кадр не обновлён");
                if (!picture)
                  throw new Error(
                    "Не удалось снять кадр. Видео может запрещать захват изображения; прежний скрин сохранён.",
                  );
                return picture;
              },
            }
          : undefined,
      send: (selected) =>
        this.recordingDrafts.send(selected, (snapshot) =>
          this.addRecordingDraft(snapshot),
        ),
      translate: async (text) => {
        const result = await translateLine(
          text,
          draft.capture.source.language,
          draft.capture.source.translationLanguage || this.nativeLanguage,
        );
        if (result.status !== "ok")
          throw new Error(
            `Перевод недоступен: ${result.reason}. Можно вписать вручную или попробовать снова.`,
          );
        return result.text;
      },
      onChanged: () => this.updateRecordingToolbar(),
      onClose: () => {
        this.draftDialogOpen = false;
        this.updateRecordingToolbar();
      },
    });
    this.updateRecordingToolbar();
  }

  private showRecordingStatus(text: string, persistent = false): void {
    clearTimeout(this.recordingStatusTimer);
    const parent = document.fullscreenElement ?? document.body;
    if (!this.recordingStatus) {
      const mount = createShadowMount({
        parent: parent as HTMLElement,
        hostStyles: {
          position: "fixed",
          inset: "0",
          "pointer-events": "none",
          "z-index": "2147483647",
        },
      });
      this.recordingStatusHost = mount.host;
      this.recordingStatus = document.createElement("div");
      this.recordingStatus.className = "vot-lingua-recording-status";
      this.recordingStatus.setAttribute("role", "status");
      mount.root.append(this.recordingStatus);
    }
    if (
      this.recordingStatusHost &&
      this.recordingStatusHost.parentElement !== parent
    ) {
      parent.append(this.recordingStatusHost);
    }
    if (this.recordingStatus.textContent !== text) {
      this.recordingStatus.textContent = text;
    }
    if (!persistent) {
      this.recordingStatusTimer = setTimeout(() => {
        this.recordingStatusHost?.remove();
        this.recordingStatusHost = null;
        this.recordingStatus = null;
      }, 6000);
    }
  }

  private startRecording(): void {
    if (
      this.recordingStarting ||
      this.recording ||
      this.recordingSaving ||
      this.draftDialogOpen
    )
      return;
    const video = this.video;
    if (!video || !this.settingsLoaded || !this.lines.length) return;
    this.recordingStarting = true;
    this.ensureTap();
    const context = getSharedAudioContext();
    const ready =
      context && context.state !== "running"
        ? context.resume()
        : Promise.resolve();
    this.updateRecordingToolbar();
    void ready
      .then(() => {
        if (this.video === video && !this.draftDialogOpen)
          this.beginRecording();
      })
      .catch(() => {
        this.showRecordingStatus(
          "Браузер не разрешил захват звука. Запустите видео и нажмите «Запись» ещё раз",
        );
      })
      .finally(() => {
        this.recordingStarting = false;
        this.updateRecordingToolbar();
      });
  }

  private beginRecording(): void {
    if (this.recording) return;
    if (this.recordingSaving) {
      this.showRecordingStatus("Готовлю предыдущую запись…", true);
      return;
    }
    const video = this.video;
    if (!video || !this.lines.length || this.draftDialogOpen) return;
    if (video.seeking || video.ended) {
      this.showRecordingStatus(
        "Выберите начало фрагмента и дождитесь загрузки видео",
      );
      return;
    }
    this.ensureTap();
    const tap = this.tap;
    if (!tap?.isRunning || getSharedAudioContext()?.state !== "running") {
      this.showRecordingStatus(
        `Захват звука ещё не готов: ${this.describeAudioGap()}. Нажмите ${formatRecordingBinding(this.recordingBindings.start)} ещё раз`,
      );
      return;
    }

    const lines = this.lines;
    let recordingStartMs = video.currentTime * 1000;
    if (this.settings.linguaRecordingFromCueStart) {
      const indices = findActiveSubtitleLineIndices(
        recordingStartMs,
        lines,
        this.maxCueDurationMs || Number.POSITIVE_INFINITY,
      );
      const line = lines[indices[0]];
      if (!line) {
        this.showRecordingStatus(
          "Сейчас нет реплики — отключите захват с начала строки или выберите нужное место",
        );
        return;
      }
      if (recordingStartMs - line.startMs > 150) {
        const beginning = tap.extract(line.startMs, recordingStartMs, 0, 0);
        if (!beginning || beginning.startMs > line.startMs + 100) {
          this.showRecordingStatus(
            "Начала реплики уже нет в буфере. Перемотайте к её началу и дайте ей прозвучать",
          );
          return;
        }
      }
      recordingStartMs = line.startMs;
    }
    const source = {
      title: document.title,
      url: location.href,
      host: location.hostname,
      videoId: extractVideoId(location.href),
      language: this.sourceLanguage,
      translationLanguage: this.nativeLanguage,
    };
    const pictureTimeMs = video.currentTime * 1000;
    const picture = captureFrame(video, {
      videoId: source.videoId,
      startMs: pictureTimeMs,
    }).catch(() => null);
    // Cue loops and automatic pauses would otherwise interrupt a manual range.
    this.playback?.detach();
    this.playback = null;
    const recording = new ManualRecording(
      video,
      (startMs, endMs) => {
        this.recording = null;
        this.ensurePlayback();
        const sentence = recordingSentence(lines, startMs, endMs);
        const clip = tap.extract(startMs, endMs, 0, 0);
        if (
          endMs - startMs < 300 ||
          !sentence ||
          !clip ||
          !clip.samples.some((sample) => Math.abs(sample) > 0.00001) ||
          clip.startMs > startMs + 100
        ) {
          this.showRecordingStatus(
            endMs - startMs < 300
              ? "Запись слишком короткая — попробуйте ещё раз"
              : !sentence
                ? "В этом фрагменте нет текста субтитров — карточка не создана"
                : "Звук фрагмента недоступен — попробуйте записать ещё раз",
          );
          return;
        }
        this.recordingSaving = true;
        this.showRecordingStatus("Готовлю предпросмотр…", true);
        void (async () => {
          const audio = await blobToLinguaMedia(
            buildClipWav(clip.samples, clip.sampleRate),
            buildMediaFilename(source.videoId, startMs, "wav"),
          );
          const encoded = readClipWav(audio);
          const durationMs =
            (encoded.samples.length / encoded.sampleRate) * 1000;
          const draft: RecordingDraft = {
            id: crypto.randomUUID(),
            durationMs,
            trimStartMs: 0,
            trimEndMs: durationMs,
            capture: {
              kind: "sentence",
              word: "",
              wordKey: sentence,
              wordTranslation: "",
              sentence,
              sentenceTranslation: "",
              wordStart: -1,
              wordEnd: -1,
              contexts: [],
              audio,
              picture: (await picture) ?? undefined,
              pictureTimeMs,
              source: { ...source, startMs, endMs },
              createdAt: Date.now(),
            },
          };
          // Open even on quota failure: the preview retains audio in memory and
          // offers downloading the draft rather than silently losing the take.
          try {
            await this.recordingDrafts.save(draft);
            this.showRecordingStatus("Запись сохранена в черновиках");
          } catch {
            this.showRecordingStatus(
              "Черновик пока только в памяти — сохраните или скачайте его в окне предпросмотра",
            );
          }
          this.openDraft(draft);
        })()
          .catch((error) => {
            debug.warn("[lingua] preparing recording failed", error);
            this.showRecordingStatus(
              "Не удалось подготовить запись для предпросмотра",
            );
          })
          .finally(() => {
            this.recordingSaving = false;
            this.updateRecordingToolbar();
          });
      },
      (reason) => {
        this.recording = null;
        this.ensurePlayback();
        this.showRecordingStatus(reason);
      },
      (seconds) =>
        this.showRecordingStatus(
          `● Запись ${Math.floor(seconds)} с · ${formatRecordingBinding(this.recordingBindings.stop)} — предпросмотр · ${formatRecordingBinding(this.recordingBindings.cancel)} — отменить`,
          true,
        ),
      recordingStartMs,
    );
    this.recording = recording;
    this.updateRecordingToolbar();
    this.showRecordingStatus(
      `● Запись · ${formatRecordingBinding(this.recordingBindings.stop)} — предпросмотр · ${formatRecordingBinding(this.recordingBindings.cancel)} — отменить`,
      true,
    );
    if (video.paused) {
      void video
        .play()
        .catch(() =>
          recording.cancel("Не удалось запустить видео — запись отменена"),
        );
    }
  }

  /**
   * Refuses a silent capture once, and lets the next press through.
   *
   * A confirmation dialog would be wrong here: the hotkey exists so that mining
   * costs one keystroke in the middle of watching, and a modal over the video
   * costs more than the card is worth. A second press inside a few seconds is
   * the same gesture saying "yes, anyway" — and the first press has by then
   * told you exactly what is missing and why.
   */
  private confirmSilentMining(
    lineIndex: number,
    line: SubtitleLine,
    timeMs: number,
  ): boolean {
    const gap = this.audioGapBeforeMining(line, timeMs);

    if (!gap) {
      this.silentMineLineIndex = -1;
      return true;
    }

    const armed =
      this.silentMineLineIndex === lineIndex &&
      Date.now() - this.silentMineArmedAt < SILENT_MINE_CONFIRM_MS;

    if (armed) {
      this.silentMineLineIndex = -1;
      return true;
    }

    this.silentMineLineIndex = lineIndex;
    this.silentMineArmedAt = Date.now();
    this.notifier.send({
      text: `Звука не будет: ${gap}. Нажмите ещё раз, чтобы добыть без него`,
    });

    return false;
  }

  /**
   * Whether the line's audio is already out of reach, decided before the work
   * starts rather than after it.
   *
   * The ring buffer holds only the recent past, so a line that began before the
   * buffer did can never be cut out of it — waiting for the cue to end would
   * not help, it would just waste the wait.
   */
  private audioGapBeforeMining(line: SubtitleLine, timeMs: number): string {
    if (!this.tap?.isRunning) return this.describeAudioGap();

    const neededSeconds = (timeMs - line.startMs) / 1000;
    if (neededSeconds > this.tap.bufferedSeconds) {
      return `реплика началась раньше захвата, в буфере только ${Math.round(
        this.tap.bufferedSeconds,
      )} с`;
    }

    return "";
  }

  /** Captures the line playing right now as a sentence card. */
  async mineCurrentLine(): Promise<void> {
    if (this.captureBusy || this.draftDialogOpen || this.recording) return;
    this.captureBusy = true;
    this.updateRecordingToolbar();
    try {
      await this.captureCurrentLine();
    } catch (error) {
      this.showRecordingStatus(
        "Не удалось сохранить карточку: " +
          (error instanceof Error ? error.message : String(error)),
      );
    } finally {
      this.captureBusy = false;
      this.updateRecordingToolbar();
    }
  }

  private async captureCurrentLine(): Promise<void> {
    const video = this.video;
    if (!video || !this.lines.length) {
      this.notifier.send({ text: "Нет субтитров для захвата" });
      return;
    }

    // Late start still helps the next card even though this one loses audio.
    this.ensureTap();

    const timeMs = Math.max(0, video.currentTime * 1000);
    const lineIndex = captureCueIndex(this.lines, timeMs);
    if (lineIndex < 0) {
      this.notifier.send({ text: "На этом месте нет реплики" });
      return;
    }

    const line = this.lines[lineIndex];
    const endMs = line.startMs + Math.max(0, line.durationMs);
    const videoId = extractVideoId(location.href);
    const source = {
      title: document.title,
      url: location.href,
      host: location.hostname,
      videoId,
      startMs: line.startMs,
      endMs,
      language: this.sourceLanguage,
      translationLanguage: this.nativeLanguage,
    };
    const tap = this.tap;
    const revision = this.captureContextRevision;
    const mediaSrc = video.currentSrc;
    const pageKey = sourceJumpKey(source.url);
    const isCurrent = () =>
      this.captureContextRevision === revision &&
      this.video === video &&
      video.currentSrc === mediaSrc &&
      this.nativeLanguage === source.translationLanguage &&
      sourceJumpKey(location.href) === pageKey;

    const cancelIfStale = () => {
      if (isCurrent()) return false;
      this.showRecordingStatus("Захват отменён: видео или субтитры сменились");
      return true;
    };

    // Asked before any work is done, not reported after it. A silent card is
    // the single most common disappointment here, and the moment to find out is
    // while the line is still on screen and can simply be replayed.
    if (!this.confirmSilentMining(lineIndex, line, timeMs)) return;

    // Grabbed before the wait below: by the time the cue ends the shot has
    // often changed, and the frame should show what was on screen when you
    // decided this line was worth keeping.
    const picture = await captureFrame(video, {
      videoId,
      startMs: line.startMs,
    });
    if (cancelIfStale()) return;

    const translationTask = this.resolveLineTranslation(lineIndex, line).catch(
      (error) => ({ text: "", failure: String(error) }),
    );

    // The hotkey is usually pressed mid-sentence, while the rest of the line is
    // still in the future and therefore not in the buffer yet. Waiting it out
    // is the difference between a whole sentence and a clipped fragment.
    if (tap) {
      await this.waitForCueEnd(video, endMs, isCurrent);
      if (cancelIfStale()) return;
    }

    const clip =
      tap?.extract(line.startMs, endMs, 400, 400) ??
      tap?.extract(line.startMs, endMs, 0, 0);
    const audio = clip
      ? await blobToLinguaMedia(
          buildClipWav(clip.samples, clip.sampleRate),
          buildMediaFilename(videoId, line.startMs, "wav"),
        )
      : undefined;
    if (cancelIfStale()) return;

    const capture: LinguaCapture = {
      kind: "sentence",
      word: "",
      // Sentence cards are keyed by the line itself, so the same line mined
      // twice is a duplicate while a different line is a new card.
      wordKey: line.text.trim(),
      wordTranslation: "",
      sentence: line.text,
      sentenceTranslation: "",
      wordStart: -1,
      wordEnd: -1,
      contexts: [],
      audio,
      picture: picture ?? undefined,
      source,
      createdAt: Date.now(),
    };

    if (audio && clip) {
      capture.source.startMs = clip.startMs;
      capture.source.endMs = clip.endMs;
    }
    await this.queueCapture(
      capture,
      translationTask,
      { startMs: line.startMs, endMs },
      isCurrent,
    );
  }

  decorate(options: DecorateOptions): void {
    if (!this.settingsLoaded) {
      void this.loadSettings();
    }

    this.pending?.abort();
    const controller = new AbortController();
    this.pending = controller;

    const contexts = findContexts(this.index, options.word, {
      limit: Math.max(1, this.settings.linguaContextLimit),
      includeVariants: true,
    });

    const hasAi = Boolean(this.dictionary);
    const hasAnki = Boolean(this.anki);
    // Saving a word and asking a question also work before connections are configured.

    // Holds the entry once it arrives, so the Anki button always mines the
    // latest state rather than a value captured when the card was built.
    const entryRef: { current: DictionaryEntry | null } = { current: null };

    const card = createWordCard({
      onAsk: () =>
        this.askAi(options.sentence, options.word, options.wordStart),
      onExplain: () => void this.explain(card, options, controller.signal),
      onAddToAnki: () => void this.mine(card, options, entryRef.current),
      onSeek: (startMs) => options.seek?.(startMs),
    });

    options.container.append(card.root);
    card.root.hidden = false;

    // Contexts need no model and no network: they come from the index that was
    // built when the track loaded, so they appear with the tooltip itself.
    if (contexts.length) {
      card.root.hidden = false;
      card.setContexts(contexts);
    }

    // Grammar needs neither the model nor the network: the rule table answers
    // straight away, so the chips are up with the tooltip itself.
    card.setGrammar(
      detectGrammar(options.sentence, this.sourceLanguage || "en"),
    );

    if (!hasAnki) {
      card.setAnkiState("idle");
    }

    if (!hasAi) {
      options.refresh();
      return;
    }

    card.setStatus("loading");
    options.refresh();

    void this.lookup(card, options, controller, entryRef);
  }

  private async lookup(
    card: ReturnType<typeof createWordCard>,
    options: DecorateOptions,
    controller: AbortController,
    entryRef: { current: DictionaryEntry | null },
  ): Promise<void> {
    if (!this.dictionary) return;

    try {
      const entry = await this.dictionary.lookup(
        {
          word: options.word,
          wordStart: options.wordStart,
          exactSelection: options.exactSelection,
          sentence: options.sentence,
          sourceLang: this.sourceLanguage || "en",
          targetLang: this.nativeLanguage,
        },
        controller.signal,
      );

      if (controller.signal.aborted) return;

      entryRef.current = entry;
      card.setStatus("ready");
      card.setEntry(entry);
      options.refresh();
    } catch (error) {
      if (controller.signal.aborted) return;
      card.setStatus("error", describeAiFailure(error));
      options.refresh();
    }
  }

  private async explain(
    card: ReturnType<typeof createWordCard>,
    options: DecorateOptions,
    signal: AbortSignal,
  ): Promise<void> {
    if (!this.dictionary) return;

    card.setStatus("loading");
    options.refresh();

    try {
      const text = await this.dictionary.explain(
        {
          word: options.word,
          wordStart: options.wordStart,
          exactSelection: options.exactSelection,
          sentence: options.sentence,
          sourceLang: this.sourceLanguage || "en",
          targetLang: this.nativeLanguage,
        },
        signal,
      );

      if (signal.aborted) return;
      card.setStatus("ready");
      card.setExplanation(text);
      options.refresh();
    } catch (error) {
      if (signal.aborted) return;
      card.setStatus("error", describeAiFailure(error));
      options.refresh();
    }
  }

  private async mine(
    card: ReturnType<typeof createWordCard>,
    options: DecorateOptions,
    entry: DictionaryEntry | null,
  ): Promise<void> {
    if (this.captureBusy || this.draftDialogOpen) return;

    // A capital letter in the middle of a sentence is usually a name, and a
    // deck full of the cast of one video costs exactly as much to review as a
    // useful one. Asked, never refused: "iPhone" and "Chrome" are names someone
    // may genuinely want.
    const unit = entry?.unit ?? options.word;
    const unitStart = entry?.unitStart ?? options.wordStart ?? -1;

    if (
      this.properNounAsked !== unit &&
      isLikelyProperNoun(
        unit,
        options.sentence,
        unitStart,
        this.sourceLanguage || "en",
      )
    ) {
      this.properNounAsked = unit;
      card.setAnkiState("confirm", "Похоже на имя собственное — всё равно?");
      options.refresh();
      return;
    }

    this.properNounAsked = "";
    card.setAnkiState("busy");

    this.captureBusy = true;
    try {
      const capture = await this.buildCapture(options, entry);
      await this.queueCapture(capture);
      card.setAnkiState("idle", "В очереди");
    } catch (error) {
      card.setAnkiState(
        "error",
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      this.captureBusy = false;
    }

    options.refresh();
  }

  /**
   * Translation of one specific line.
   *
   * Never the tooltip's last translation: that field only fills when a word is
   * clicked, so mining a different line quietly shipped the previous line's
   * translation onto the card — an English sentence paired with the Russian of
   * something said minutes earlier.
   */
  private async resolveLineTranslation(
    index: number,
    line: SubtitleLine,
    retry = false,
  ): Promise<{ text: string; failure: string }> {
    const stored = this.lineTranslations?.get(index);
    if (stored) return { text: stored, failure: "" };

    const result = await translateLine(
      line.text,
      this.sourceLanguage,
      this.nativeLanguage,
      retry,
    );

    if (result.status === "ok") return { text: result.text, failure: "" };

    // An empty field and a named reason, never the English sentence dressed up
    // as its own translation: the card still carries the audio and the frame,
    // and the user finds out now rather than on a review months from here.
    debug.warn("[lingua] failed to translate mined line", result.reason);
    return { text: "", failure: result.reason };
  }

  /**
   * Names the exact reason a clip could not be cut.
   *
   * Five very different failures used to collapse into one "no audio" message:
   * the graph never started, the context is suspended, the element was claimed
   * by another context, nothing is flowing through the tap, or the line simply
   * played before capture began. Each has its own fix, and a message that does
   * not distinguish them costs more than no message at all.
   */
  private describeAudioGap(): string {
    if (!this.video) return "нет видеоэлемента";

    const audioContext = getSharedAudioContext();
    if (!audioContext) return "аудиоконтекст не создан";
    if (audioContext.state !== "running") {
      return `аудиоконтекст в состоянии «${audioContext.state}»`;
    }

    if (!this.tap) {
      return hasSharedMediaSource(this.video)
        ? "поток недоступен, а источник занят другим контекстом"
        : "не удалось подключиться к звуку видео";
    }

    if (this.tapStream && !this.tapStream.getAudioTracks().length) {
      return "в захваченном потоке нет звуковой дорожки";
    }

    if (!this.tap.isRunning) return "захват остановлен";

    const buffered = this.tap.bufferedSeconds;
    if (buffered < 0.5) {
      return "буфер пуст — звук не проходит через граф";
    }

    return `в буфере ${Math.round(buffered)} с, но этой реплики в нём нет`;
  }

  /**
   * Holds until the cue has finished playing, so the whole line is in the ring
   * buffer before it is cut.
   *
   * Gives up when the video is paused or when the wait runs long: a truncated
   * clip is still better than a card that never gets made, and a pause means
   * the rest of the line is not coming on its own.
   */
  private waitForCueEnd(
    video: HTMLVideoElement,
    endMs: number,
    isCurrent: () => boolean,
  ): Promise<void> {
    // A little past the trailing padding, so the tail is already buffered.
    const targetMs = endMs + 400;
    const remainingMs = targetMs - video.currentTime * 1000;
    if (remainingMs <= 0) return Promise.resolve();

    this.notifier.send({ text: "Дослушиваю реплику…" });

    return new Promise((resolve) => {
      const rate = Math.max(0.25, video.playbackRate || 1);
      const deadline = performance.now() + remainingMs / rate + 1500;

      const tick = () => {
        if (
          !isCurrent() ||
          video.currentTime * 1000 >= targetMs ||
          video.paused ||
          performance.now() > deadline
        ) {
          resolve();
          return;
        }
        requestAnimationFrame(tick);
      };

      requestAnimationFrame(tick);
    });
  }

  private async buildCapture(
    options: DecorateOptions,
    entry: DictionaryEntry | null,
  ): Promise<LinguaCapture> {
    const unit = entry?.unit ?? options.word;
    const unitStart = entry?.unitStart ?? options.wordStart ?? 0;
    const unitEnd = entry?.unitEnd ?? unitStart + options.word.length;

    // Keyed by lemma when the model supplied one, so "running" and "runs" land
    // on the same note instead of breeding near-duplicates.
    const wordKey = toWordKey(entry?.lemma || unit);

    const videoId = extractVideoId(location.href);
    const timeMs = options.video
      ? Math.max(0, options.video.currentTime * 1000)
      : 0;
    const matches = this.lines.filter((line) => line.text === options.sentence);
    const cue =
      matches.sort(
        (a, b) => Math.abs(a.startMs - timeMs) - Math.abs(b.startMs - timeMs),
      )[0] ?? this.lines[captureCueIndex(this.lines, timeMs)];
    const startMs = cue?.startMs ?? timeMs;
    const endMs = cue ? cue.startMs + cue.durationMs : timeMs;
    const clip = this.tap?.extract(startMs, endMs, 0, 0);
    const audio =
      clip && clip.startMs <= startMs + 100 && clip.endMs >= endMs - 100
        ? await blobToLinguaMedia(
            buildClipWav(clip.samples, clip.sampleRate),
            buildMediaFilename(videoId, startMs, "wav"),
          )
        : undefined;

    const picture = options.video
      ? await captureFrame(options.video, { videoId, startMs })
      : undefined;

    return {
      kind: "word",
      word: unit,
      wordKey,
      wordTranslation: entry?.translation ?? options.wordTranslation ?? "",
      sentence: options.sentence,
      sentenceTranslation: options.sentenceTranslation,
      wordStart: unitStart,
      wordEnd: unitEnd,
      contexts: findContexts(this.index, options.word, {
        limit: Math.max(1, this.settings.linguaContextLimit),
        includeVariants: false,
      }),
      audio,
      picture: picture ?? undefined,
      source: {
        title: document.title,
        url: location.href,
        host: location.hostname,
        videoId,
        startMs,
        endMs,
        language: this.sourceLanguage,
        translationLanguage: this.nativeLanguage,
      },
      createdAt: Date.now(),
    };
  }
}

function describeAiFailure(error: unknown): string {
  if (!(error instanceof LocalAiError)) {
    return "Не удалось разобрать слово";
  }

  switch (error.kind) {
    case "unreachable":
      return "Локальная модель недоступна";
    case "no-model":
      return "На сервере нет чат-модели";
    case "load-failed":
      // The single most common cause, and not guessable from the raw error.
      return "Модель не загрузилась — уменьшите Context Length";
    default:
      return "Модель ответила неожиданно";
  }
}

/**
 * Matches a binding written as "ctrl+shift+KeyS".
 *
 * The final part is a `KeyboardEvent.code`, not `key`: codes are layout
 * independent, so the shortcut keeps working on a Cyrillic layout where `key`
 * would be "ы".
 */
function matchesHotkey(event: KeyboardEvent, binding: string): boolean {
  const parts = binding.split("+").map((part) => part.trim().toLowerCase());
  const code = parts.pop();
  if (!code) return false;

  // Match on `code` first, but fall back to the printed character: the field
  // used to demand names like "KeyS", so a binding typed as "alt+`" would match
  // nothing at all and fail silently.
  const matchesKey =
    event.code.toLowerCase() === code || event.key.toLowerCase() === code;
  if (!matchesKey) return false;

  if (parts.includes("ctrl") !== event.ctrlKey) return false;
  if (parts.includes("shift") !== event.shiftKey) return false;
  if (parts.includes("alt") !== event.altKey) return false;

  return true;
}

/** True when the key belongs to something the user is typing into. */
function isTextEntry(target: EventTarget): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;

  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** Best-effort video id for media filenames and card links. */
function extractVideoId(href: string): string {
  try {
    const url = new URL(href);
    const fromQuery = url.searchParams.get("v");
    if (fromQuery) return fromQuery;

    const last = url.pathname.split("/").filter(Boolean).pop();
    return last ?? url.hostname;
  } catch {
    return "video";
  }
}

export const lingua = new LinguaRuntime();
