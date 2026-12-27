// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, newHighlight, searchHighlights, type Highlight, type HighlightStore, type Settings, type SettingsStore } from '../src/index';
import { mountHighlightList, mountHighlights, type Mounted } from '../src/dom/index';

const PAGE = `
<div id="bar"></div>
<h1 id="title">Notes on a sourdough loaf</h1>
<article id="body">
  <p>We will ship the pilot in two weeks. The pilot covers three sites.</p>
  <p>A rye loaf takes 85 percent water, and the budget is fixed at 10k.</p>
</article>
<div id="list"></div>`;
const source = { id: 'doc-1', title: 'Bread notes', url: '/d/doc-1' };

/** A store in memory, recording what was asked of it. */
function memory(seed: Highlight[] = [], saved: Partial<Settings> = {}) {
  const rows = new Map(seed.map((h) => [h.id, h]));
  let settings = { ...DEFAULT_SETTINGS, ...saved };
  const calls: string[] = [];
  let failNext: string | null = null;
  const guard = (op: string) => {
    calls.push(op);
    if (failNext === op) {
      failNext = null;
      throw Object.assign(new Error('the server said no'), { status: 500 });
    }
  };
  const store: HighlightStore & { settings: SettingsStore } = {
    async getList(p) { guard('getList'); const data = searchHighlights([...rows.values()], p); return { data, total: data.length }; },
    async getOne(id) { return rows.get(id)!; },
    async create(h) { guard('create'); rows.set(h.id!, h as Highlight); return h as Highlight; },
    async update(id, patch) { guard('update'); const next = { ...rows.get(id)!, ...patch } as Highlight; rows.set(id, next); return next; },
    async delete(id) { guard('delete'); rows.delete(id); },
    settings: {
      async load() { return settings; },
      async save(patch) { calls.push('settings'); settings = { ...settings, ...patch }; return settings; },
    },
  };
  return { store, rows, calls, failOn: (op: string) => { failNext = op; }, settings: () => settings };
}

/** What the browser's highlight registry holds: name -> the text of each range. */
const painted = () => Object.fromEntries([...(window as any).CSS.highlights].map(([name, hl]: [string, any]) => [name, hl.ranges.map((r: Range) => r.toString())]));
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const text = (sel: string) => $(sel)?.textContent ?? '';
const click = (el: Element | null | undefined) => (el as HTMLElement).click();
const byLabel = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.mn-layer button')].find((b) => b.textContent === label);
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

function select(root: Element, words: string) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const i = n.data.indexOf(words);
    if (i < 0) continue;
    const r = document.createRange();
    r.setStart(n, i);
    r.setEnd(n, i + words.length);
    const sel = document.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    document.dispatchEvent(new Event('selectionchange'));
    vi.advanceTimersByTime(250);
    return;
  }
  throw new Error(`"${words}" not found`);
}

const kept = (exact: string, over: Partial<Highlight> = {}, at = '2026-11-20T10:00:00.000Z') =>
  ({ ...newHighlight({ target: { source, part: 'body', quote: { exact } } }, { now: new Date(at) }), ...over });

let mounted: Mounted | null = null;
function mount(m: ReturnType<typeof memory>, over: Parameters<typeof mountHighlights>[0] | object = {}) {
  mounted = mountHighlights({
    source,
    parts: { title: () => document.getElementById('title'), body: () => document.getElementById('body') },
    store: m.store,
    controls: document.getElementById('bar'),
    linkTo: (h) => `https://example.test/d/doc-1?h=${h.id}`,
    ...over,
  });
  return mounted;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = PAGE;
  (window as any).CSS = { highlights: new Map() };
  (window as any).Highlight = class { ranges: Range[]; priority = 0; constructor(...r: Range[]) { this.ranges = r; } };
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  mounted?.destroy();
  mounted = null;
  vi.useRealTimers();
});

