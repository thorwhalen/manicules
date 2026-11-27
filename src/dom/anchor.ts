/**
 * Anchoring: from a selection to a target that survives edits, and back to a range.
 *
 * A page is a set of named parts (`{title, body}`, or just `{body}`); a highlight sits
 * in one of them. Inside the part the passage is recorded twice, as the two W3C Web
 * Annotation text selectors: its quote with the text before and after it, and the
 * position it was taken at. Finding it again tries the quote exactly, lets the context
 * choose between identical passages, falls back on the recorded position when the
 * context cannot, and matches approximately when the text was edited. The matching
 * itself is annoquest's anchoring core (see `scripts/vendor-anchor.sh`).
 */
import { describeQuote, findQuote, indexText, matchToRange, normalizeText, positionOf, type TextIndex } from '../vendor/annoquest-anchor.js';
import { LIMITS, type Target } from '../model.js';

/** A part: an element, or how to get it now (a host may redraw it, a title after a rename). */
export type PartRef = Element | (() => Element | null | undefined);
export type Parts = Record<string, PartRef>;

export interface AnchorOptions {
  /** Elements that are never part of a passage, wherever they sit: the widget's own card and panel. */
  ignore?: readonly Element[];
}

export const partElement = (ref: PartRef | undefined): Element | null => (typeof ref === 'function' ? ref() ?? null : ref ?? null);

/** What a selection is, minus the page it is on: the caller adds `source`. */
export type Described = Pick<Target, 'part' | 'quote' | 'position' | 'whole'>;
type Anchored = Pick<Target, 'part' | 'quote' | 'position' | 'whole'>;
type Span = { start: number; end: number; how: Located['how'] };

const indexPart = (el: Element, { ignore }: AnchorOptions): TextIndex =>
  indexText(el, ignore?.length ? { skip: (e) => ignore.includes(e) } : {});
const ignored = (node: Node, { ignore }: AnchorOptions): boolean => !!ignore?.some((el) => el.contains(node));

/**
 * The part a range belongs to, and the range inside it. Both ends in one part is the
 * plain case. A range that starts in a part and runs on over nothing but white space
 * (what a triple click selects: to the start of the next block) is cut back to the part,
 * and likewise at its start; a selection that really spans two parts is not one passage.
 */
function inOnePart(parts: Parts, range: Range, opts: AnchorOptions): { part: string; range: Range } | null {
  if (ignored(range.startContainer, opts) || ignored(range.endContainer, opts)) return null;
  for (const [part, ref] of Object.entries(parts)) {
    const el = partElement(ref);
    if (!el) continue;
    const startIn = el.contains(range.startContainer);
    const endIn = el.contains(range.endContainer);
    if (startIn && endIn) return { part, range };
    if (!startIn && !endIn) continue;
    const doc = el.ownerDocument;
    const spill = doc.createRange();
    const cut = range.cloneRange();
    if (startIn) {
      spill.selectNodeContents(el);
      spill.collapse(false);
      spill.setEnd(range.endContainer, range.endOffset);
      cut.setEnd(el, el.childNodes.length);
    } else {
      spill.setStart(range.startContainer, range.startOffset);
      spill.setEnd(el, 0);
      cut.setStart(el, 0);
    }
    return spill.toString().trim() ? null : { part, range: cut };
  }
  return null;
}

/** The part both ends of a range are in (see `describeRange` for a range that spills over white space), or null. */
export function partOf(parts: Parts, range: Range, opts: AnchorOptions = {}): string | null {
  return inOnePart(parts, range, opts)?.part ?? null;
}

/** Where a part's text starts and ends, without the spaces its block boundaries add. */
function bounds(text: string): { start: number; end: number } {
  const end = text.trimEnd().length;
  return { start: Math.min(text.length - text.trimStart().length, end), end };
}

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;
/** A cut by length can split a character outside the basic plane: drop the half it leaves at either end. */
function whole(text: string): string {
  let s = text;
  if (s && isLow(s.charCodeAt(0))) s = s.slice(1);
  if (s && isHigh(s.charCodeAt(s.length - 1))) s = s.slice(0, -1);
  return s;
}

