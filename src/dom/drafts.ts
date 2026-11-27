/**
 * Unsaved text of a highlight's editor, kept while it is being typed.
 *
 * The one place the widget touches browser storage: a note someone is writing survives a
 * reload or a tab that was put to sleep, and is forgotten once it is saved. It is kept
 * for the visit only (`sessionStorage` by default), under keys prefixed for this widget
 * and this page, so two pages (or two apps on one origin) never read each other's.
 * `storage` is the seam: any `Storage`-shaped object, or `null` to keep nothing.
 */
export interface Drafts {
  read(id: string): Record<string, string> | null;
  write(id: string, fields: Record<string, string>): void;
  forget(id: string): void;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function sessionStore(): StorageLike | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null; // storage is blocked: drafts live as long as the editor
  }
}

export function createDrafts(prefix: string, storage: StorageLike | null = sessionStore()): Drafts {
  const key = (id: string) => `${prefix}:${id}`;
  return {
    read(id) {
      try {
        const value: unknown = JSON.parse(storage?.getItem(key(id)) ?? 'null');
        return value && typeof value === 'object' ? (value as Record<string, string>) : null;
      } catch {
        return null;
      }
    },
    write(id, fields) {
      try {
        storage?.setItem(key(id), JSON.stringify(fields));
      } catch { /* full or blocked: nothing to do, the fields are still on screen */ }
    },
    forget(id) {
      try {
        storage?.removeItem(key(id));
      } catch { /* nothing was kept */ }
    },
  };
}