describe('a page with highlights', () => {
  it('draws each in its colour, underlines the ones with a note, and counts them on the button', async () => {
    const m = memory([kept('three sites'), kept('85 percent', { color: 'green', comment: 'the number' }), { ...kept('elsewhere'), target: { source: { id: 'other' }, part: 'body', quote: { exact: 'budget' } } }]);
    await mount(m).ready;
    expect(painted()).toEqual({ 'mn-yellow': ['three sites'], 'mn-green': ['85 percent'], 'mn-noted': ['85 percent'] });
    expect(text('.mn-count')).toBe('2');
  });

  it('opens on the highlight asked for: its card, the focus mark, and the others still shown', async () => {
    const a = kept('three sites', { name: 'Sites' });
    const b = kept('85 percent', { name: 'Water', comment: 'the number' });
    await mount(memory([a, b]), { focus: b.id }).ready;
    expect(text('.mn-card-title')).toBe('Water');
    expect(text('.mn-note')).toBe('the number');
    expect(painted()['mn-focus']).toEqual(['85 percent']);
    expect(painted()['mn-yellow']).toEqual(['three sites', '85 percent']);
    vi.advanceTimersByTime(3000);
    expect(painted()['mn-focus']).toBeUndefined();
  });

  it('underlines the highlight whose card is open, for as long as it is', async () => {
    const a = kept('three sites');
    await mount(memory([a, kept('85 percent')]), { focus: a.id }).ready;
    vi.advanceTimersByTime(5000);
    expect(painted()['mn-current']).toEqual(['three sites']);
    click(document.getElementById('title'));
    expect(painted()['mn-current']).toBeUndefined();
  });

  it('closes the card on a tap that sends pointer events and no click (a phone, on plain page area), not on a drag', async () => {
    const a = kept('three sites');
    await mount(memory([a]), { focus: a.id }).ready;
    const title = document.getElementById('title')!;
    const pointer = (type: string, x: number, y: number) => {
      const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
      Object.defineProperty(e, 'pointerId', { value: 1 });
      title.dispatchEvent(e);
    };
    vi.advanceTimersByTime(1); // the event that opened the card is over
    pointer('pointerdown', 10, 10);
    pointer('pointerup', 10, 80); // the finger moved: a scroll
    expect($('.mn-card')!.hidden).toBe(false);
    pointer('pointerdown', 10, 10);
    pointer('pointerup', 12, 11);
    expect($('.mn-card')!.hidden).toBe(true);
  });

  it('hides the others when the reader set that default, keeps the one asked for, and shows them again on demand', async () => {
    const a = kept('three sites');
    const b = kept('85 percent');
    const hl = mount(memory([a, b], { showOthers: false }), { focus: b.id });
    await hl.ready;
    expect(painted()['mn-yellow']).toEqual(['85 percent']);
    hl.setShown(true);
    expect(painted()['mn-yellow']).toEqual(['three sites', '85 percent']);
    hl.setShown(false);
    expect(painted()['mn-yellow']).toEqual(['85 percent']);
  });

  it('waits for a part the host draws late before opening on the highlight asked for', async () => {
    const b = kept('85 percent', { name: 'Water' });
    document.getElementById('body')!.remove();
    const hl = mount(memory([b]), { focus: b.id });
    await hl.ready;
    expect($('.mn-card')!.hidden).toBe(true);
    document.getElementById('title')!.insertAdjacentHTML('afterend', '<article id="body"><p>A rye loaf takes 85 percent water.</p></article>');
    hl.refresh();
    expect(text('.mn-card-title')).toBe('Water');
    expect(painted()['mn-focus']).toEqual(['85 percent']);
  });

  it('opens its panel when the host asks (a menu entry instead of the button), and the click that asked does not close it', async () => {
    const hl = mount(memory([kept('three sites', { name: 'Sites' })]), { controls: null });
    await hl.ready;
    expect($('.mn-control')).toBeNull();
    const entry = document.createElement('button');
    entry.addEventListener('click', () => hl.showPanel());
    document.getElementById('bar')!.append(entry);
    click(entry);
    vi.advanceTimersByTime(10);
    expect($('.mn-card')!.hidden).toBe(false);
    expect(text('.mn-card-title')).toBe('Highlights on this page');
    expect(text('.mn-row-name')).toBe('Sites');
    click(document.getElementById('title'));
    expect($('.mn-card')!.hidden).toBe(true);
  });

  it('finds them again after the host redraws the text', async () => {
    const hl = mount(memory([kept('three sites')]));
    await hl.ready;
    document.getElementById('body')!.outerHTML = '<article id="body"><p>New intro.</p><p>It still covers three sites today.</p></article>';
    hl.refresh();
    expect(painted()['mn-yellow']).toEqual(['three sites']);
  });

  it('says so in the card when a passage is not on the page any more', async () => {
    const gone = kept('a sentence that was deleted', { name: 'Gone' });
    await mount(memory([gone]), { focus: gone.id }).ready;
    expect(painted()).toEqual({});
    expect(text('.mn-missing')).toContain('a sentence that was deleted');
  });
});

describe('walking the highlights without a pointer', () => {
  it('steps to the next and previous highlight in page order, wrapping at the ends', async () => {
    // kept in the opposite order to where they sit on the page
    const water = kept('85 percent', { name: 'Water' }, '2026-11-20T10:00:00.000Z');
    const sites = kept('three sites', { name: 'Sites' }, '2026-11-21T10:00:00.000Z');
    await mount(memory([water, sites]), { focus: sites.id }).ready;
    expect(text('.mn-card-title')).toBe('Sites');
    expect(text('.mn-walk')).toContain('1 of 2');
    click(document.querySelector('[aria-label="Next highlight"]'));
    expect(text('.mn-card-title')).toBe('Water');
    expect(text('.mn-walk')).toContain('2 of 2');
    click(document.querySelector('[aria-label="Next highlight"]'));
    expect(text('.mn-card-title')).toBe('Sites');
    click(document.querySelector('[aria-label="Previous highlight"]'));
    expect(text('.mn-card-title')).toBe('Water');
  });

  it('offers no walk when there is one highlight', async () => {
    const only = kept('three sites');
    await mount(memory([only]), { focus: only.id }).ready;
    expect($('.mn-walk')).toBeNull();
  });
});

describe('the Highlight button on a phone', () => {
  const phone = (bottom: number) => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width') || q.includes('coarse'), media: q, addEventListener() {}, removeEventListener() {} })) as never;
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    const rect = { top: bottom - 20, bottom, left: 0, right: 100, width: 100, height: 20, x: 0, y: bottom - 20, toJSON() {} };
    Range.prototype.getClientRects = (() => [rect]) as never;
    Range.prototype.getBoundingClientRect = (() => rect) as never;
  };

  it('docks at the bottom, and at the top when the selection ends where the bottom button would sit', async () => {
    await mount(memory()).ready;
    phone(300);
    select($('#body')!, 'three sites');
    expect($('.mn-pill')!.classList.contains('mn-pill-docked')).toBe(true);
    expect($('.mn-pill')!.classList.contains('mn-pill-docked-top')).toBe(false);
    phone(760);
    select($('#body')!, 'budget');
    expect($('.mn-pill')!.classList.contains('mn-pill-docked-top')).toBe(true);
  });
});

