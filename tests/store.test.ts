import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { StoreError, httpStore, newHighlight } from '../src/index';
import { fileStore } from '../src/node';

const target = (id = 'p1') => ({ source: { id, title: 'Field notes' }, part: 'body', quote: { exact: 'three sites' } });

describe('fileStore', () => {
  const path = () => join(mkdtempSync(join(tmpdir(), 'manicules-')), 'nested', 'highlights.json');

  it('keeps one JSON object keyed by id, and names a highlight after its page', async () => {
    const p = path();
    const store = fileStore(p);
    const a = await store.create({ target: target() });
    const b = await store.create({ target: target(), comment: 'second' });
    expect([a.name, b.name]).toEqual(['Field notes-highlight-1', 'Field notes-highlight-2']);
    const onDisk = JSON.parse(readFileSync(p, 'utf8'));
    expect(Object.keys(onDisk).sort()).toEqual([a.id, b.id].sort());
    expect(onDisk[b.id].comment).toBe('second');
  });

  it('lists, searches, updates and deletes', async () => {
    const store = fileStore(path());
    const a = await store.create({ target: target(), tags: ['x'] });
    await store.create({ target: target('p2'), name: 'Other' });
    expect((await store.getList({})).total).toBe(2);
    expect((await store.getList({ source: 'p1' })).data.map((h) => h.id)).toEqual([a.id]);
    expect((await store.getList({ search: 'other' })).data.map((h) => h.name)).toEqual(['Other']);
    const changed = await store.update(a.id, { comment: 'why', color: 'blue' });
    expect([changed.comment, changed.color, typeof changed.modified]).toEqual(['why', 'blue', 'string']);
    expect((await store.update(a.id, { color: null })).color).toBeUndefined();
    await store.delete(a.id);
    await expect(store.getOne(a.id)).rejects.toThrow(/no highlight/);
    await expect(store.delete(a.id)).rejects.toThrow(/no highlight/);
  });

  it('puts a removed highlight back as it was (undo)', async () => {
    const store = fileStore(path());
    const a = await store.create({ target: target(), comment: 'kept' });
    await store.delete(a.id);
    expect(await store.create(a)).toEqual(a);
    await expect(store.create(a)).rejects.toThrow(/already exists/);
  });

  it('reads a missing file as empty and refuses a file that is not a highlights file', async () => {
    const p = path();
    expect((await fileStore(p).getList({})).data).toEqual([]);
    const bad = join(mkdtempSync(join(tmpdir(), 'manicules-')), 'h.json');
    writeFileSync(bad, '[1, 2]');
    await expect(fileStore(bad).getList({})).rejects.toThrow(/not a highlights file/);
  });
});

describe('httpStore', () => {
  function server() {
    const calls: { url: string; method: string; body?: unknown; credentials?: string }[] = [];
    const rows = new Map<string, any>();
    let settings: Record<string, unknown> = {};
    const fetch = (async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body, credentials: init.credentials });
      const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
      const path = url.replace(/^\/api\/highlights/, '').split('?')[0]!;
      if (path === '/settings') {
        if (method === 'PUT') settings = { ...settings, ...body };
        return json(settings);
      }
      if (path === '' && method === 'GET') return json({ data: [...rows.values()], total: rows.size });
      if (path === '' && method === 'POST') { rows.set(body.id, body); return json(body); }
      const id = decodeURIComponent(path.slice(1));
      if (!rows.has(id)) return json({ detail: 'no such highlight' }, 404);
      if (method === 'PATCH') { rows.set(id, { ...rows.get(id), ...body }); return json(rows.get(id)); }
      if (method === 'DELETE') { rows.delete(id); return new Response(null, { status: 204 }); }
      return json(rows.get(id));
    }) as unknown as typeof globalThis.fetch;
    return { fetch, calls };
  }

  it('speaks the documented routes and sends the cookies of its origin', async () => {
    const { fetch, calls } = server();
    const store = httpStore({ baseUrl: '/api/highlights/', fetch });
    const h = newHighlight({ target: target() });
    await store.create(h);
    await store.getList({ search: 'three sites', source: 'p1', tag: 'x' });
    await store.update(h.id, { comment: 'c' });
    expect((await store.getOne(h.id)).comment).toBe('c');
    await store.delete(h.id);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST /api/highlights',
      'GET /api/highlights?q=three+sites&source=p1&tag=x',
      `PATCH /api/highlights/${h.id}`,
      `GET /api/highlights/${h.id}`,
      `DELETE /api/highlights/${h.id}`,
    ]);
    expect(calls.every((c) => c.credentials === 'same-origin')).toBe(true);
  });

  it('turns a refusal into a StoreError with the server\'s status and reason', async () => {
    const { fetch } = server();
    const store = httpStore({ baseUrl: '/api/highlights', fetch });
    const err = await store.getOne('nope').catch((e) => e);
    expect(err).toBeInstanceOf(StoreError);
    expect([err.status, err.message]).toEqual([404, 'no such highlight']);
  });

  it('loads settings over the defaults and saves a change', async () => {
    const { fetch, calls } = server();
    const { settings } = httpStore({ baseUrl: '/api/highlights', fetch });
    expect(await settings.load()).toEqual({ color: 'yellow', showOthers: true });
    expect(await settings.save({ color: 'pink' })).toEqual({ color: 'pink', showOthers: true });
    expect(calls.at(-1)).toMatchObject({ method: 'PUT', url: '/api/highlights/settings', body: { color: 'pink' } });
  });
});
