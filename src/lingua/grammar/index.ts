import { ENGLISH_GRAMMAR } from "./english";
import type { GrammarLanguagePack, GrammarMatch } from "./types";

export type { GrammarMatch, GrammarPattern } from "./types";

/** One pack per language; German is next, and lands here without touching English. */
const PACKS: GrammarLanguagePack[] = [ENGLISH_GRAMMAR];

/** More than a couple of labels per line is noise, not information. */
const MAX_MATCHES = 3;

function packFor(lang: string): GrammarLanguagePack | undefined {
  const primary = lang.toLowerCase().split(/[-_]/u)[0];
  return PACKS.find((pack) => pack.lang === primary);
}

export function hasGrammarSupport(lang: string): boolean {
  return Boolean(packFor(lang));
}

/**
 * Finds the constructions present in a line.
 *
 * Overlaps are resolved by priority rather than by position: "had written" is
 * matched by past perfect *and* by the passive rule, and reporting both would
 * be worse than useless — the more specific construction is the true one.
 */
export function detectGrammar(text: string, lang: string): GrammarMatch[] {
  const pack = packFor(lang);
  if (!pack || !text.trim()) return [];

  const found: GrammarMatch[] = [];

  for (const pattern of pack.patterns) {
    const span = pattern.find(text);
    if (!span) continue;

    found.push({
      patternId: pattern.id,
      title: pattern.title,
      rule: pattern.rule,
      start: span.start,
      end: span.end,
      text: text.slice(span.start, span.end),
    });
  }

  if (found.length < 2) return found;

  const byPriority = [...found].sort(
    (left, right) => priorityOf(pack, right) - priorityOf(pack, left),
  );

  const kept: GrammarMatch[] = [];
  for (const candidate of byPriority) {
    if (kept.length >= MAX_MATCHES) break;

    const overlaps = kept.some(
      (entry) => candidate.start < entry.end && entry.start < candidate.end,
    );
    if (!overlaps) kept.push(candidate);
  }

  return kept.sort((left, right) => left.start - right.start);
}

function priorityOf(pack: GrammarLanguagePack, match: GrammarMatch): number {
  return pack.patterns.find((pattern) => pattern.id === match.patternId)
    ?.priority ?? 0;
}