describe('keeping a selection', () => {
  it('offers Highlight on a selection inside the page, and one tap saves it under the default name', async () => {
    const m = memory([kept('three sites')]);
    await mount(m).ready;
    expect($('.mn-pill')!.hidden).toBe(true);
    select(document.getElementById('body')!, '85 percent water');
    expect($('.mn-pill')!.hidden).toBe(false);
    click($('.mn-pill'));
    await flush();
    const saved = [...m.rows.values()].find((h) => h.target.quote?.exact === '85 percent water')!;
    expect(saved.name).toBe('Bread notes-highlight-2');
    expect(saved.target).toMatchObject({ source, part: 'body' });
    expect(saved.target.quote!.prefix).toContain('A rye loaf takes');
    expect(painted()['mn-yellow']).toContain('85 percent water');
    expect(text('.mn-card-title')).toBe('Highlight saved');
    expect(text('.mn-brief-quote')).toBe('85 percent water'); // what was kept, not a machine-made name
    expect($('.mn-form')).toBeNull(); // nothing to fill in: the note is one tap away
    expect($('.mn-pill')!.hidden).toBe(true);
    expect(document.getSelection()!.isCollapsed).toBe(true);
  });

  it('still saves when the press itself collapses the selection before the click arrives (a slow touch)', async () => {
    const m = memory();
    await mount(m).ready;
    select(document.getElementById('body')!, 'three sites');
    const pill = $('.mn-pill')!;
    pill.dispatchEvent(new Event('pointerdown', { cancelable: true }));
    document.getSelection()!.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
    vi.advanceTimersByTime(400);
    expect(pill.hidden).toBe(false);
    click(pill);
    await flush();
    expect([...m.rows.values()].map((h) => h.target.quote!.exact)).toEqual(['three sites']);
    expect(pill.hidden).toBe(true);
  });

  it('puts the Highlight button away when a press on it is abandoned and nothing is selected any more', async () => {
    await mount(memory()).ready;
    select(document.getElementById('body')!, 'three sites');
    const pill = $('.mn-pill')!;
    pill.dispatchEvent(new Event('pointerdown', { cancelable: true }));
    document.getSelection()!.removeAllRanges();
    pill.dispatchEvent(new Event('pointercancel'));
    vi.advanceTimersByTime(400);
    expect(pill.hidden).toBe(true);
  });

  it('saves the note, tags, name and colour typed in the card, on Done', async () => {
    const m = memory();
    await mount(m).ready;
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    await flush();
    click(byLabel('Add a note or tags'));
    const [note, name, tags] = [$<HTMLTextAreaElement>('.mn-textarea')!, ...document.querySelectorAll<HTMLInputElement>('.mn-form input[type=text]')] as [HTMLTextAreaElement, HTMLInputElement, HTMLInputElement];
    note.value = 'why it matters';
    name.value = 'The sites';
    tags.value = 'later, Method';
    click($('.mn-colour-input[value=pink]'));
    $('.mn-form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    const [h] = [...m.rows.values()];
    expect([h!.comment, h!.name, h!.tags, h!.color]).toEqual(['why it matters', 'The sites', ['later', 'Method'], 'pink']);
    expect($('.mn-card')!.hidden).toBe(true);
    expect(painted()['mn-pink']).toEqual(['three sites']);
  });

  it('keeps what was typed when the card is closed another way (a tap outside)', async () => {
    const m = memory();
    await mount(m).ready;
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    await flush();
    click(byLabel('Add a note or tags'));
    vi.advanceTimersByTime(1); // the tap that opened the editor is over
    $<HTMLTextAreaElement>('.mn-textarea')!.value = 'typed, then tapped away';
    click(document.getElementById('title'));
    await flush();
    expect([...m.rows.values()][0]!.comment).toBe('typed, then tapped away');
  });

  it('puts "Highlight saved" away by itself, but never an editor someone opened', async () => {
    await mount(memory()).ready;
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    await flush();
    vi.advanceTimersByTime(7000);
    expect($('.mn-card')!.hidden).toBe(true);
    select(document.getElementById('body')!, '85 percent');
    click($('.mn-pill'));
    await flush();
    click(byLabel('Add a note or tags'));
    vi.advanceTimersByTime(60_000);
    expect($('.mn-card')!.hidden).toBe(false);
    expect($('.mn-textarea')).not.toBeNull();
  });

  it('offers nothing for a selection outside the page parts or across two of them', async () => {
    await mount(memory()).ready;
    const r = document.createRange();
    r.setStart(document.getElementById('title')!.firstChild!, 2);
    r.setEnd(document.querySelector('#body p')!.firstChild!, 6);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(r);
    document.dispatchEvent(new Event('selectionchange'));
    vi.advanceTimersByTime(250);
    expect($('.mn-pill')!.hidden).toBe(true);
  });

  it('takes the highlight back off the page and says why when the save fails, with a way to try again', async () => {
    const m = memory();
    await mount(m).ready;
    m.failOn('create');
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    await flush();
    expect(painted()).toEqual({});
    expect(text('.mn-status')).toContain('Could not save the highlight: the server said no');
    click(byLabel('Try again'));
    await flush();
    expect(m.rows.size).toBe(1);
    expect(painted()['mn-yellow']).toEqual(['three sites']);
  });
});

describe('a kept highlight', () => {
  it('is removed with an Undo that puts it back as it was', async () => {
    const a = kept('three sites', { name: 'Sites', comment: 'note' });
    const m = memory([a]);
    await mount(m, { focus: a.id }).ready;
    click(byLabel('Remove'));
    await flush();
    expect(m.rows.size).toBe(0);
    expect(painted()).toEqual({});
    expect(text('.mn-status')).toContain('“Sites” removed');
    click(byLabel('Undo'));
    await flush();
    expect(m.rows.get(a.id)).toEqual(a);
    expect(painted()['mn-yellow']).toEqual(['three sites']);
  });

  it('hands the undo to the host when it wants to offer it itself', async () => {
    const a = kept('three sites');
    const m = memory([a]);
    const onRemoved = vi.fn();
    await mount(m, { focus: a.id, onRemoved }).ready;
    click(byLabel('Remove'));
    await flush();
    expect($('.mn-status')!.hidden).toBe(true);
    await onRemoved.mock.calls[0]![1]();
    expect(m.rows.has(a.id)).toBe(true);
  });

  it('copies its link', async () => {
    const a = kept('three sites');
    const writeText = vi.fn(async () => {});
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText }, configurable: true });
    await mount(memory([a]), { focus: a.id }).ready;
    click(byLabel('Copy link'));
    await flush();
    expect(writeText).toHaveBeenCalledWith(`https://example.test/d/doc-1?h=${a.id}`);
  });
});

