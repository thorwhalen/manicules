import { createInMemoryProvider } from '@zodal/store';
import { describe, expect, it } from 'vitest';
import type { Highlight, HighlightStore } from '../src/index';
import { OPERATIONS } from '../src/operations';

/**
 * The store seam is the shape of zodal's DataProvider. This is that claim, run: a zodal
 * provider, passed as it is, behind every operation.
 */
describe('a zodal provider as the store', () => {
  const run = (store: HighlightStore, name: string, input: Record<string, unknown>) =>
    (OPERATIONS.find((o) => o.name === name)! as { run: (i: any, s: HighlightStore) => Promise<any> }).run(input, store);

  it('is accepted where a store is expected, and answers every operation as the file store does', async () => {
    const store: HighlightStore = createInMemoryProvider<Highlight>([]);
    const { highlight: a } = await run(store, 'add', { sourceId: 'p1', sourceTitle: 'Field notes', exact: 'the pilot covers three sites', tags: ['later'] });
    await run(store, 'add', { sourceId: 'p2', sourceTitle: 'Bread notes', exact: 'a wetter dough', comment: 'Ask the baker' });
    expect(a.name).toBe('Field notes-highlight-1');
    // every word, anywhere among name, passage, note, tags and the page's title: the package's rule,
    // not the provider's own search (one phrase, top-level fields), which would find none of these
    expect((await run(store, 'search', { query: 'SITES pilot' })).highlights.map((h: Highlight) => h.id)).toEqual([a.id]);
    expect((await run(store, 'search', { query: 'bread baker' })).total).toBe(1);
    expect((await run(store, 'list', { source: 'p1' })).total).toBe(1);
    expect((await run(store, 'list', { tag: 'LATER' })).total).toBe(1);
    expect((await run(store, 'edit', { id: a.id, comment: 'why', tags: [] })).highlight).toMatchObject({ comment: 'why', tags: [] });
    expect((await run(store, 'remove', { id: a.id })).removed.id).toBe(a.id);
    expect((await run(store, 'list', {})).total).toBe(1);
  });
});
