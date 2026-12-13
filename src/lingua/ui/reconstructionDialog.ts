import UI from "../../ui";
import Textfield from "../../ui/components/textfield";
import {
  checkReconstruction,
  type ReconstructionCheck,
  type ReconstructionItem,
} from "../study/reconstruction";
import { action, studyDialog } from "./studyDialog";

/**
 * The reconstruction drill.
 *
 * Listen to the line, rebuild it from the content words, compare against what
 * was actually said. The check is arithmetic, not judgement — the original is
 * the answer — so the feedback can be specific enough to be useful: not "почти
 * верно", but "потерян предлог on".
 */

export type ReconstructionDialogOptions = {
  items: ReconstructionItem[];
  /** Source language, for the word classes and the grammar table. */
  lang: string;
  /** Whether the language has a function-word pack at all. */
  supported: boolean;
  /** Plays one line and stops at its end. */
  onPlay: (item: ReconstructionItem) => void;
  onClose?: () => void;
};

/** Beyond this the list stops being advice and becomes a scolding. */
const MAX_LOSSES_SHOWN = 6;

function hint(text: string): HTMLElement {
  return UI.createEl("vot-block", ["vot-lingua-hint"], text);
}

function renderOriginal(check: ReconstructionCheck): HTMLElement {
  const holder = UI.createEl("vot-block", ["vot-lingua-drill-original"]);

  for (const [index, token] of check.tokens.entries()) {
    if (index > 0) holder.append(document.createTextNode(" "));
    holder.append(
      UI.createEl(
        "span",
        token.kept ? ["vot-lingua-drill-kept"] : ["vot-lingua-drill-lost"],
        token.text,
      ),
    );
  }

  return holder;
}

function renderLosses(check: ReconstructionCheck): HTMLElement {
  const list = UI.createEl("vot-block", ["vot-lingua-drill-losses"]);

  for (const loss of check.losses.slice(0, MAX_LOSSES_SHOWN)) {
    const row = UI.createEl("vot-block", ["vot-lingua-drill-loss"]);
    row.dataset.kind = loss.kind;

    row.append(
      UI.createEl("span", ["vot-lingua-drill-loss-label"], loss.label),
    );

    const body =
      loss.kind === "form"
        ? `${loss.text} — вы написали «${loss.instead}»`
        : loss.text;
    row.append(UI.createEl("span", ["vot-lingua-drill-loss-text"], body));

    if (loss.hint) {
      row.append(
        UI.createEl("span", ["vot-lingua-drill-loss-hint"], loss.hint),
      );
    }

    list.append(row);
  }

  if (check.losses.length > MAX_LOSSES_SHOWN) {
    list.append(hint(`…и ещё ${check.losses.length - MAX_LOSSES_SHOWN}.`));
  }

  return list;
}

