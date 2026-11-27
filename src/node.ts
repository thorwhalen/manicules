/**
 * manicules/node: the store for Node, one reader's highlights in one JSON file,
 * `{"<id>": highlight}` (the `Collection` of `highlight.schema.json`), and `openStore`,
 * which turns a `--store` value into a store.
 *
 * The file store is what the CLI works on, and the layout a small server can keep per
 * reader (annals keeps exactly this, so the CLI can read its files where they live).
 * Every write re-reads the file and replaces it atomically, so a crash leaves the old
 * file or the new one, never half of one. It does not lock and does not know a host's
 * rules: against a host's own file, read with it, and change through the host.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { newHighlight, searchHighlights, type Highlight } from './model.js';
import { httpStore, type HighlightStore } from './store.js';

/** Where the CLI keeps highlights when told nothing: the per-user data folder. */
export function defaultStorePath(env: NodeJS.ProcessEnv = process.env): string {
  const data = env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
  return join(data, 'manicules', 'highlights.json');
}

export function fileStore(path: string = defaultStorePath()): HighlightStore {
  const read = (): Record<string, Highlight> => {
    let text: string;
    try {
      text = readFileSync(path, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw e;
    }
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${path} is not a highlights file: expected one JSON object keyed by id`);
    return data as Record<string, Highlight>;
  };
  const write = (all: Record<string, Highlight>): void => {
    // A reader's notes: a folder and a file only their owner can read (where the system has such a thing).
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  };
  const need = (all: Record<string, Highlight>, id: string): Highlight => {
    const h = all[id];
    if (!h) throw new Error(`no highlight with id ${id}`);
    return h;
  };
  return {
    async getList(params) {
      const data = searchHighlights(Object.values(read()), params);
      return { data, total: data.length };
    },
    async getOne(id) {
      return need(read(), id);
    },
    async create(data) {
      const all = read();
      if (!data.target) throw new Error('a highlight needs a target');
      const sameSource = Object.values(all).filter((h) => h.target.source.id === data.target!.source.id);
      const h = { ...newHighlight({ ...data, target: data.target }, { existing: sameSource }), ...(data.created ? { created: data.created } : {}) };
      if (all[h.id]) throw new Error(`a highlight with id ${h.id} already exists`);
      all[h.id] = h;
      write(all);
      return h;
    },
    async update(id, data) {
      const all = read();
      const next: Highlight = { ...need(all, id), ...data, id, modified: new Date().toISOString() };
      if (next.color == null) delete next.color;
      all[id] = next;
      write(all);
      return next;
    },
    async delete(id) {
      const all = read();
      need(all, id);
      delete all[id];
      write(all);
    },
  };
}

/** A mistake in how a command was written (exit code 2), as opposed to a store that refused (1). */
export class UsageError extends Error {}

/**
 * Which store a `--store` value names: an http(s) address answering the routes of
 * `httpStore` (with any `Name: value` request headers), else a JSON file (the default one
 * when nothing is given).
 */
export function openStore(where?: string, headers: readonly string[] = []): HighlightStore {
  if (where && /^https?:\/\//.test(where)) {
    const h: Record<string, string> = {};
    for (const line of headers) {
      const at = line.indexOf(':');
      if (at < 1) throw new UsageError(`--header wants "Name: value", got ${JSON.stringify(line)}`);
      h[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
    return httpStore({ baseUrl: where, init: { headers: h, credentials: 'omit' } });
  }
  return fileStore(where || undefined);
}
