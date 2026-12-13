import { MODE_LABELS, type StudyProfile } from "../study/profiles";
import { action, element, studyDialog } from "./studyDialog";

export function openStudySetup(options: {
  profile: StudyProfile;
  firstRun: boolean;
  save: (profile: StudyProfile, perSite: boolean) => Promise<void>;
  replay: () => void;
  capture: () => void;
  onClose: () => void;
}) {
  const dialog = studyDialog(
    options.firstRun ? "Первый шаг с Lingua" : "Режим и настройки сайта",
    options.onClose,
  );
  const body = dialog.bodyContainer;
  const mode = element("select");
  for (const [value, text] of Object.entries(MODE_LABELS)) {
    const option = element("option", text);
    option.value = value;
    mode.append(option);
  }
  mode.value = options.profile.mode;
  const languageSelect = (selected: string, automatic: boolean) => {
    const select = element("select");
    const languages: Record<string, string> = {
      en: "Английский",
      ru: "Русский",
      de: "Немецкий",
      fr: "Французский",
      es: "Испанский",
      it: "Итальянский",
      pt: "Португальский",
      ja: "Японский",
      ko: "Корейский",
      zh: "Китайский",
      tr: "Турецкий",
      kk: "Казахский",
      uk: "Украинский",
    };
    if (automatic) languages[""] = "Определять автоматически";
    if (selected && !languages[selected]) languages[selected] = selected;
    for (const [value, title] of Object.entries(languages)) {
      const option = element("option", title);
      option.value = value;
      select.append(option);
    }
    select.value = selected;
    return select;
  };
  const source = languageSelect(options.profile.sourceLanguage, true);
  const native = languageSelect(options.profile.nativeLanguage, false);
  const site = element("input");
  site.type = "checkbox";
  site.checked = true;
  const label = (text: string, field: HTMLElement) => {
    const row = element("label", text);
    row.append(field);
    return row;
  };
  const status = element("p");
  status.setAttribute("role", "status");
  body.append(
    element(
      "p",
      "1. Выберите языки и режим. 2. Повторите текущую реплику. 3. Сохраните первую карточку. Anki и AI можно подключить позже.",
    ),
    label("Режим", mode),
    label("Изучаемый язык субтитров", source),
    label("Язык перевода и объяснений", native),
    label(`Запомнить для ${location.hostname}`, site),
    element(
      "p",
      "Выбор языка субтитров применяется при следующей загрузке дорожки. Положение субтитров запоминается для сайта после перетаскивания.",
    ),
  );
  const save = action("Применить", () => {
    save.disabled = true;
    void options
      .save(
        {
          mode: mode.value as StudyProfile["mode"],
          sourceLanguage: source.value.trim().toLowerCase(),
          nativeLanguage: native.value.trim().toLowerCase(),
        },
        site.checked,
      )
      .then(() => {
        status.textContent =
          "Настройки сохранены. Теперь попробуйте повторить или сохранить реплику.";
      })
      .catch((error) => {
        status.textContent =
          error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        save.disabled = false;
      });
  });
  body.append(
    save,
    action("Повторить фразу · Alt+C", () => {
      dialog.close();
      options.replay();
    }),
    action("Сохранить первую карточку", () => {
      dialog.close();
      options.capture();
    }),
    status,
  );
  dialog.open();
}