export function openReconstructionDialog(
  options: ReconstructionDialogOptions,
) {
  const { items, lang, supported, onPlay } = options;
  const dialog = studyDialog("Тренировка на слух", options.onClose);

  const body = UI.createEl("vot-block", ["vot-lingua-drill"]);

  if (!supported) {
    body.append(
      hint(
        "Для этого языка ещё нет списка служебных слов — тренажёр умеет только английский. Разбор конструкций и всё остальное работают как обычно.",
      ),
    );
    dialog.bodyContainer.append(body);
    dialog.open();
    return dialog;
  }

  if (!items.length) {
    body.append(
      hint(
        "Подходящих реплик не нашлось: нужны строки от четырёх до четырнадцати слов, которые вы уже понимаете. Попробуйте на другом ролике или дождитесь загрузки субтитров.",
      ),
    );
    dialog.bodyContainer.append(body);
    dialog.open();
    return dialog;
  }

  let round = items;
  let position = 0;
  let review = false;
  let firstTry = 0;
  const remaining = new Set<ReconstructionItem>();
  /** Set once the current item has been checked; Enter then moves on. */
  let checked = false;

  const progress = UI.createEl("vot-block", ["vot-lingua-drill-progress"]);
  const chips = UI.createEl("vot-block", ["vot-lingua-drill-chips"]);
  const field = new Textfield({
    labelHtml: "Соберите реплику целиком",
    placeholder: "со всеми артиклями и предлогами",
  });
  const result = UI.createEl("vot-block", ["vot-lingua-drill-result"]);
  result.setAttribute("aria-live", "polite");

  const playButton = UI.createEl(
    "button",
    ["vot-lingua-check-button"],
    "Прослушать",
  );
  const checkButton = UI.createEl(
    "button",
    ["vot-lingua-check-button"],
    "Проверить",
  );
  const nextButton = UI.createEl(
    "button",
    ["vot-lingua-check-button"],
    "Дальше",
  );

  const actions = UI.createEl("vot-block", ["vot-lingua-drill-actions"]);
  const revealButton = action("Показать ответ", () => check(true));
  actions.append(playButton, checkButton, revealButton, nextButton);

  const instructions = hint(
    "Прослушайте реплику и наберите её по памяти. Слова ниже помогут начать. Enter проверяет ответ.",
  );

  const render = () => {
    const item = round[position];
    checked = false;

    progress.textContent = `${review ? "Повторение" : "Реплика"} ${position + 1} из ${round.length}`;

    chips.replaceChildren();
    for (const chip of item.chips) {
      chips.append(UI.createEl("span", ["vot-lingua-drill-chip"], chip));
    }

    field.value = "";
    field.input.readOnly = false;
    result.replaceChildren();
    nextButton.hidden = true;
    checkButton.hidden = false;
    revealButton.hidden = false;

    field.input.focus();
  };

  const check = (reveal = false) => {
    if (checked) return;
    const item = round[position];
    const answer = field.value.trim();
    if (!answer && !reveal) return;

    const outcome = checkReconstruction(item.original, answer, lang);
    if (outcome.exact && !reveal) {
      if (!review) firstTry++;
      remaining.delete(item);
    } else {
      remaining.add(item);
    }
    checked = true;
    field.input.readOnly = true;
    checkButton.hidden = true;
    revealButton.hidden = true;
    nextButton.hidden = false;
    nextButton.textContent = position === round.length - 1 ? "Итоги" : "Дальше";

    result.replaceChildren();

    const verdict = UI.createEl("vot-block", ["vot-lingua-drill-verdict"]);
    verdict.dataset.state = reveal ? "revealed" : outcome.exact
      ? "exact"
      : outcome.score >= 0.8
        ? "close"
        : "far";
    verdict.textContent = reveal
      ? "Оригинал реплики"
      : outcome.exact
      ? "Слово в слово"
      : `Совпадение с репликой · ${Math.round(outcome.score * 100)}%`;

    result.append(verdict, reveal ? hint(item.original) : renderOriginal(outcome));

    if (!reveal && outcome.losses.length) {
      result.append(renderLosses(outcome));
    }
    nextButton.focus();
  };

  const summary = () => {
    const done = action("Завершить", () => dialog.close());
    const buttons = UI.createEl("vot-block", ["vot-lingua-drill-actions"]);
    body.replaceChildren(progress, hint(`С первого раза верно · ${firstTry} из ${items.length}`));
    progress.textContent = "Итоги тренировки";
    if (review) body.append(hint(`Исправлено при повторении · ${items.length - firstTry - remaining.size}`));
    if (remaining.size) {
      const retry = action(`Повторить трудные реплики (${remaining.size})`, () => {
        round = [...remaining];
        position = 0;
        review = true;
        showRound();
      });
      buttons.append(retry);
    }
    buttons.append(done);
    body.append(buttons);
    buttons.querySelector("button")?.focus();
  };

  const next = () => {
    if (!checked) return;
    if (position >= round.length - 1) {
      summary();
      return;
    }
    position += 1;
    render();
  };

  playButton.addEventListener("click", (event) => {
    event.preventDefault();
    onPlay(round[position]);
    // Focus goes back to the field: the whole loop is listen, type, listen.
    field.input.focus();
  });

  checkButton.addEventListener("click", (event) => {
    event.preventDefault();
    check();
  });

  nextButton.addEventListener("click", (event) => {
    event.preventDefault();
    next();
  });

  field.input.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.isComposing || event.repeat) return;
    event.preventDefault();
    // One key for the whole drill: check, then move on.
    if (checked) {
      next();
      return;
    }
    check();
  });

  const showRound = () => {
    body.replaceChildren(progress, instructions, chips, field.container, actions, result);
    render();
  };

  dialog.bodyContainer.append(body);
  dialog.open();
  queueMicrotask(showRound);
  return dialog;
}
