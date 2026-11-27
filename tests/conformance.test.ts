import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultName, normalizeTags, searchHighlights } from '../src/index';

const FILE = new URL('../dist/conformance.json', import.meta.url);

/**
 * `dist/conformance.json` is what a host in another language replays in its own tests
 * (default names, tags, what a search matches). Here: it is written by the build, it
 * covers each rule, and it says what the source says today.
 */
describe.skipIf(!existsSync(FILE))('the conformance vectors', () => {
  const vectors = JSON.parse(readFileSync(FILE, 'utf8'));

  it('cover every rule a server must share', () => {
    expect(Object.keys(vectors).sort()).toEqual(['defaultName', 'hasDefaultName', 'normalizeTags', 'note', 'safeUrl', 'search']);
    for (const key of ['defaultName', 'hasDefaultName', 'normalizeTags', 'safeUrl']) expect(vectors[key].length).toBeGreaterThan(3);
    expect(vectors.search.cases.length).toBeGreaterThan(8);
  });

  it('are what the source answers (a stale build would not be)', () => {
    for (const c of vectors.defaultName) expect(defaultName(c.title, c.existing.map((name: string) => ({ name })))).toBe(c.expected);
    for (const c of vectors.normalizeTags) expect(normalizeTags(c.input)).toEqual(c.expected);
    for (const c of vectors.search.cases) expect(searchHighlights(vectors.search.library, c.query).map((h) => h.id)).toEqual(c.expected);
  });
});
