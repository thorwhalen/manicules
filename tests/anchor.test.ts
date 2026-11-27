// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { createLocator, describeRange, describeWhole, locate, type Parts } from '../src/dom/index';

const PAGE = `
<h1 id="title">Notes on a sourdough loaf</h1>
<article id="body">
  <p>We will ship the pilot in two weeks. The pilot covers three sites.</p>
  <table><tr><th>Loaf</th><th>Hydration</th></tr><tr><td>Rye</td><td>85 percent</td></tr></table>
  <p>Later: the pilot covers three sites, and the budget is “fixed” at 10k.</p>
  <ul><li>First point</li><li>Second <em>emphasised</em> point</li></ul>
</article>`;

let parts: Parts;
beforeEach(() => {
  document.body.innerHTML = PAGE;
  parts = { title: document.getElementById('title')!, body: document.getElementById('body')! };
});

/** A range over the n-th occurrence of `text` inside `root`. */
function rangeOf(root: Element, text: string, nth = 1): Range {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    for (let i = n.data.indexOf(text); i !== -1; i = n.data.indexOf(text, i + 1)) {
      if (++seen === nth) {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + text.length);
        return r;
      }
    }
  }
  throw new Error(`"${text}" (#${nth}) is not in one text node`);
}
const found = (target: ReturnType<typeof describeRange>) => locate(parts, target!);

describe('describeRange', () => {
  it('records the quote with its context, its position and its part', () => {
    const d = describeRange(parts, rangeOf(parts.body as Element, '85 percent'))!;
    expect(d.part).toBe('body');
    expect(d.quote!.exact).toBe('85 percent');
    expect(d.quote!.prefix!.endsWith('Rye ')).toBe(true);
    expect(d.position!.end - d.position!.start).toBe('85 percent'.length);
    expect(d.whole).toBeUndefined();
  });
  it('trims the spaces a sloppy selection takes along', () => {
    const p = (parts.body as Element).querySelector('p')!.firstChild as Text;
    const r = document.createRange();
    r.setStart(p, p.data.indexOf(' ship'));
    r.setEnd(p, p.data.indexOf('pilot in') + 'pilot '.length);
    expect(describeRange(parts, r)!.quote!.exact).toBe('ship the pilot');
  });
  it('spans elements (a selection across a list item and its emphasis)', () => {
    const li = (parts.body as Element).querySelectorAll('li')[1]!;
    const r = document.createRange();
    r.setStart(li.firstChild!, 0);
    r.setEnd(li.lastChild!, ' point'.length);
    expect(describeRange(parts, r)!.quote!.exact).toBe('Second emphasised point');
  });
  it('is null for an empty selection and for one that leaves its part', () => {
    const r = document.createRange();
    r.setStart(parts.title as Element, 0);
    r.setEnd((parts.body as Element).querySelector('p')!.firstChild!, 5);
    expect(describeRange(parts, r)).toBeNull();
    const empty = document.createRange();
    empty.setStart((parts.body as Element).querySelector('p')!.firstChild!, 3);
    expect(describeRange(parts, empty)).toBeNull();
  });
  it('cuts a triple click back to its part (it runs on to the start of the next block)', () => {
    const r = document.createRange();
    r.setStart((parts.title as Element).firstChild!, 0);
    r.setEnd(document.querySelector('#body p')!, 0);
    const d = describeRange(parts, r)!;
    expect([d.part, d.whole, d.quote!.exact]).toEqual(['title', true, 'Notes on a sourdough loaf']);
    const last = (parts.body as Element).querySelector('ul')!;
    document.body.insertAdjacentHTML('beforeend', '<footer id="after"><p>Outside the parts.</p></footer>');
    const r2 = document.createRange();
    r2.setStart(last.querySelector('li')!.firstChild!, 0);
    r2.setEnd(document.querySelector('#after p')!, 0);
    expect(describeRange(parts, r2)!.quote!.exact).toBe('First point Second emphasised point');
  });

  it('never leaves half of a character at the edge of the context', () => {
    document.getElementById('body')!.innerHTML = `<p>${'x'.repeat(30)}😀 and then the passage we want, followed by a tail 😀${'y'.repeat(40)}</p>`;
    const d = describeRange(parts, rangeOf(parts.body as Element, 'the passage we want'))!;
    for (const text of [d.quote!.prefix!, d.quote!.suffix!, d.quote!.exact]) expect(encodeURIComponent(text)).toBeTruthy(); // throws on half a character
    expect(found(d)!.range.toString()).toBe('the passage we want');
  });

  it('marks a selection of a whole part as whole', () => {
    const r = document.createRange();
    r.selectNodeContents(parts.title as Element);
    const d = describeRange(parts, r)!;
    expect([d.part, d.whole, d.quote!.exact]).toEqual(['title', true, 'Notes on a sourdough loaf']);
    expect(describeWhole(parts, 'title')).toEqual({ ...d, quote: { exact: d.quote!.exact } });
  });
});

