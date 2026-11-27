/**
 * The list of every highlight, with search: the reader's way back to a passage.
 *
 *     mountHighlightList(document.querySelector('#highlights')!, {
 *       store: httpStore({ baseUrl: '/api/highlights' }),
 *       hrefOf: (h) => `/d/${h.target.source.id}?h=${h.id}`,
 *     });
 *
 * Typing filters at once, over names, passages, notes, tags and page titles (every word
 * must appear); the tags in use are one tap away. A row opens its page on the highlight.
 * The list is loaded once and filtered in the page: a personal collection is small, and a
 * search that answers as you type is worth more than one that asks a server.
 */
import { DEFAULT_SETTINGS, hasDefaultName, safeUrl, searchHighlights, tagCounts, type Highlight, type Settings } from '../model.js';
import { httpStore, type HighlightStore, type SettingsStore } from '../store.js';
import { LABELS, button, closeIcon, colourOf, fill, h, pending, shortDate, swatch, type Labels } from './ui.js';

export interface ListOptions {
  store?: HighlightStore & { settings?: SettingsStore };
  settings?: SettingsStore;
  /** The address that opens a highlight on its page. Default: the page's `url` with `?h=<id>`. */
  hrefOf?: (h: Highlight) => string;
  /** Called instead of following the link (a single-page app's router). */
  onOpen?: (h: Highlight, href: string, event: MouseEvent) => void;
  /** Called after a removal with a function that takes it back. When given, the list shows no Undo of its own. */
  onRemoved?: (h: Highlight, undo: () => Promise<void>) => void;
  onError?: (error: unknown) => boolean | void;
  /** What is searched for when the list opens (a `?q=` the host read from its address). */
  search?: string;
  /** The tag the list opens on. */
  tag?: string;
  /** Called when the search or the tag changes, so the host can keep them in its address. */
  onQuery?: (query: { search: string; tag: string }) => void;
  labels?: Partial<Labels>;
}

export interface MountedList {
  reload(): Promise<void>;
  ready: Promise<void>;
  destroy(): void;
}

const COUNT_PAUSE_MS = 500;

const defaultHref = (x: Highlight): string => {
  const url = safeUrl(x.target.source.url);
  return url ? `${url}${url.includes('?') ? '&' : '?'}h=${encodeURIComponent(x.id)}` : '#';
};

