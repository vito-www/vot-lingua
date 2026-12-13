import { SettingsView } from "../../src/ui/views/settings";
import Dialog from "../../src/ui/components/dialog";
import { createShadowMount } from "../../src/ui/shadowMount";
import { localizationProvider } from "../../src/localization/localizationProvider";
import ru from "../../src/localization/locales/ru.json";
import en from "../../src/localization/locales/en.json";
import { toFlatObj } from "../../src/utils/utils";
import { votStorage } from "../../src/utils/storage";

const root = document.createElement("pre");
root.id = "result";
root.style.display = "none";
document.body.append(root);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function check(ok: unknown, message: string) {
  if (!ok) throw Error(message);
  root.textContent += "PASS: " + message + "\n";
}
const css = (element: Element) => getComputedStyle(element);
const query = new URLSearchParams(location.search);
const lang = query.get("lang") === "en" ? "en" : "ru";
async function run() {
  Object.assign(globalThis, {
    GM_info: {
      scriptHandler: "VOT Lingua",
      script: { version: VOT_VERSION, author: "Fixture original authors" },
    },
  });
  localizationProvider.lang = lang;
  localizationProvider.locale = toFlatObj(lang === "ru" ? ru : en);
  const storage = new Map<string, unknown>();
  Object.assign(votStorage, {
    set: async (key: string, value: unknown) => {
      storage.set(key, value);
    },
    get: async (key: string, fallback: unknown) => storage.get(key) ?? fallback,
    getValues: async (defaults: object) => ({ ...defaults }),
  });
  const mount = createShadowMount({
    parent: document.body,
    rootClasses: ["vot-portal"],
  });
  const globalPortal = mount.root;
  const unrelated = new Dialog({ titleHtml: "Other" });
  globalPortal.append(unrelated.container);
  const previous = css(unrelated.box).backgroundColor;
  const view = new SettingsView({
    globalPortal,
    data: {
      autoTranslate: false,
      autoSubtitles: true,
      autoVolume: 12,
      showVideoSlider: true,
      syncVolume: true,
      localeUpdatedAt: 1797033600,
      localeHash: "v1",
    },
  });
  view.initUI().initUIEvents();
  view.open();
  await wait(300);
  const dialog = view.dialog!;
  const box = dialog.box;
  const hover = (element: HTMLElement) =>
    element.scrollIntoView({ block: "nearest" });
  const headers = [
    ...box.querySelectorAll<HTMLElement>(".vot-settings-section-header"),
  ];
  const sections = [
    ...box.querySelectorAll<HTMLElement>(".vot-settings-section"),
  ];
  const [account, translation, subtitles, , proxy, , , about, lingua] = headers;
  check(
    box.textContent!.includes("VOT Lingua") && headers.length === 9,
    "settings initialized",
  );
  check(
    css(box).backgroundColor === "rgb(20, 21, 27)" &&
      css(box).color === "rgb(243, 238, 230)",
    "night backdrop and warm text",
  );
  check(css(sections[0]).backgroundColor === "rgb(35, 37, 48)", "panel color");
  check(
    css(box).fontFamily.includes("Inter") &&
      css(translation.firstElementChild!).fontWeight === "700",
    "family and weight",
  );
  check(
    css(unrelated.box).backgroundColor === previous &&
      !unrelated.box.closest(".vot-settings-scope"),
    "other dialogs unchanged",
  );
  check(
    css(view.accountButton!.actionButton).backgroundColor ===
      "rgb(255, 171, 128)" &&
      css(view.accountButton!.actionButton).color === "rgb(20, 21, 27)",
    "dark text on peach",
  );
  check(
    css(view.resetSettingsButton!).backgroundColor !== "rgb(255, 171, 128)",
    "reset is not the primary action",
  );
  view.accountButton!.loggedIn = true;
  check(
    css(view.accountButton!.actionButton).backgroundColor !==
      "rgb(255, 171, 128)",
    "logout is not the primary action",
  );
  view.accountButton!.loggedIn = false;
  const checkbox = view.autoTranslateCheckbox!.input;
  checkbox.click();
  void css(checkbox).backgroundColor;
  checkbox.getAnimations().forEach((animation) => animation.finish());
  await wait(50);
  check(
    storage.get("autoTranslate") === true,
    "checkbox saved by SettingsView",
  );
  check(
    css(checkbox).backgroundColor === "rgb(255, 171, 128)",
    "active control accent " + css(checkbox).backgroundColor,
  );
  document.documentElement.classList.add("vot-keyboard-nav");
  view.autoSetVolumeSlider!.input.focus();
  const slider = view.autoSetVolumeSlider!.input;
  const focus = css(slider);
  check(
    mount.shadowRoot.activeElement === slider &&
      [focus.outlineColor, focus.boxShadow].some((item) =>
        item.includes("255, 171, 128"),
      ),
    "peach keyboard focus",
  );
  slider.value = "21";
  slider.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(330);
  check(storage.get("autoVolume") === 21, "volume slider saved");
  document.documentElement.classList.remove("vot-keyboard-nav");
  const fits = () =>
    box.scrollWidth <= box.clientWidth + 1 &&
    dialog.bodyContainer.scrollWidth <= dialog.bodyContainer.clientWidth + 1;
  check(fits(), "no horizontal scrolling on default screen");
  account.click();
  translation.click();
  subtitles.click();
  const select = sections[2].querySelector<HTMLElement>(".vot-select-outer")!;
  select.click();
  await wait(270);
  const nested = globalPortal.querySelector<HTMLElement>(
    ".vot-dialog-temp .vot-dialog",
  )!;
  check(
    nested && css(nested).backgroundColor === css(box).backgroundColor,
    "nested dialog matches settings",
  );
  nested.querySelector<HTMLElement>(".vot-dialog-close-button")!.click();
  await wait(280);
  subtitles.click();
  for (const header of [proxy, lingua]) {
    header.click();
    hover(header);
    check(fits(), "nested fields fit: " + header.textContent);
    const labels = [
      ...header.parentElement!.querySelectorAll<HTMLElement>(
        ".vot-textfield > span",
      ),
    ];
    check(
      labels.length > 0 &&
        labels.every(
          (label) =>
            label.getBoundingClientRect().bottom <=
            label.previousElementSibling!.getBoundingClientRect().top + 1,
        ),
      "labels above fields even when empty",
    );
    header.click();
  }
  about.click();
  hover(about);
  const link = box.querySelector<HTMLAnchorElement>(
    ".vot-settings-maintainer",
  )!;
  check(
    link?.href === "https://github.com/vito-www" &&
      link.textContent === "vito-www" &&
      link.rel.includes("noopener") &&
      link.rel.includes("noreferrer"),
    "safe maintainer link",
  );
  check(
    link.parentElement!.parentElement!.textContent!.includes(
      lang === "ru" ? "Поддержка форка" : "fork maintainer",
    ),
    "localized fork role",
  );
  check(
    !sections[7].textContent!.includes("Fixture original authors") &&
      !sections[7].textContent!.includes(
        localizationProvider.get("VOTAuthors"),
      ) &&
      sections[7]
        .querySelector("a.vot-settings-upstream")
        ?.textContent?.includes("MIT"),
    "no authors row; MIT and upstream retained",
  );
  check(fits(), "no horizontal scrolling on About screen");
  view.close();
  await wait(260);
  view.open();
  await wait(260);
  check(
    checkbox.checked && slider.value === "21",
    "reopening preserved choices",
  );
  if (query.has("lingua")) {
    about.click();
    lingua.click();
    lingua.scrollIntoView({ block: "start" });
  } else if (query.has("about")) {
    dialog.bodyContainer.scrollTop = dialog.bodyContainer.scrollHeight;
  } else {
    about.click();
    account.click();
    translation.click();
    dialog.bodyContainer.scrollTop = 0;
  }
  (mount.shadowRoot.activeElement as HTMLElement | null)?.blur();
  await wait(180);
  check(
    !performance
      .getEntriesByType("resource")
      .some((r) => /^https?:.*\.(woff2?|ttf)/i.test(r.name)),
    "no remote font",
  );
  let resets = 0;
  view.addEventListener("click:resetSettings", () => { resets++; });
  view.resetSettingsButton!.click();
  check(resets === 0, "first click cannot reset settings");
  let confirm = globalPortal.querySelector<HTMLElement>("[data-vot-reset-confirm]")!;
  const cancel = confirm.querySelector<HTMLElement>("[data-vot-reset-cancel]")!;
  check(mount.shadowRoot.activeElement === cancel, "reset confirmation focuses Cancel");
  cancel.click();
  await wait(260);
  check(resets === 0, "cancelling preserves settings");
  view.resetSettingsButton!.click();
  confirm = [...globalPortal.querySelectorAll<HTMLElement>("[data-vot-reset-confirm]")].at(-1)!;
  confirm.querySelector<HTMLElement>("[data-vot-reset-accept]")!.click();
  check(resets === 1, "test callback runs only after explicit confirmation");
  await wait(260);
  root.dataset.status = "passed";
}
run().catch((error) => {
  root.textContent += (error.stack || String(error)) + "\n";
  root.dataset.status = "failed";
});