describe('locate', () => {
  it('finds a passage again, word for word', () => {
    const got = found(describeRange(parts, rangeOf(parts.body as Element, '85 percent')))!;
    expect([got.how, got.range.toString()]).toEqual(['exact', '85 percent']);
  });
  it('tells two identical passages apart by their context', () => {
    const second = describeRange(parts, rangeOf(parts.body as Element, 'pilot covers three sites', 2))!;
    const got = found(second)!;
    expect(got.range.toString()).toBe('pilot covers three sites');
    expect(got.range.startContainer.parentElement!.textContent).toContain('Later:');
  });
  it('falls back on the recorded position when the context cannot choose', () => {
    document.getElementById('body')!.innerHTML = '<p>same same same same same same</p>';
    const fifth = describeRange(parts, rangeOf(parts.body as Element, 'same', 5))!;
    const got = locate(parts, { ...fifth, quote: { exact: 'same' } })!;
    expect(got.range.startOffset).toBe('same same same same '.length);
  });
  it('still finds it after text was added before it and a word of it was changed', () => {
    const d = describeRange(parts, rangeOf(parts.body as Element, 'the budget is “fixed” at 10k'))!;
    const body = document.getElementById('body')!;
    body.insertAdjacentHTML('afterbegin', '<p>A new opening paragraph, added later, that moves everything down.</p>');
    body.innerHTML = body.innerHTML.replace('the budget is “fixed” at 10k', 'the budget was “fixed” at 10k');
    const got = found(d)!;
    expect(got.how).toBe('fuzzy');
    expect(got.range.toString()).toContain('budget was “fixed” at 10k');
  });
  it('is null when the passage is gone, or its part is', () => {
    const d = describeRange(parts, rangeOf(parts.body as Element, '85 percent'))!;
    document.getElementById('body')!.innerHTML = '<p>Entirely different words now.</p>';
    expect(found(d)).toBeNull();
    expect(locate({ title: parts.title! }, d)).toBeNull();
  });
  it('keeps a whole part through a rewording (a kept page whose title was renamed)', () => {
    const d = describeWhole(parts, 'title')!;
    document.getElementById('title')!.textContent = 'A completely new title';
    const got = found(d)!;
    expect([got.how, got.range.toString()]).toEqual(['whole', 'A completely new title']);
  });
  it('leaves out what it is told to ignore, even inside a part', () => {
    const whole: Parts = { body: document.body };
    document.body.insertAdjacentHTML('beforeend', '<div id="overlay"><blockquote>a sentence that was deleted from the page</blockquote></div>');
    const overlay = document.getElementById('overlay')!;
    const target = { part: 'body', quote: { exact: 'a sentence that was deleted from the page' } };
    expect(locate(whole, target)).not.toBeNull(); // found in the overlay: the bug
    expect(locate(whole, target, { ignore: [overlay] })).toBeNull();
    const r = document.createRange();
    r.selectNodeContents(overlay.querySelector('blockquote')!);
    expect(describeRange(whole, r, { ignore: [overlay] })).toBeNull();
  });

  it('indexes each part once for many highlights, and searches again only when the text changed', () => {
    const locateAll = createLocator(parts);
    const items = [
      { id: 'a', target: describeRange(parts, rangeOf(parts.body as Element, '85 percent'))! },
      { id: 'gone', target: { part: 'body', quote: { exact: 'nothing like this is on the page at all' } } },
    ];
    const first = locateAll(items);
    expect([first.get('a')!.range.toString(), first.get('gone')]).toEqual(['85 percent', null]);
    const again = locateAll(items);
    expect(again.get('a')!.range.toString()).toBe('85 percent');
    document.getElementById('body')!.insertAdjacentHTML('beforeend', '<p>Added: nothing like this is on the page at all.</p>');
    expect(locateAll(items).get('gone')!.range.toString()).toBe('nothing like this is on the page at all');
  });

  it('follows a part that the host redraws (a part given as a function)', () => {
    const live: Parts = { body: () => document.getElementById('body') };
    const d = describeRange(live, rangeOf(document.getElementById('body')!, '85 percent'))!;
    document.getElementById('body')!.outerHTML = '<article id="body"><p>Redrawn: rye at 85 percent.</p></article>';
    expect(locate(live, d)!.range.toString()).toBe('85 percent');
  });
});