describe('the page\'s Highlights button', () => {
  it('lists the page\'s highlights, and a row brings its highlight into focus', async () => {
    const a = kept('three sites', { name: 'Sites' });
    await mount(memory([a, kept('85 percent', { name: 'Water' }, '2026-11-21T10:00:00.000Z')])).ready;
    click($('.mn-control'));
    expect([...document.querySelectorAll('.mn-row-name')].map((e) => e.textContent)).toEqual(['Water', 'Sites']);
    expect($('.mn-control')!.getAttribute('aria-expanded')).toBe('true');
    click(document.querySelectorAll('.mn-row')[1]);
    expect(text('.mn-card-title')).toBe('Sites');
    expect(painted()['mn-focus']).toEqual(['three sites']);
  });

  it('keeps the page by its title, once', async () => {
    const m = memory();
    await mount(m).ready;
    click($('.mn-control'));
    click(byLabel('Highlight this page'));
    await flush();
    const [h] = [...m.rows.values()];
    expect(h!.target).toMatchObject({ part: 'title', whole: true, quote: { exact: 'Notes on a sourdough loaf' } });
    expect(painted()['mn-yellow']).toEqual(['Notes on a sourdough loaf']);
    click(document.getElementById('bar'));
    click($('.mn-control'));
    expect(byLabel('Highlight this page')).toBeUndefined();
    expect(text('.mn-card')).toContain('This page is highlighted');
  });

  it('holds the two settings: the colour and whether a page shows all its highlights', async () => {
    const m = memory([kept('three sites')]);
    await mount(m).ready;
    click($('.mn-control'));
    click($('.mn-settings .mn-colour-input[value=blue]'));
    await flush();
    expect(m.settings().color).toBe('blue');
    expect(painted()).toEqual({ 'mn-blue': ['three sites'] });
    const boxes = document.querySelectorAll<HTMLInputElement>('.mn-card .mn-check');
    const others = boxes[boxes.length - 1]!;
    others.checked = false;
    others.dispatchEvent(new Event('change'));
    await flush();
    expect(m.settings().showOthers).toBe(false);
  });

  it('shows or hides the highlights on the page', async () => {
    await mount(memory([kept('three sites')])).ready;
    click($('.mn-control'));
    const show = $<HTMLInputElement>('.mn-card .mn-check')!;
    show.checked = false;
    show.dispatchEvent(new Event('change'));
    expect(painted()).toEqual({});
  });
});

describe('loading', () => {
  it('says when the reader must sign in', async () => {
    const m = memory();
    m.store.getList = async () => { throw Object.assign(new Error('401'), { status: 401 }); };
    await mount(m).ready;
    expect(text('.mn-status')).toContain('Sign in to keep highlights');
  });
  it('leaves nothing behind when destroyed', async () => {
    const hl = mount(memory([kept('three sites')]));
    await hl.ready;
    hl.destroy();
    mounted = null;
    expect(painted()).toEqual({});
    expect($('.mn-layer')).toBeNull();
    expect($('.mn-control')).toBeNull();
  });
});