/** Describe a range as a target. Null when it is empty, or not inside one part. */
export function describeRange(parts: Parts, range: Range, opts: AnchorOptions = {}): Described | null {
  const inside = inOnePart(parts, range, opts);
  if (!inside) return null;
  const { part } = inside;
  const index = indexPart(partElement(parts[part])!, opts);
  let start = positionOf(index, inside.range.startContainer, inside.range.startOffset);
  let end = positionOf(index, inside.range.endContainer, inside.range.endOffset);
  while (start < end && index.text[start] === ' ') start++;
  while (end > start && index.text[end - 1] === ' ') end--;
  if (end <= start) return null;
  if (end - start > LIMITS.exact) end = start + LIMITS.exact;
  if (isHigh(index.text.charCodeAt(end - 1))) end--;
  if (end <= start) return null;
  const described = describeQuote(index, start, end);
  const prefix = whole((described.prefix ?? '').slice(-LIMITS.context));
  const suffix = whole((described.suffix ?? '').slice(0, LIMITS.context));
  const quote = { exact: described.exact, ...(prefix ? { prefix } : {}), ...(suffix ? { suffix } : {}) };
  const all = bounds(index.text);
  return { part, quote, position: { start, end }, ...(start === all.start && end === all.end ? { whole: true } : {}) };
}

/** Describe a whole part: what keeping a page by its title records. */
export function describeWhole(parts: Parts, part: string, opts: AnchorOptions = {}): Described | null {
  const el = partElement(parts[part]);
  if (!el) return null;
  const { text } = indexPart(el, opts);
  const { start, end } = bounds(text);
  if (end <= start) return null;
  return { part, quote: { exact: whole(text.slice(start, Math.min(end, start + LIMITS.exact))) }, position: { start, end }, whole: true };
}

export interface Located {
  range: Range;
  /** `exact`: the passage is there verbatim; `fuzzy`: it was edited and this is the closest text; `whole`: the entire part. */
  how: 'exact' | 'fuzzy' | 'whole';
}

/** Which occurrence of `exact` starts nearest `at`, from 1. */
function occurrenceNear(index: TextIndex, exact: string, at: number): number | undefined {
  const needle = normalizeText(exact);
  let best: number | undefined;
  let bestGap = Infinity;
  let n = 0;
  for (let i = index.text.indexOf(needle); i !== -1; i = index.text.indexOf(needle, i + 1)) {
    n++;
    const gap = Math.abs(i - at);
    if (gap < bestGap) {
      bestGap = gap;
      best = n;
    }
  }
  return best;
}

/** Where a target is in an indexed part, or null when the passage is not there. */
function find(index: TextIndex, target: Anchored): Span | null {
  const all = bounds(index.text);
  if (all.end <= all.start) return null;
  if (target.whole || !target.quote) return { ...all, how: 'whole' };
  const occurrence = target.position ? occurrenceNear(index, target.quote.exact, target.position.start) : undefined;
  const found = findQuote(index, { ...target.quote, ...(occurrence ? { occurrence } : {}) });
  return found.ok ? { start: found.match.start, end: found.match.end, how: found.match.how } : null;
}

/** Find a target on the page as it is now. Null when its part is gone or the passage is not there. */
export function locate(parts: Parts, target: Anchored, opts: AnchorOptions = {}): Located | null {
  const el = partElement(parts[target.part]);
  if (!el) return null;
  const index = indexPart(el, opts);
  const span = find(index, target);
  return span ? { range: matchToRange(index, span, el.ownerDocument), how: span.how } : null;
}

/**
 * A locator for a page that is drawn again and again: `locateAll(items)` indexes each
 * part once per call, and remembers where each item was found for as long as its part's
 * text has not changed, so a redraw costs one walk of the text and no searching (a
 * passage that is gone is the costly case: an approximate search of the whole part).
 */
export function createLocator(parts: Parts, opts: AnchorOptions = {}) {
  const memo = new Map<string, { text: string; span: Span | null }>();
  return function locateAll(items: readonly { id: string; target: Anchored }[]): Map<string, Located | null> {
    const indexes = new Map<string, { el: Element; index: TextIndex } | null>();
    const out = new Map<string, Located | null>();
    for (const { id, target } of items) {
      let part = indexes.get(target.part);
      if (part === undefined) {
        const el = partElement(parts[target.part]);
        part = el ? { el, index: indexPart(el, opts) } : null;
        indexes.set(target.part, part);
      }
      if (!part) {
        out.set(id, null);
        continue;
      }
      const known = memo.get(id);
      const span = known && known.text === part.index.text ? known.span : find(part.index, target);
      memo.set(id, { text: part.index.text, span });
      out.set(id, span ? { range: matchToRange(part.index, span, part.el.ownerDocument), how: span.how } : null);
    }
    for (const id of memo.keys()) if (!out.has(id)) memo.delete(id);
    return out;
  };
}