export function mountHighlightList(root: Element, opts: ListOptions = {}): MountedList {
  const L: Labels = { ...LABELS, ...opts.labels };
  const store = opts.store ?? httpStore();
  const settingsStore = opts.settings ?? (store as { settings?: SettingsStore }).settings;
  const hrefOf = opts.hrefOf ?? defaultHref;
  let all: Highlight[] = [];
  let settings: Settings = { ...DEFAULT_SETTINGS };
  let tag = (opts.tag ?? '').toLowerCase();
  let destroyed = false;

  const input = h('input', { class: 'mn-input mn-search', type: 'search', placeholder: L.searchPlaceholder, 'aria-label': L.search, value: opts.search ?? '', autocomplete: 'off', enterkeyhint: 'search' });
  const tagBar = h('div', { class: 'mn-tagbar', role: 'group', 'aria-label': L.tags });
  const summary = h('p', { class: 'mn-muted mn-meta mn-list-summary' });
  const rows = h('ul', { class: 'mn-list-rows' });
  // The status line is fixed at the bottom of the screen, like the widget's: an Undo for a row far
  // down the list is still in sight. A screen reader hears it, and the count, from a region of its own.
  const status = h('div', { class: 'mn-status', hidden: true });
  const polite = h('div', { class: 'mn-sr', role: 'status' });
  const box = h('div', { class: 'mn-list', 'aria-busy': 'true' }, input, tagBar, summary, rows, status, polite);
  root.append(box);

  const hush = () => { status.hidden = true; status.replaceChildren(); };
  const say = (message: string, action?: { label: string; run: () => void }) => {
    polite.textContent = message;
    fill(status,
      h('span', { class: 'mn-status-text' }, message),
      action ? button(action.label, { class: 'mn-btn mn-btn-strong', onclick: () => { hush(); action.run(); } }) : null,
      button(closeIcon(), { class: 'mn-btn mn-icon-btn', 'aria-label': L.close, onclick: hush }));
    status.hidden = false;
  };
  /** The count is announced once typing pauses, not once per letter. */
  let counting: ReturnType<typeof setTimeout> | undefined;
  const count = (text: string) => {
    summary.textContent = text;
    clearTimeout(counting);
    counting = setTimeout(() => { polite.textContent = text; }, COUNT_PAUSE_MS);
  };
  const fail = (what: string, error: unknown, retry?: () => void) => {
    if (opts.onError?.(error)) return;
    const unsigned = (error as { status?: number } | null)?.status === 401;
    say(unsigned ? L.signIn : `${what}: ${(error as Error)?.message ?? error}`, retry && !unsigned ? { label: L.retry, run: retry } : undefined);
  };

  function row(x: Highlight): HTMLElement {
    const href = hrefOf(x);
    const colour = colourOf(x, settings.color);
    const named = !hasDefaultName(x);
    const remove = button(L.remove, { class: 'mn-btn mn-row-remove', onclick: () => void pending(remove, () => removeOne(x)) });
    const pageKept = !!x.target.whole && x.target.part === 'title';
    return h('li', { class: 'mn-item' },
      h('a', { class: 'mn-item-link', href, onclick: (e: MouseEvent) => { if (opts.onOpen && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); opts.onOpen(x, href, e); } } },
        // A name the reader gave leads; a default one would only repeat the page's title below.
        named ? h('span', { class: 'mn-item-head' }, swatch(colour), h('strong', { class: 'mn-item-name' }, x.name)) : null,
        // the colour hugs the words, as on the page: a short passage is not a full-width slab
        x.target.quote?.exact ? h('span', { class: 'mn-item-quote' }, h('span', { class: `mn-mark mn-bg-${colour}` }, x.target.quote.exact)) : null,
        x.comment ? h('span', { class: 'mn-item-note' }, x.comment) : null),
      x.tags?.length ? h('div', { class: 'mn-tags' }, x.tags.map((t) => button(t, { class: 'mn-tag mn-tag-btn mn-tag-small', 'aria-pressed': String(t.toLowerCase() === tag), onclick: () => setTag(t.toLowerCase() === tag ? '' : t) }))) : null,
      h('div', { class: 'mn-item-foot' },
        h('span', { class: 'mn-muted mn-item-meta' }, [pageKept ? L.keptPage : '', x.target.source.title ?? x.target.source.id, shortDate(x.created)].filter(Boolean).join(' · ')),
        remove));
  }

  function render() {
    const found = searchHighlights(all, { search: input.value, tag });
    const counts = tagCounts(all);
    tagBar.replaceChildren(...(counts.length
      ? [button(L.allTags, { class: 'mn-tag mn-tag-btn', 'aria-pressed': String(!tag), onclick: () => setTag('') }),
        ...counts.map((c) => button([c.tag, h('span', { class: 'mn-tag-count' }, String(c.count))], { class: 'mn-tag mn-tag-btn', 'aria-pressed': String(c.tag.toLowerCase() === tag), onclick: () => setTag(c.tag.toLowerCase() === tag ? '' : c.tag) }))]
      : []));
    tagBar.hidden = !counts.length;
    rows.replaceChildren(...found.map(row));
    count(!all.length ? L.noHighlights : found.length ? L.count(found.length) : L.noMatches);
  }
  function setTag(next: string) {
    tag = next.toLowerCase();
    opts.onQuery?.({ search: input.value, tag });
    render();
  }
  input.addEventListener('input', () => {
    opts.onQuery?.({ search: input.value, tag });
    render();
  });

  async function removeOne(x: Highlight) {
    const at = all.indexOf(x);
    all = all.filter((y) => y !== x);
    render();
    const undo = async () => {
      try {
        const back = await store.create(x);
        all.splice(Math.min(Math.max(at, 0), all.length), 0, back?.id ? { ...x, ...back, id: x.id } : x);
        render();
      } catch (error) {
        fail(L.couldNotUndo, error, () => void undo());
      }
    };
    try {
      await store.delete(x.id);
      if (opts.onRemoved) opts.onRemoved(x, undo);
      else say(L.removed(hasDefaultName(x) ? x.target.quote?.exact?.slice(0, 60) || x.name : x.name), { label: L.undo, run: () => void undo() });
    } catch (error) {
      all.splice(Math.min(Math.max(at, 0), all.length), 0, x);
      render();
      fail(L.couldNotRemove, error, () => void removeOne(x));
    }
  }

  async function reload() {
    box.setAttribute('aria-busy', 'true');
    summary.textContent = L.loading;
    try {
      const [list, saved] = await Promise.all([store.getList({}), settingsStore ? settingsStore.load().catch(() => null) : null]);
      if (destroyed) return;
      all = list.data;
      if (saved) settings = { ...DEFAULT_SETTINGS, ...saved };
      hush();
      render();
    } catch (error) {
      if (destroyed) return;
      summary.textContent = '';
      fail(L.couldNotLoad, error, () => void reload());
    } finally {
      box.removeAttribute('aria-busy');
    }
  }

  return {
    reload,
    ready: reload(),
    destroy() {
      destroyed = true;
      clearTimeout(counting);
      box.remove();
    },
  };
}