describe('the list of every highlight', () => {
  const other = { ...kept('fixed at 10k', { name: 'Budget', tags: ['money'] }, '2026-11-22T10:00:00.000Z'), target: { source: { id: 'doc-2', title: 'Plan', url: '/d/doc-2?f=a.md' }, part: 'body', quote: { exact: 'fixed at 10k' } } };

  it('lists newest first with the passage, the note and the page, and links each to its page on that highlight', async () => {
    const a = kept('three sites', { name: 'Sites', comment: 'the table I wanted' });
    const list = mountHighlightList(document.getElementById('list')!, { store: memory([a, other]).store });
    await list.ready;
    expect([...document.querySelectorAll('.mn-item-name')].map((e) => e.textContent)).toEqual(['Budget', 'Sites']);
    const links = [...document.querySelectorAll<HTMLAnchorElement>('.mn-item-link')].map((l) => l.getAttribute('href'));
    expect(links).toEqual([`/d/doc-2?f=a.md&h=${other.id}`, `/d/doc-1?h=${a.id}`]);
    expect(text('.mn-item:last-child .mn-item-note')).toBe('the table I wanted');
    expect(text('.mn-item:last-child .mn-item-meta')).toContain('Bread notes');
    list.destroy();
  });

  it('leads with the passage when the name is only the default one, and says when the page itself was kept', async () => {
    const plain = kept('three sites');
    const page = { ...kept('Bread notes', {}, '2026-11-23T10:00:00.000Z'), target: { source, part: 'title', quote: { exact: 'Bread notes' }, whole: true } };
    const list = mountHighlightList(document.getElementById('list')!, { store: memory([plain, page]).store });
    await list.ready;
    expect(document.querySelector('.mn-item-name')).toBeNull();
    expect([...document.querySelectorAll('.mn-item-quote')].map((e) => e.textContent)).toEqual(['Bread notes', 'three sites']);
    expect(text('.mn-item:first-child .mn-item-meta')).toContain('Whole page');
    list.destroy();
  });

  it('filters as you type and by tag', async () => {
    const queries: unknown[] = [];
    const list = mountHighlightList(document.getElementById('list')!, { store: memory([kept('three sites', { name: 'Sites', comment: 'the table I wanted' }), other]).store, onQuery: (q) => queries.push(q) });
    await list.ready;
    const input = $<HTMLInputElement>('.mn-search')!;
    input.value = 'table wanted';
    input.dispatchEvent(new Event('input'));
    expect([...document.querySelectorAll('.mn-item-name')].map((e) => e.textContent)).toEqual(['Sites']);
    input.value = 'nothing like this';
    input.dispatchEvent(new Event('input'));
    expect(text('.mn-list-summary')).toBe('No highlight matches.');
    input.value = '';
    input.dispatchEvent(new Event('input'));
    click([...document.querySelectorAll('.mn-tagbar button')].find((b) => b.textContent === 'money1'));
    expect([...document.querySelectorAll('.mn-item-name')].map((e) => e.textContent)).toEqual(['Budget']);
    expect(queries.at(-1)).toEqual({ search: '', tag: 'money' });
    list.destroy();
  });

  it('says how to start when there is none', async () => {
    const list = mountHighlightList(document.getElementById('list')!, { store: memory().store });
    await list.ready;
    expect(text('.mn-list-summary')).toContain('No highlights yet');
    list.destroy();
  });

  it('removes one with an Undo', async () => {
    const m = memory([other]);
    const list = mountHighlightList(document.getElementById('list')!, { store: m.store });
    await list.ready;
    click($('.mn-row-remove'));
    await flush();
    expect(m.rows.size).toBe(0);
    click([...document.querySelectorAll<HTMLButtonElement>('.mn-list .mn-status button')].find((b) => b.textContent === 'Undo'));
    await flush();
    expect(m.rows.get(other.id)).toEqual(other);
    list.destroy();
  });
});

