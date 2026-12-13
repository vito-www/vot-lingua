import { votStorage } from "../../utils/storage";
import { ruleNoteUri } from "../study/obsidian";
import { action, element, studyDialog } from "./studyDialog";

const VAULT_KEY = "lingua-obsidian-vault";
const FOLDER_KEY = "lingua-obsidian-folder";

export function openRuleNote(options: {
  sentence: string;
  rules: string[];
  url: string;
  startMs: number;
  title: string;
  translation: Promise<{ text: string; failure: string }>;
}) {
  const dialog = studyDialog("К правилу в Obsidian");
  const rememberedInput = (key: string, placeholder: string) => {
    const input = element("input");
    input.placeholder = placeholder;
    let edited = false;
    input.addEventListener("input", () => {
      edited = true;
    });
    void votStorage
      .getRaw<string>(key)
      .then((saved) => {
        if (!edited && typeof saved === "string") input.value = saved;
      })
      .catch(() => {});
    return input;
  };
  const vault = rememberedInput(VAULT_KEY, "Название хранилища");
  const folder = rememberedInput(FOLDER_KEY, "Например, Грамматика/Английский");
  const rule = element("input");
  rule.placeholder = "Например, Used to";
  rule.value = options.rules[0] ?? "";
  const suggestions = element("datalist");
  suggestions.id = "vot-obsidian-rules";
  for (const name of options.rules) {
    const option = element("option");
    option.value = name;
    suggestions.append(option);
  }
  rule.setAttribute("list", suggestions.id);
  const translation = element("textarea");
  translation.placeholder = "Можно вписать свой перевод";
  let translationEdited = false;
  translation.addEventListener("input", () => {
    translationEdited = true;
    send.disabled = false;
  });
  const loading = element("p", "Ищу перевод…");
  loading.setAttribute("role", "status");
  void options.translation
    .then(({ text, failure }) => {
      if (!translationEdited) translation.value = text;
      loading.textContent = failure || "";
    })
    .catch(() => {
      loading.textContent = "Перевод недоступен. Можно вписать его вручную.";
    })
    .finally(() => {
      send.disabled = false;
    });
  const label = (name: string, field: HTMLElement) => {
    const row = element("label", name);
    row.append(field);
    return row;
  };
  const status = element("p");
  status.setAttribute("role", "status");
  const send = action("Добавить пример в Obsidian", () => {
    try {
      const uri = ruleNoteUri({
        ...options,
        vault: vault.value,
        folder: folder.value,
        rule: rule.value,
        translation: translation.value,
      });
      window.location.assign(uri);
      void votStorage.setRaw(VAULT_KEY, vault.value.trim()).catch(() => {});
      void votStorage.setRaw(FOLDER_KEY, folder.value.trim()).catch(() => {});
      status.textContent =
        "Запрос передан браузеру. Подтверди открытие Obsidian, если появится запрос.";
    } catch (error) {
      status.textContent =
        error instanceof Error ? error.message : String(error);
    }
  });
  send.disabled = true;
  dialog.bodyContainer.append(
    element("blockquote", options.sentence),
    label("Перевод", translation),
    loading,
    label("Хранилище Obsidian", vault),
    label("Папка в хранилище (необязательно)", folder),
    label("Название заметки", rule),
    suggestions,
    send,
    status,
  );
  dialog.open();
}
