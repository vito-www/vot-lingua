export function selectedGap(
  sentence: string,
  start: number,
  end: number,
): { start: number; end: number } {
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end > sentence.length ||
    end <= start ||
    !sentence.slice(start, end).trim()
  )
    throw new Error("Выделите слово или фразу в поле реплики");
  return { start, end };
}

export function sentenceKey(sentence: string): string {
  return sentence
    .normalize("NFKC")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase();
}

export function clozeKey(
  sentence: string,
  gap: { start: number; end: number },
): string {
  selectedGap(sentence, gap.start, gap.end);
  return `cloze:${sentenceKey(sentence)}:${gap.start}:${gap.end}`;
}

export function clozeText(
  sentence: string,
  gap: { start: number; end: number },
): string {
  selectedGap(sentence, gap.start, gap.end);
  const escapeText = (text: string) =>
    text
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("{", "&#123;")
      .replaceAll("}", "&#125;");
  return `${escapeText(sentence.slice(0, gap.start))}{{c1::${escapeText(sentence.slice(gap.start, gap.end)).replaceAll(":", "&#58;")}}}${escapeText(sentence.slice(gap.end))}`;
}
