import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, PALETTE, defaultName, hasDefaultName, matches, newHighlight, normalizeTags, safeUrl, searchHighlights, tagCounts, toWebAnnotation, type Highlight } from '../src/index';
import { HighlightPatchSchema, HighlightSchema, SettingsSchema } from '../src/schema';

const target = (id = 'p1', title = 'Field notes') => ({ source: { id, title, url: `/d/${id}` }, part: 'body', quote: { exact: 'the pilot covers three sites', prefix: 'said that ', suffix: ' this year' }, position: { start: 10, end: 38 } });
const hl = (over: Partial<Highlight> = {}, at = '2026-11-27T10:00:00.000Z'): Highlight => ({ ...newHighlight({ target: target() }, { now: new Date(at) }), ...over });

describe('names', () => {
  it('default to <page title>-highlight-<n>, counting the page\'s highlights', () => {
    expect(defaultName('Field notes')).toBe('Field notes-highlight-1');
    expect(defaultName('Field notes', [{ name: 'a' }, { name: 'b' }])).toBe('Field notes-highlight-3');
  });
  it('never repeat a name already used on the page', () => {
    expect(defaultName('T', [{ name: 'T-highlight-2' }])).toBe('T-highlight-3');
    expect(defaultName('T', [{ name: 'T-highlight-2' }, { name: 'x' }, { name: 'T-highlight-3' }])).toBe('T-highlight-4');
  });
  it('fall back on "page" for a page with no title', () => {
    expect(defaultName('  ')).toBe('page-highlight-1');
  });
});

describe('what is safe to link to', () => {
  it('is a relative address or an http(s) one', () => {
    expect(safeUrl('d/doc-1?f=a.md')).toBe('d/doc-1?f=a.md');
    expect(safeUrl('/d/doc-1')).toBe('/d/doc-1');
    expect(safeUrl('https://example.test/x')).toBe('https://example.test/x');
  });
  it.each(['javascript:alert(1)', 'java\tscript:alert(1)', ' JaVaScRiPt:alert(1)', 'data:text/html,x', '//evil.test/x', 'a\\b', undefined, ''])('never %j', (bad) => {
    expect(safeUrl(bad)).toBe('');
  });
  it('knows a default name from one a reader gave', () => {
    expect(hasDefaultName({ name: 'Field notes-highlight-12' })).toBe(true);
    expect(hasDefaultName({ name: 'The table I wanted' })).toBe(false);
  });
});

describe('newHighlight', () => {
  it('fills what the reader left out and validates against the schema', () => {
    const h = newHighlight({ target: target(), tags: ' Method, later ,method' });
    expect(h.name).toBe('Field notes-highlight-1');
    expect(h.tags).toEqual(['later', 'Method']);
    expect(h.comment).toBe('');
    expect(h.color).toBeUndefined();
    expect(HighlightSchema.parse(h)).toEqual(h);
  });
  it('keeps a given name, comment and colour', () => {
    const h = newHighlight({ target: target(), name: ' The table ', comment: 'why', color: 'green' });
    expect([h.name, h.comment, h.color]).toEqual(['The table', 'why', 'green']);
  });
});

describe('search', () => {
  const a = hl({ id: 'a', name: 'Bread notes', comment: 'the table I wanted', tags: ['bread'] }, '2026-11-01T00:00:00Z');
  const b = hl({ id: 'b', name: 'Budget', tags: ['money', 'Later'], target: { ...target('p2', 'Plan'), quote: { exact: 'fixed at 10k' } } }, '2026-11-02T00:00:00Z');
  it('needs every word, anywhere among name, passage, note, tags and page title', () => {
    expect(matches(a, 'TABLE notes')).toBe(true);
    expect(matches(a, 'table budget')).toBe(false);
    expect(matches(b, 'plan money')).toBe(true);
    expect(matches(a, '')).toBe(true);
  });
  it('answers newest first, and narrows by page and by tag', () => {
    expect(searchHighlights([a, b]).map((h) => h.id)).toEqual(['b', 'a']);
    expect(searchHighlights([a, b], { source: 'p1' }).map((h) => h.id)).toEqual(['a']);
    expect(searchHighlights([a, b], { tag: 'later' }).map((h) => h.id)).toEqual(['b']);
    expect(searchHighlights([a, b], 'pilot').map((h) => h.id)).toEqual(['a']);
  });
  it('counts tags, ignoring case', () => {
    expect(tagCounts([a, b, hl({ tags: ['money'] })])).toEqual([{ tag: 'money', count: 2 }, { tag: 'bread', count: 1 }, { tag: 'Later', count: 1 }]);
  });
  it('normalises tags', () => {
    expect(normalizeTags(['  b ', 'A', 'a', ''])).toEqual(['A', 'b']);
  });
});

describe('W3C Web Annotation export', () => {
  it('carries the quote and position as selectors refining the part', () => {
    const a = toWebAnnotation(hl({ comment: 'why', tags: ['t'] })) as any;
    expect(a.type).toBe('Annotation');
    expect(a.motivation).toBe('commenting');
    expect(a.target.source).toBe('/d/p1');
    expect(a.target.selector).toEqual({
      type: 'FragmentSelector', value: 'part=body',
      refinedBy: [
        { type: 'TextQuoteSelector', exact: 'the pilot covers three sites', prefix: 'said that ', suffix: ' this year' },
        { type: 'TextPositionSelector', start: 10, end: 38 },
      ],
    });
    expect(a.body).toEqual([{ type: 'TextualBody', purpose: 'commenting', value: 'why' }, { type: 'TextualBody', purpose: 'tagging', value: 't' }]);
  });
  it('targets the whole part for a kept page', () => {
    const a = toWebAnnotation(hl({ target: { ...target(), part: 'title', whole: true } })) as any;
    expect(a.motivation).toBe('highlighting');
    expect(a.target.selector).toEqual({ type: 'FragmentSelector', value: 'part=title' });
  });
});

describe('settings', () => {
  it('default to a colour of the palette and to showing a page\'s other highlights', () => {
    expect(SettingsSchema.parse({})).toEqual(DEFAULT_SETTINGS);
    expect(PALETTE).toContain(DEFAULT_SETTINGS.color);
    expect(DEFAULT_SETTINGS.showOthers).toBe(true);
  });
  it('refuse a colour outside the palette', () => {
    expect(SettingsSchema.safeParse({ color: 'red; background: url(x)' }).success).toBe(false);
  });
});

describe('a patch', () => {
  it('holds only the fields that were sent', () => {
    expect(HighlightPatchSchema.parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' });
    expect(HighlightPatchSchema.parse({})).toEqual({});
  });
  it('clears a note, the tags or the colour when that is what was sent', () => {
    expect(HighlightPatchSchema.parse({ comment: '', tags: [], color: null })).toEqual({ comment: '', tags: [], color: null });
  });
  it('keeps the limits of a highlight, and the highlight its defaults', () => {
    expect(HighlightPatchSchema.safeParse({ tags: [''] }).success).toBe(false);
    expect(HighlightPatchSchema.safeParse({ name: '' }).success).toBe(false);
    expect(HighlightSchema.parse({ id: 'a1', name: 'n', target: target(), created: 'x' })).toMatchObject({ comment: '', tags: [] });
  });
});
