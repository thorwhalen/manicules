import { existsSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';

/**
 * What only a browser can show: a real selection, the CSS Custom Highlight API, layout.
 * The built script file is loaded into a static page with a store kept in the page, at
 * phone width. Skipped where the build or Chromium is missing (CI builds, and installs it).
 */
const BUNDLE = new URL('../dist/manicules.global.js', import.meta.url).pathname;
const STYLES = new URL('../dist/styles.css', import.meta.url).pathname;
const ready = existsSync(BUNDLE) && existsSync(chromium.executablePath());

const paragraphs = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `<p>Paragraph ${from + i}: plain words that fill the page so that it has to scroll a good way down.</p>`).join('');
const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:16px/1.5 sans-serif;margin:16px}</style></head>
<body><h1 id="title">Field notes</h1><article id="body"><p>The pilot covers three sites this year.</p>${paragraphs(1, 30)}<p>Far down, the marker sentence waits to be found.</p>${paragraphs(30, 60)}</article></body></html>`;

/** Mounts the widget over a store that lives in the page, seeded with `seed`. */
const MOUNT = `(seed, focus) => {
  const rows = new Map(seed.map((h) => [h.id, h]));
  window.store = {
    getList: async () => ({ data: [...rows.values()], total: rows.size }),
    getOne: async (id) => rows.get(id),
    create: async (h) => { rows.set(h.id, h); return h; },
    update: async (id, patch) => { const next = { ...rows.get(id), ...patch }; rows.set(id, next); return next; },
    delete: async (id) => { rows.delete(id); },
  };
  window.rows = rows;
  window.hl = Manicules.mount({
    source: { id: 'notes', title: 'Field notes', url: '/notes' },
    parts: { title: document.getElementById('title'), body: document.getElementById('body') },
    store: window.store, focus,
  });
  return window.hl.ready;
}`;
const PAINTED = `() => Object.fromEntries([...CSS.highlights].map(([name, hl]) => [name, [...hl].map((r) => r.toString())]))`;
const SELECT = `(words) => {
  const walker = document.createTreeWalker(document.getElementById('body'), NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const i = n.data.indexOf(words);
    if (i < 0) continue;
    const r = document.createRange();
    r.setStart(n, i); r.setEnd(n, i + words.length);
    getSelection().removeAllRanges(); getSelection().addRange(r);
    return true;
  }
  return false;
}`;

describe.skipIf(!ready)('in a browser, at phone width', { timeout: 60_000 }, () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  }, 60_000);
  const open = async (seed: unknown[] = [], focus: string | null = null) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    page = await context.newPage();
    await page.setContent(PAGE);
    await page.addStyleTag({ content: readFileSync(STYLES, 'utf8') });
    await page.addScriptTag({ path: BUNDLE });
    await page.evaluate(`(${MOUNT})(${JSON.stringify(seed)}, ${JSON.stringify(focus)})`);
  };
  const kept = (id: string, exact: string) => ({ id, name: `Field notes-highlight-${id}`, comment: '', tags: [], created: '2026-01-01T00:00:00.000Z', target: { source: { id: 'notes', title: 'Field notes' }, part: 'body', quote: { exact } } });

  it('a selection offers Highlight, one tap keeps it and draws it', async () => {
    await open();
    expect(await page.evaluate(`(${SELECT})('three sites')`)).toBe(true);
    await page.waitForSelector('.mn-pill:not([hidden])');
    await page.locator('.mn-pill').tap();
    await page.waitForSelector('.mn-card:not([hidden])');
    expect(await page.evaluate(`(${PAINTED})()`)).toMatchObject({ 'mn-yellow': ['three sites'] });
    expect(await page.evaluate('[...rows.values()].map((h) => h.name)')).toEqual(['Field notes-highlight-1']);
    // the note that it worked does not cover what was just kept
    const [markBottom, cardTop] = await page.evaluate(`[[...CSS.highlights.get('mn-yellow')][0].getBoundingClientRect().bottom, document.querySelector('.mn-card').getBoundingClientRect().top]`) as [number, number];
    expect(markBottom).toBeLessThanOrEqual(cardTop);
    await page.context().close();
  });

  it('a page opened on a highlight is scrolled to it, in the middle of what its card leaves free', async () => {
    await open([kept('1', 'three sites'), kept('2', 'the marker sentence waits')], '2');
    await page.waitForFunction(`CSS.highlights.has('mn-current')`);
    await page.waitForTimeout(900);
    const where = await page.evaluate(`(() => { const r = [...CSS.highlights.get('mn-current')][0].getBoundingClientRect(); return { middle: r.top + r.height / 2, cardTop: document.querySelector('.mn-card').getBoundingClientRect().top, text: [...CSS.highlights.get('mn-current')][0].toString() }; })()`) as { middle: number; cardTop: number; text: string };
    expect(where.text).toBe('the marker sentence waits');
    expect(Math.abs(where.middle - where.cardTop / 2)).toBeLessThan(40);
    expect((await page.evaluate(`(${PAINTED})()`) as Record<string, string[]>)['mn-yellow']!.sort()).toEqual(['the marker sentence waits', 'three sites']);
    await page.context().close();
  });

  it('a tap on a highlight opens its card, and a tap on plain page closes it', async () => {
    await open([kept('1', 'three sites')]);
    await page.waitForFunction(`CSS.highlights.has('mn-yellow')`);
    const [x, y] = await page.evaluate(`(() => { const r = [...CSS.highlights.get('mn-yellow')][0].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`) as [number, number];
    await page.touchscreen.tap(x, y);
    await page.waitForSelector('.mn-card:not([hidden])');
    await page.touchscreen.tap(200, 500);
    await page.waitForSelector('.mn-card', { state: 'hidden' });
    await page.context().close();
  });

  it('after a failed load the button can be tapped beside the message, and keeps a passage over two paragraphs once', async () => {
    await open();
    await page.evaluate(`(async () => {
      hl.destroy();
      const list = store.getList;
      let reads = 0;
      store.getList = async () => { if (++reads <= 2) throw new Error('offline'); return list(); };
      window.hl = Manicules.mount({ source: { id: 'notes', title: 'Field notes' }, parts: { body: document.getElementById('body') }, store });
      await hl.ready;
      const [a, b] = document.querySelectorAll('#body p');
      getSelection().setBaseAndExtent(a.firstChild, 4, b.firstChild, 9);
    })()`);
    await page.waitForSelector('.mn-status:not([hidden])');
    const pill = page.locator('.mn-pill');
    for (const reads of [2, 3]) {
      await page.waitForSelector('.mn-pill:not([hidden])');
      const [below, top] = await page.evaluate(`[document.querySelector('.mn-pill').getBoundingClientRect().bottom, document.querySelector('.mn-status').getBoundingClientRect().top]`) as [number, number];
      expect(below).toBeLessThanOrEqual(top);
      await pill.tap({ timeout: 5000 });
      if (reads === 2) await page.waitForSelector('.mn-status-error');
    }
    await page.waitForSelector('.mn-card:not([hidden])');
    await page.waitForTimeout(400); // the selection has settled
    expect(await page.evaluate('rows.size')).toBe(1);
    expect(await page.evaluate('getSelection().isCollapsed')).toBe(true);
    expect(await pill.isVisible()).toBe(false);
    await page.context().close();
  });

  it('the button stays clear of a message that sits above a docked card, and comes back down when it is closed', async () => {
    await open([kept('1', 'three sites')], '1');
    await page.waitForSelector('.mn-card-docked:not([hidden])');
    const boxes = () => page.evaluate(`['.mn-pill', '.mn-status', '.mn-card'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.bottom]; })`) as Promise<[number, number][]>;
    // a copy that fails shows the address: a long message
    await page.evaluate(`(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('no'); } }, configurable: true });
      hl.destroy();
      window.hl = Manicules.mount({ source: { id: 'notes', title: 'Field notes' }, parts: { body: document.getElementById('body') }, store, focus: '1', linkTo: () => 'https://example.test/' + 'a-long-address/'.repeat(14) });
      return hl.ready;
    })()`);
    await page.waitForSelector('.mn-card-docked:not([hidden])');
    await page.evaluate(`(${SELECT})('The pilot')`);
    await page.waitForSelector('.mn-pill:not([hidden])');
    // the message arrives while the button is up
    await page.evaluate(`[...document.querySelectorAll('.mn-card button')].find((b) => b.textContent === 'Copy link').click()`);
    await page.waitForSelector('.mn-status:not([hidden])');
    const [pill, status, card] = await boxes();
    expect(status![1]).toBeLessThanOrEqual(card![0]);
    expect(pill![1]).toBeLessThanOrEqual(status![0]);
    // with that much below, a selection further down sends the button to the top
    await page.evaluate(`(${SELECT})('Paragraph 7')`);
    await page.waitForSelector('.mn-pill-docked-top');
    await page.evaluate(`(${SELECT})('The pilot')`);
    await page.waitForSelector('.mn-pill:not(.mn-pill-docked-top)');
    await page.evaluate(`document.querySelector('.mn-status .mn-icon-btn').click()`);
    expect((await boxes())[0]![1]).toBeGreaterThan(844 - 24); // its usual place at the bottom, over the card
    await page.context().close();
  });
});
