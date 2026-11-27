/**
 * The model: what a highlight is, how it is named, searched and exported.
 *
 * A highlight is a (reference, metadata) pair. The reference is a `Target`: a page
 * (`source`), a named region of it (`part`), and inside that region a quote with its
 * context plus the position it was taken at, the two W3C Web Annotation text
 * selectors. The metadata is a name, tags, a comment and a colour. A target marked
 * `whole` is the entire part: highlighting a page's whole title keeps the page itself,
 * and still finds it after the title is reworded.
 *
 * Nothing here touches the DOM or needs a schema library, so it runs in a page, in Node
 * and in a worker alike. `manicules/schema` holds the same shapes as Zod schemas (the
 * types below are derived from them); `manicules/dom` turns a selection into a target.
 */
import type { Highlight, Target } from './schema.js';

export type { Highlight, HighlightInput, Quote, Position, Settings, Source, Target } from './schema.js';

/** The colours a highlight may have. Each is legible under dark and light text (see `styles.css`). */
export const PALETTE = ['yellow', 'green', 'blue', 'pink', 'orange', 'purple'] as const;
export type Colour = (typeof PALETTE)[number];

/** The part a target sits in when the host names none. */
export const DEFAULT_PART = 'body';

/** What a reader gets before choosing anything. */
export const DEFAULT_SETTINGS: { color: Colour; showOthers: boolean } = { color: 'yellow', showOthers: true };

/** Longest text kept per field; a host's server should refuse more (`highlight.schema.json` says the same). */
export const LIMITS = { name: 200, comment: 10_000, exact: 20_000, context: 600, tag: 64, tags: 50 } as const;

/** What an id may be: 1 to 64 letters, digits, `-` or `_`, and not `settings` (the settings routes sit beside the ids). */
export const ID_PATTERN = /^(?!settings$)[A-Za-z0-9_-]{1,64}$/;
/** What a part's name may be. */
export const PART_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const NAME_SUFFIX = '-highlight-';

/**
 * The name a highlight gets when the reader gives none: `<page title>-highlight-<n>`,
 * `n` being the first number no highlight of that page uses yet.
 */
export function defaultName(title: string, existing: readonly Pick<Highlight, 'name'>[] = []): string {
  const stem = (title.trim() || 'page').slice(0, LIMITS.name - NAME_SUFFIX.length - 6) + NAME_SUFFIX;
  const used = new Set(existing.map((h) => h.name));
  let n = existing.length + 1;
  while (used.has(stem + n)) n++;
  return stem + n;
}

/**
 * A page address that is safe to put in a link: a relative address, or an http(s) one.
 * Anything else (a `javascript:` or `data:` address, one with control characters) is
 * refused: a stored highlight is data, and data never becomes a script.
 */
