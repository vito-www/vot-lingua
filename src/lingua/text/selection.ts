/** Preserve an explicitly selected occurrence. Never silently switch to the first duplicate. */
export function selectedSpan(
  sentence: string,
  word: string,
  previousStart: number,
): { start: number; end: number } {
  if (!word) return { start: -1, end: -1 };
  if (
    previousStart >= 0 &&
    sentence.slice(previousStart, previousStart + word.length) === word
  )
    return { start: previousStart, end: previousStart + word.length };
  const start = sentence.indexOf(word);
  if (start < 0) throw new Error("Выбранного выражения нет в предложении");
  if (sentence.indexOf(word, start + 1) >= 0)
    throw new Error(
      "Выражение встречается несколько раз. Выделите нужное в предложении и нажмите «Выбрать выражение».",
    );
  return { start, end: start + word.length };
}

export function renderedTokenStart(
  sentence: string,
  tokens: readonly string[],
  selectedIndex: number,
): number {
  let cursor = 0;
  for (let i = 0; i < tokens.length; i++) {
    const start = sentence.indexOf(tokens[i], cursor);
    if (start < 0) return -1;
    if (i === selectedIndex) return start;
    cursor = start + tokens[i].length;
  }
  return -1;
}
