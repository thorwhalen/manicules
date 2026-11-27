/**
 * The store seam: where highlights live.
 *
 * `HighlightStore` is the part of zodal's `DataProvider<Highlight>` this package calls,
 * so any `@zodal/store-*` provider is a highlights backend as it stands. `httpStore`
 * is the one shipped for a page: a reader's highlights kept by the host's server,
 * behind the host's sign-in, so they follow the reader to every device.
 *
 * The wire, relative to `baseUrl` (JSON in and out; a host implements these five routes
 * and the two settings ones):
 *
 *     GET    <base>?q=<words>&source=<page id>&tag=<tag>   -> {data: Highlight[], total}
 *     GET    <base>/<id>                                    -> Highlight
 *     POST   <base>            Highlight (id optional)      -> Highlight
 *     PATCH  <base>/<id>       fields to change             -> Highlight
 *     DELETE <base>/<id>                                    -> 204 or {}
 *     GET    <base>/settings                                -> Settings
 *     PUT    <base>/settings   fields to change             -> Settings
 */
import { DEFAULT_SETTINGS, type Highlight, type Query, type Settings } from './model.js';

export interface ListParams extends Query {
  [key: string]: unknown;
}

/** The calls made on a store. A zodal `DataProvider<Highlight>` has them all. */
export interface HighlightStore {
  /**
   * `source` and `tag` are hints: a store that understands them sends less, one that does not
   * sends everything, and the caller filters either way. This package never passes `search` to
   * a store it did not make: stores match words by rules of their own (`searchHighlights` is the
   * one rule), so a caller that wants a store's own search asks for it knowingly.
   */
  getList(params: ListParams): Promise<{ data: Highlight[]; total: number }>;
  getOne(id: string): Promise<Highlight>;
  /** Stores a new highlight, giving it an id when it has none. */
  create(data: Partial<Highlight>): Promise<Highlight>;
  /** Merges `data` into the highlight; rejects when there is none with this id. */
  update(id: string, data: Partial<Highlight>): Promise<Highlight>;
  delete(id: string): Promise<void>;
}

/** Where the reader's settings live. */
export interface SettingsStore {
  load(): Promise<Settings>;
  save(patch: Partial<Settings>): Promise<Settings>;
}

/** A failed request, with the server's status (401: the reader must sign in). */
export class StoreError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'StoreError';
  }
}

export interface HttpStoreOptions {
  /** Where the routes above answer. Default `highlights`, relative to the page. */
  baseUrl?: string;
  /** The fetch to use (a test's, or one that adds a header). */
  fetch?: typeof fetch;
  /** Extra request options. Cookies of the same origin are sent by default. */
  init?: RequestInit;
}

/** A reader's highlights on the host's server, with their settings beside them. */
export function httpStore({ baseUrl = 'highlights', fetch: fetchFn, init = {} }: HttpStoreOptions = {}): HighlightStore & { settings: SettingsStore } {
  const base = baseUrl.replace(/\/+$/, '');
  const send = async (path: string, method = 'GET', body?: unknown): Promise<any> => {
    const call = fetchFn ?? globalThis.fetch;
    const res = await call(base + path, {
      credentials: 'same-origin',
      ...init,
      method,
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(init.headers as Record<string, string> | undefined) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) {
      let detail = '';
      try {
        const j = await res.json();
        detail = typeof j?.detail === 'string' ? j.detail : '';
      } catch { /* no JSON body: the status says enough */ }
      throw new StoreError(detail || `${method} ${base + path} answered ${res.status}`, res.status);
    }
    return res.status === 204 ? undefined : res.json().catch(() => undefined);
  };
  const id = (x: string) => `/${encodeURIComponent(x)}`;
  return {
    async getList(params) {
      const q = new URLSearchParams();
      if (params.search) q.set('q', params.search);
      if (params.source) q.set('source', params.source);
      if (params.tag) q.set('tag', params.tag);
      const qs = q.toString();
      const r = await send(qs ? `?${qs}` : '');
      const data: Highlight[] = Array.isArray(r) ? r : r?.data ?? [];
      return { data, total: typeof r?.total === 'number' ? r.total : data.length };
    },
    getOne: (x) => send(id(x)),
    create: (data) => send('', 'POST', data),
    update: (x, data) => send(id(x), 'PATCH', data),
    delete: async (x) => { await send(id(x), 'DELETE'); },
    settings: {
      load: async () => ({ ...DEFAULT_SETTINGS, ...(await send('/settings')) }),
      save: async (patch) => ({ ...DEFAULT_SETTINGS, ...(await send('/settings', 'PUT', patch)) }),
    },
  };
}