export function safeUrl(url: string | undefined | null): string {
  const u = (url ?? '').trim();
  if (!u || /[\u0000-\u001f\u007f\\]/.test(u)) return '';
  if (/^https?:\/\//i.test(u)) return u;
  return /^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//') ? '' : u;
}

/** Whether a highlight still has the name it was given by default (a list then shows its passage instead). */
export function hasDefaultName(h: Pick<Highlight, 'name'>): boolean {
  return /-highlight-\d+$/.test(h.name);
}

/** A new id: sortable by creation time, unique enough for one reader's collection. */
export function newId(now: number = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  return `h${now.toString(36)}${rand}`;
}

/** Trimmed, single-spaced, without duplicates (ignoring case), sorted; empty ones dropped. */
export function normalizeTags(tags: readonly string[] | string | undefined): string[] {
  const list = typeof tags === 'string' ? tags.split(',') : tags ?? [];
  const seen = new Map<string, string>();
  for (const raw of list) {
    const t = String(raw).replace(/\s+/g, ' ').trim().slice(0, LIMITS.tag);
    if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).slice(0, LIMITS.tags);
}

/**
 * A complete highlight from what the caller has: a target, and whatever the reader
 * typed. `existing` is the page's other highlights, for the default name.
 */
export function newHighlight(
  input: { target: Target; name?: string; comment?: string; tags?: readonly string[] | string; color?: Colour | null; id?: string },
  { existing = [], now = new Date() }: { existing?: readonly Pick<Highlight, 'name'>[]; now?: Date } = {},
): Highlight {
  const { source } = input.target;
  const h: Highlight = {
    id: input.id ?? newId(now.getTime()),
    name: input.name?.trim().slice(0, LIMITS.name) || defaultName(source.title ?? source.id, existing),
    target: { ...input.target, part: input.target.part ?? DEFAULT_PART },
    comment: (input.comment ?? '').slice(0, LIMITS.comment),
    tags: normalizeTags(input.tags),
    created: now.toISOString(),
  };
  if (input.color) h.color = input.color;
  return h;
}

/** The text a highlight is found by: its name, its passage, its comment, its tags and its page's title. */
export function searchText(h: Highlight): string {
  return [h.name, h.target.quote?.exact ?? '', h.comment ?? '', (h.tags ?? []).join(' '), h.target.source.title ?? '']
    .join('\n')
    .toLowerCase();
}

/** Whether every word of `query` appears in the highlight (case ignored). An empty query matches. */
export function matches(h: Highlight, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = searchText(h);
  return words.every((w) => text.includes(w));
}

export interface Query {
  /** Words that must all appear (see `matches`). */
  search?: string;
  /** Only highlights of this page (`target.source.id`). */
  source?: string;
  /** Only highlights carrying this tag (case ignored). */
  tag?: string;
}

/** The highlights a query selects, newest first. */
export function searchHighlights(highlights: readonly Highlight[], query: Query | string = {}): Highlight[] {
  const q = typeof query === 'string' ? { search: query } : query;
  const tag = q.tag?.toLowerCase();
  return highlights
    .filter((h) => (!q.source || h.target.source.id === q.source)
      && (!tag || (h.tags ?? []).some((t) => t.toLowerCase() === tag))
      && matches(h, q.search ?? ''))
    .sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0));
}

/** Every tag in use with how many highlights carry it, most used first. */
export function tagCounts(highlights: readonly Highlight[]): { tag: string; count: number }[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const h of highlights) {
    for (const t of h.tags ?? []) {
      const key = t.toLowerCase();
      const c = counts.get(key) ?? { tag: t, count: 0 };
      c.count++;
      counts.set(key, c);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/**
 * The highlight as a W3C Web Annotation (JSON-LD), for any tool that reads them.
 * The part becomes a fragment, refined by the quote and position selectors.
 */
export function toWebAnnotation(h: Highlight): Record<string, unknown> {
  const { source, part, quote, position, whole } = h.target;
  const text: Record<string, unknown>[] = [];
  if (quote && !whole) {
    text.push({ type: 'TextQuoteSelector', exact: quote.exact, ...(quote.prefix ? { prefix: quote.prefix } : {}), ...(quote.suffix ? { suffix: quote.suffix } : {}) });
    if (position) text.push({ type: 'TextPositionSelector', start: position.start, end: position.end });
  }
  const fragment: Record<string, unknown> = { type: 'FragmentSelector', value: `part=${part ?? DEFAULT_PART}` };
  if (text.length) fragment.refinedBy = text.length === 1 ? text[0] : text;
  const body: Record<string, unknown>[] = [];
  if (h.comment) body.push({ type: 'TextualBody', purpose: 'commenting', value: h.comment });
  for (const t of h.tags ?? []) body.push({ type: 'TextualBody', purpose: 'tagging', value: t });
  return {
    '@context': 'http://www.w3.org/ns/anno.jsonld',
    id: `urn:manicules:${h.id}`,
    type: 'Annotation',
    motivation: h.comment ? 'commenting' : 'highlighting',
    created: h.created,
    ...(h.modified ? { modified: h.modified } : {}),
    'dcterms:title': h.name,
    body,
    target: { source: source.url ?? source.id, ...(source.title ? { 'dcterms:title': source.title } : {}), selector: fragment },
  };
}
