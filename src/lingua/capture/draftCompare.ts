/** One writer per draft in the extension service worker, shared across tabs.
 * Never hold a lock across Anki I/O. null = absent, "" = legacy unversioned. */
export const DRAFT_PREFIX = "lingua-recording-draft-v1:";
type Versioned = { id: string; stamp?: string };
export type DraftCompare<T extends Versioned> = (
  key: string,
  expected: string | null,
  next: T | null,
) => Promise<boolean>;

const lanes = new Map<string, Promise<unknown>>();
export function draftCompare<T extends Versioned>(storage: {
  get(key: string): Promise<T | undefined>;
  set(key: string, next: T): Promise<void>;
  delete(key: string): Promise<void>;
}): DraftCompare<T> {
  return async (key, expected, next) => {
    if (
      !key.startsWith(DRAFT_PREFIX) ||
      (expected !== null && typeof expected !== "string") ||
      (next !== null &&
        (!next?.stamp ||
          typeof next.stamp !== "string" ||
          next.stamp === expected ||
          key !== DRAFT_PREFIX + next.id))
    )
      throw new Error("Некорректная версия черновика");
    const run = async () => {
      const current = await storage.get(key);
      if ((current ? (current.stamp ?? "") : null) !== expected) return false;
      if (next === null) await storage.delete(key);
      else await storage.set(key, next);
      return true;
    };
    const previous = lanes.get(key) ?? Promise.resolve();
    const task = previous.then(run, run);
    lanes.set(key, task);
    try {
      return await task;
    } finally {
      if (lanes.get(key) === task) lanes.delete(key);
    }
  };
}
