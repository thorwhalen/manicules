/**
 * Unsaved text of a highlight's editor, kept while it is being typed.
 *
 * The one place the widget touches browser storage: a note someone is writing survives a
 * reload, a tab that was put to sleep, or closing the tab, and is forgotten once it is saved.
 * It is kept in `localStorage` (or `sessionStorage` where that is blocked) under keys prefixed
 * for this widget and this page, so two pages (or two apps on one origin) never read each
 * other's, and dropped once it is older than `maxAgeMs` (a week by default), checked on read
 * and swept when the widget starts. `storage` is the seam: any `Storage`-shaped object, or
 * `null` to keep nothing.
 */
export interface Drafts {
  read(id: string): Record<string, string> | null;
  /** When the draft was last written (ms since the epoch), or null: how the editor tells a draft from this visit from an old one. */
  when?(id: string): number | null;
  write(id: string, fields: Record<string, string>): void;
  forget(id: string): void;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & Partial<Pick<Storage, 'key' | 'length'>>;

/** How long an unsaved note is kept. */
export const DRAFT_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
/** A draft younger than this is put back into the editor as it was; an older one is offered with Restore. */
export const DRAFT_FRESH_MS = 10 * 60 * 1000;

export interface DraftOptions {
  maxAgeMs?: number;
  /** The clock (a test's seam). */
  now?: () => number;
  /** Every key starting with this is swept of expired drafts when the store is created (this page's and its siblings'). */
  sweepPrefix?: string;
}

function defaultStorage(): StorageLike | null {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      const s = globalThis[name];
      if (s) return s;
    } catch { /* blocked: try the next */ }
  }
  return null; // drafts live as long as the editor
}

interface Stored {
  at: number;
  fields: Record<string, string>;
}

const parse = (raw: string | null | undefined): Stored | null => {
  try {
    const v: unknown = JSON.parse(raw ?? 'null');
    if (!v || typeof v !== 'object') return null;
    const s = v as Partial<Stored>;
    return typeof s.at === 'number' && s.fields && typeof s.fields === 'object' ? (s as Stored) : null;
  } catch {
    return null;
  }
};

export function createDrafts(prefix: string, storage: StorageLike | null = defaultStorage(), { maxAgeMs = DRAFT_MAX_AGE_MS, now = Date.now, sweepPrefix }: DraftOptions = {}): Drafts {
  const key = (id: string) => `${prefix}:${id}`;
  const expired = (s: Stored) => now() - s.at > maxAgeMs;
  const get = (id: string): Stored | null => {
    try {
      const s = parse(storage?.getItem(key(id)));
      if (s && expired(s)) {
        storage?.removeItem(key(id));
        return null;
      }
      return s;
    } catch {
      return null;
    }
  };
  if (storage && sweepPrefix && storage.key && storage.length !== undefined) {
    try {
      const keys = Array.from({ length: storage.length }, (_, i) => storage.key!(i)).filter((k): k is string => !!k && k.startsWith(sweepPrefix));
      for (const k of keys) {
        const s = parse(storage.getItem(k));
        if (s && expired(s)) storage.removeItem(k);
      }
    } catch { /* a sweep that fails leaves drafts to be dropped when read */ }
  }
  return {
    read: (id) => get(id)?.fields ?? null,
    when: (id) => get(id)?.at ?? null,
    write(id, fields) {
      try {
        storage?.setItem(key(id), JSON.stringify({ at: now(), fields }));
      } catch { /* full or blocked: nothing to do, the fields are still on screen */ }
    },
    forget(id) {
      try {
        storage?.removeItem(key(id));
      } catch { /* nothing was kept */ }
    },
  };
}