describe('what an independent review broke', () => {
  it('a default-named highlight is called by its passage, and its Name field is empty with the default as a hint', async () => {
    const a = kept('three sites');
    await mount(memory([a]), { focus: a.id }).ready;
    expect(text('.mn-card-title')).toBe('three sites');
    click(byLabel('Edit'));
    const name = document.querySelector<HTMLInputElement>('.mn-form input[type=text]')!;
    expect([name.value, name.placeholder]).toEqual(['', 'Bread notes-highlight-1']);
  });

  it('draws a new highlight even when the reader chose not to show a page\'s highlights', async () => {
    const m = memory([kept('three sites')], { showOthers: false });
    await mount(m).ready;
    expect(painted()).toEqual({});
    select(document.getElementById('body')!, '85 percent');
    click($('.mn-pill'));
    await flush();
    expect(painted()['mn-yellow']).toEqual(['85 percent']);
    mounted!.setShown(false); // and hides it when the reader says hide
    expect(painted()['mn-yellow']).toBeUndefined();
  });

  it('leaves another page\'s highlights alone when it is destroyed just after a save', async () => {
    const first = mount(memory());
    await first.ready;
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    await flush();
    first.destroy();
    const second = mount(memory([kept('85 percent')]));
    await second.ready;
    vi.advanceTimersByTime(10_000); // the first page's "saved" note would have closed by now
    expect(painted()['mn-yellow']).toEqual(['85 percent']);
  });

  it('ignores an answer that arrives after it was destroyed', async () => {
    const m = memory([kept('three sites')]);
    let release!: () => void;
    const held = new Promise<void>((ok) => { release = ok; });
    const list = m.store.getList.bind(m.store);
    m.store.getList = async (p) => { await held; return list(p); };
    const hl = mount(m);
    hl.destroy();
    mounted = null;
    release();
    await flush();
    expect(painted()).toEqual({});
    expect($('.mn-layer')).toBeNull();
  });

  it('with the whole body as the part, never finds a passage in its own card, nor offers to highlight it', async () => {
    const gone = kept('a sentence that was deleted', { name: 'Gone' });
    const hl = mount(memory([gone]), { parts: undefined, focus: gone.id });
    await hl.ready;
    expect(text('.mn-missing')).toContain('a sentence that was deleted');
    hl.refresh();
    expect(painted()).toEqual({});
    const r = document.createRange();
    r.selectNodeContents(document.querySelector('.mn-quote')!);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(r);
    document.dispatchEvent(new Event('selectionchange'));
    vi.advanceTimersByTime(250);
    expect($('.mn-pill')!.hidden).toBe(true);
  });

  it('carries a note typed while the save was failing into the retry', async () => {
    const m = memory();
    await mount(m).ready;
    let fail!: (e: Error) => void;
    const create = m.store.create.bind(m.store);
    m.store.create = () => new Promise((_ok, ko) => { fail = ko; });
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    await flush();
    click(byLabel('Add a note or tags'));
    $<HTMLTextAreaElement>('.mn-textarea')!.value = 'typed before the server answered';
    $('.mn-form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    m.store.create = create;
    fail(Object.assign(new Error('the server said no'), { status: 500 }));
    await flush();
    expect(text('.mn-status')).toContain('Could not save the highlight');
    click(byLabel('Try again'));
    await flush();
    expect([...m.rows.values()].map((h) => h.comment)).toEqual(['typed before the server answered']);
  });

  it('says nothing more when a highlight is removed before its failing save comes back', async () => {
    const m = memory();
    await mount(m).ready;
    let fail!: (e: Error) => void;
    m.store.create = () => new Promise((_ok, ko) => { fail = ko; });
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    await flush();
    click(byLabel('Remove'));
    fail(new Error('the server said no'));
    await flush();
    expect(painted()).toEqual({});
    expect($('.mn-status')!.hidden).toBe(true);
    expect(m.calls).not.toContain('delete');
  });

  it('opens the card as "not on this page" when the highlight\'s part is not one of this page\'s, or never appears', async () => {
    const elsewhere = { ...kept('three sites', { name: 'Other part' }), target: { source, part: 'transcript', quote: { exact: 'three sites' } } };
    await mount(memory([elsewhere]), { focus: elsewhere.id }).ready;
    expect(text('.mn-card-title')).toBe('Other part');
    expect(text('.mn-missing')).toContain('three sites');
    mounted!.destroy();
    document.getElementById('body')!.remove();
    const late = kept('85 percent', { name: 'Late' });
    await mount(memory([late]), { focus: late.id }).ready;
    expect($('.mn-card')!.hidden).toBe(true);
    vi.advanceTimersByTime(9000);
    expect(text('.mn-card-title')).toBe('Late');
  });

  it('keeps the settings unfolded while a colour is picked', async () => {
    await mount(memory([kept('three sites')])).ready;
    click($('.mn-control'));
    const details = () => document.querySelector<HTMLDetailsElement>('.mn-settings')!;
    details().open = true;
    details().dispatchEvent(new Event('toggle'));
    click($('.mn-settings .mn-colour-input[value=blue]'));
    await flush();
    expect(details().open).toBe(true);
    expect(document.activeElement?.getAttribute('value')).toBe('blue');
  });

  it('names a new highlight after the page\'s title as it is now', async () => {
    const m = memory();
    let title = 'Bread notes';
    await mount(m, { source: () => ({ ...source, title }) }).ready;
    title = 'Loaves, renamed';
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    await flush();
    const [h] = [...m.rows.values()];
    expect([h!.name, h!.target.source.title]).toEqual(['Loaves, renamed-highlight-1', 'Loaves, renamed']);
  });

  it('keeps no draft when told to keep none', async () => {
    const a = kept('three sites');
    await mount(memory([a]), { focus: a.id, drafts: null }).ready;
    click(byLabel('Edit'));
    const note = $<HTMLTextAreaElement>('.mn-textarea')!;
    note.value = 'x';
    note.dispatchEvent(new Event('input'));
    expect(window.sessionStorage.length + window.localStorage.length).toBe(0);
  });

  /** What a closed tab leaves behind: destroying the widget would save the note, so keep the draft aside and put it back. */
  const leaveTab = async () => {
    const kept = Object.entries(window.localStorage);
    mounted!.destroy();
    await flush();
    window.localStorage.clear();
    for (const [k, v] of kept) window.localStorage.setItem(k, v);
  };

  const typeNote = (text: string) => {
    const note = $<HTMLTextAreaElement>('.mn-textarea')!;
    note.value = text;
    note.dispatchEvent(new Event('input'));
  };

  it('keeps a typed note past the tab, puts a recent draft back as it was, and offers an old one with Restore', async () => {
    const a = kept('three sites');
    await mount(memory([a]), { focus: a.id }).ready;
    click(byLabel('Edit'));
    typeNote('half a thought');
    await leaveTab();
    expect(window.localStorage.length).toBe(1);
    // A reload a minute later: the editor opens on the draft.
    vi.advanceTimersByTime(60_000);
    document.body.innerHTML = PAGE;
    await mount(memory([a]), { focus: a.id }).ready;
    click(byLabel('Edit'));
    expect($<HTMLTextAreaElement>('.mn-textarea')!.value).toBe('half a thought');
    await leaveTab();
    // A day later: the editor opens on the saved note, with a Restore button.
    vi.advanceTimersByTime(24 * 3600 * 1000);
    document.body.innerHTML = PAGE;
    await mount(memory([a]), { focus: a.id }).ready;
    click(byLabel('Edit'));
    expect($<HTMLTextAreaElement>('.mn-textarea')!.value).toBe('');
    click(byLabel('Restore unsaved changes'));
    expect($<HTMLTextAreaElement>('.mn-textarea')!.value).toBe('half a thought');
  });

  it('drops a draft older than a week when the widget starts', async () => {
    const a = kept('three sites');
    await mount(memory([a]), { focus: a.id }).ready;
    click(byLabel('Edit'));
    typeNote('old');
    await leaveTab();
    vi.advanceTimersByTime(8 * 24 * 3600 * 1000);
    document.body.innerHTML = PAGE;
    await mount(memory([]), { focus: null }).ready;
    expect(window.localStorage.length).toBe(0);
  });

  it('opens the panel next to its control on a wide screen, not in a far corner', async () => {
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    await mount(memory([kept('three sites')])).ready;
    const control = $('.mn-control')!;
    control.getBoundingClientRect = () => ({ left: 500, right: 600, top: 10, bottom: 40, width: 100, height: 30, x: 500, y: 10, toJSON() {} }) as DOMRect;
    click(control);
    const card = $<HTMLElement>('.mn-card')!;
    expect(card.classList.contains('mn-card-side')).toBe(false);
    expect([card.style.left, card.style.top]).toEqual(['600px', '48px']);
  });

  it('keeps the panel under its control when the toolbar holding it would be covered, and skips a missing element', async () => {
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    const sizes = ['offsetHeight', 'offsetWidth'].map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)!] as const);
    for (const [k] of sizes) Object.defineProperty(HTMLElement.prototype, k, { get: () => 100, configurable: true });
    try {
      const bar = document.getElementById('bar')!;
      // the toolbar reaches below the button, where the panel goes; above it is clear
      bar.getBoundingClientRect = () => ({ left: 0, right: 800, top: 205, bottom: 400, width: 800, height: 195, x: 0, y: 205, toJSON() {} }) as DOMRect;
      await mount(memory([kept('three sites')]), { keepClear: () => [bar, null as never] }).ready;
      const control = $('.mn-control')!;
      control.getBoundingClientRect = () => ({ left: 500, right: 600, top: 210, bottom: 240, width: 100, height: 30, x: 500, y: 210, toJSON() {} }) as DOMRect;
      click(control);
      expect($<HTMLElement>('.mn-card')!.style.top).toBe('248px');
    } finally {
      for (const [k, d] of sizes) Object.defineProperty(HTMLElement.prototype, k, d);
    }
  });

  it.each([
    ['takes the other side of the passage when the first would cover a control of the page', [300, 400], { left: 0, top: 420 }, '190px'],
    ['stays under the passage when no control is in the way', [300, 400], { left: 0, top: 700 }, '410px'],
    ['stays under the passage when the control is only level with it, off to the side', [300, 400], { left: 500, top: 420 }, '410px'],
    ['follows its passage off the screen instead of sticking to an edge', [-200, -100], { left: 0, top: 700 }, '-90px'],
  ] as const)('%s', async (_, [from, to], at, top) => {
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    const box = (left: number, t: number, b: number) => ({ left, right: left + 100, top: t, bottom: b, width: 100, height: b - t, x: left, y: t, toJSON() {} }) as DOMRect;
    const { getClientRects, getBoundingClientRect } = Range.prototype;
    const sizes = ['offsetHeight', 'offsetWidth'].map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)!] as const);
    Range.prototype.getClientRects = (() => [box(0, from, to)]) as never;
    Range.prototype.getBoundingClientRect = (() => box(0, from, to)) as never;
    for (const [k] of sizes) Object.defineProperty(HTMLElement.prototype, k, { get: () => 100, configurable: true });
    try {
      const bar = document.body.appendChild(document.createElement('nav'));
      bar.getBoundingClientRect = () => box(at.left, at.top, at.top + 40);
      const a = kept('three sites');
      await mount(memory([a]), { focus: a.id, keepClear: () => [bar] }).ready;
      await flush();
      expect($<HTMLElement>('.mn-card')!.style.top).toBe(top);
    } finally {
      Object.assign(Range.prototype, { getClientRects, getBoundingClientRect });
      for (const [k, d] of sizes) Object.defineProperty(HTMLElement.prototype, k, d);
    }
  });

  it('tells a host when the panel or the editor opens as a sheet, and lets it close it', async () => {
    const a = kept('three sites');
    const calls: boolean[] = [];
    let close: () => void = () => {};
    await mount(memory([a]), { onSheet: (open: boolean, c: () => void) => { calls.push(open); close = c; } }).ready;
    click($('.mn-control')!);
    expect(calls).toEqual([true]);
    close();
    expect(calls).toEqual([true, false]);
    expect($('.mn-card')!.hasAttribute('hidden')).toBe(true);
  });

  it('the list never turns a stored address into a script', async () => {
    const bad = { ...kept('three sites'), target: { source: { id: 'x', title: 'X', url: 'javascript:alert(1)' }, part: 'body', quote: { exact: 'three sites' } } };
    const list = mountHighlightList(document.getElementById('list')!, { store: memory([bad]).store });
    await list.ready;
    expect(document.querySelector('.mn-item-link')!.getAttribute('href')).toBe('#');
    list.destroy();
  });
});

describe('pressing Highlight when the page\'s highlights could not be loaded', () => {
  /** A store whose next `n` reads fail. */
  const offline = (n: number, seed: Highlight[] = []) => {
    const m = memory(seed);
    const list = m.store.getList.bind(m.store);
    const state = { reads: 0 };
    m.store.getList = async (p) => { state.reads++; if (state.reads <= n) throw new Error('offline'); return list(p); };
    return { m, state };
  };
  const picked = () => document.getSelection()!.toString();

  it('loads them again, then keeps the passage beside the ones already there', async () => {
    const { m, state } = offline(1, [kept('85 percent')]);
    const hl = mount(m);
    await hl.ready;
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    await flush();
    await flush();
    expect(state.reads).toBe(2);
    expect(hl.highlights().map((h) => [h.target.quote!.exact, h.name])).toEqual([['85 percent', 'Bread notes-highlight-1'], ['three sites', 'Bread notes-highlight-2']]);
    expect(m.calls).toContain('create');
    expect(picked()).toBe('');
    expect($('.mn-status')!.hidden).toBe(true);
  });

  it('keeps the selection and its button, and says so, when they still cannot be loaded', async () => {
    const { m, state } = offline(2);
    const hl = mount(m);
    await hl.ready;
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    await flush();
    vi.advanceTimersByTime(250);
    expect(state.reads).toBe(2);
    expect(text('.mn-status')).toContain('offline');
    expect(picked()).toBe('three sites');
    expect($('.mn-pill')!.hidden).toBe(false);
    expect(m.calls).not.toContain('create');
    click($('.mn-pill')); // back online
    await flush();
    await flush();
    expect(hl.highlights().map((h) => h.target.quote!.exact)).toEqual(['three sites']);
  });

  it('keeps the selection when the first load fails after the press, one that a touch had collapsed included', async () => {
    const { m } = offline(1);
    mount(m);
    // the first load has not answered yet
    select(document.getElementById('body')!, 'three sites');
    $('.mn-pill')!.dispatchEvent(new Event('touchstart'));
    document.getSelection()!.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
    click($('.mn-pill'));
    await flush();
    vi.advanceTimersByTime(250);
    expect(picked()).toBe('three sites');
    expect($('.mn-pill')!.hidden).toBe(false);
  });

  it('leaves alone what the reader selected while waiting', async () => {
    const { m } = offline(1);
    let release!: () => void;
    const held = new Promise<void>((ok) => { release = ok; });
    const list = m.store.getList;
    let reads = 0;
    m.store.getList = async (p) => { if (++reads === 2) await held; return list(p); };
    const hl = mount(m);
    await hl.ready;
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    select(document.getElementById('body')!, '85 percent');
    release();
    await flush();
    await flush();
    vi.advanceTimersByTime(250);
    expect(hl.highlights().map((h) => h.target.quote!.exact)).toEqual(['three sites']);
    expect(picked()).toBe('85 percent');
    expect($('.mn-pill')!.hidden).toBe(false);
  });

  it('says that it is loading, and offers no button for another passage until it has', async () => {
    const m = memory();
    let release!: () => void;
    const held = new Promise<void>((ok) => { release = ok; });
    const list = m.store.getList.bind(m.store);
    m.store.getList = async (p) => { await held; return list(p); };
    const hl = mount(m);
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    expect(text('.mn-status')).toContain('Loading');
    select(document.getElementById('body')!, '85 percent');
    expect($('.mn-pill')!.hidden).toBe(true);
    release();
    await flush();
    await flush();
    vi.advanceTimersByTime(250);
    expect($('.mn-status')!.hidden).toBe(true);
    expect($('.mn-pill')!.hidden).toBe(false);
    expect(hl.highlights()).toHaveLength(1);
  });

  it('keeps nothing once it was destroyed', async () => {
    const m = memory();
    let release!: () => void;
    const held = new Promise<void>((ok) => { release = ok; });
    const list = m.store.getList.bind(m.store);
    // the first read fails, so the second is the press's own
    let reads = 0;
    m.store.getList = async (p) => { if (++reads === 1) throw new Error('offline'); await held; return list(p); };
    const hl = mount(m);
    await hl.ready;
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    hl.destroy();
    mounted = null;
    release();
    await flush();
    await flush();
    expect(m.calls).not.toContain('create');
    expect(hl.highlights()).toEqual([]);
  });

  it('keeps nothing when the host takes the widget down as the highlights arrive', async () => {
    const { m } = offline(1);
    let armed = false;
    const hl = mount(m, { onChange: () => { if (armed) hl.destroy(); } });
    await hl.ready;
    select(document.getElementById('body')!, 'three sites');
    armed = true;
    click($('.mn-pill'));
    await flush();
    await flush();
    mounted = null;
    expect(m.calls).not.toContain('create');
  });

  it('leaves the error up, whatever the words for loading are', async () => {
    const { m } = offline(2);
    await mount(m, { labels: { loading: 'Chargement', couldNotLoad: 'Chargement impossible' } }).ready;
    select(document.getElementById('body')!, 'three sites');
    click($('.mn-pill'));
    await flush();
    expect(text('.mn-status')).toContain('Chargement impossible');
    expect($('.mn-status')!.hidden).toBe(false);
  });

  it('offers the button again when the host\'s own error handler throws', async () => {
    const { m } = offline(2);
    let armed = false;
    mount(m, { onError: () => { if (armed) throw new Error('the host slipped'); } });
    await mounted!.ready;
    armed = true;
    const seen: unknown[] = [];
    const slipped = (e: unknown) => { seen.push(e); };
    process.on('unhandledRejection', slipped);
    try {
      select(document.getElementById('body')!, 'three sites');
      click($('.mn-pill'));
      await flush();
      vi.advanceTimersByTime(250);
      expect($('.mn-pill')!.hidden).toBe(false);
      vi.useRealTimers();
      await new Promise((ok) => setTimeout(ok, 20)); // the host's error is still reported, not swallowed
      expect(seen.map((e) => (e as Error).message)).toContain('the host slipped');
    } finally {
      process.off('unhandledRejection', slipped);
    }
  });
});

describe('options used for a second mount', () => {
  it('still tell the host which highlight is open, after the first was destroyed with a card open', async () => {
    const a = kept('three sites');
    const seen: (string | null)[] = [];
    const opts = { focus: a.id, onFocusChange: (id: string | null) => { seen.push(id); } };
    const own = {
      source, parts: { body: () => document.getElementById('body') }, store: memory([a]).store, ...opts,
    };
    const first = mountHighlights(own);
    await first.ready;
    expect($('.mn-card')!.hidden).toBe(false);
    first.destroy();
    expect(seen).toEqual([]); // leaving the page is not the reader closing the card
    mounted = mountHighlights(own);
    await mounted.ready;
    vi.advanceTimersByTime(1); // the event that opened the card is over
    click(document.getElementById('title'));
    expect(seen).toEqual([null]);
  });
});
