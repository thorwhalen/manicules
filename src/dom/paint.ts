/**
 * Painting: ranges drawn with the CSS Custom Highlight API.
 *
 * Nothing in the page's DOM is touched, so the host's own scripts (a table enhancer, a
 * copy button, a re-render) never meet a `<mark>` they did not write, and overlapping
 * highlights need no nesting. Each colour is one registered highlight
 * (`::highlight(mn-yellow)`, styled in `styles.css`); `mn-noted` underlines the ones
 * that carry a comment, `mn-current` underlines the one whose card is open, and `mn-focus`
 * flashes the one the reader came for.
 *
 * Where the API is missing (browsers before 2023-2025) nothing is drawn, and the
 * widget still lists, opens and scrolls to highlights.
 */
import { PALETTE, type Colour } from '../model.js';

export const HIGHLIGHT_PREFIX = 'mn-';
export const FOCUS = 'focus';
export const NOTED = 'noted';
export const CURRENT = 'current';

export interface Painted {
  id: string;
  range: Range;
  colour: Colour;
  noted: boolean;
}

interface HighlightRegistry {
  set(name: string, value: unknown): void;
  delete(name: string): boolean;
}

function registryOf(doc: Document): { registry: HighlightRegistry; make: (ranges: Range[]) => unknown } | null {
  const win = doc.defaultView as (Window & { CSS?: { highlights?: HighlightRegistry }; Highlight?: new (...r: Range[]) => unknown }) | null;
  const registry = win?.CSS?.highlights;
  const Ctor = win?.Highlight;
  if (!registry || !Ctor) return null;
  return { registry, make: (ranges) => new Ctor(...ranges) };
}

export function createPainter(doc: Document) {
  const api = registryOf(doc);
  let painted: Painted[] = [];
  let focused: string | null = null;
  let current: string | null = null;
  const names = [...PALETTE, NOTED, CURRENT, FOCUS].map((n) => HIGHLIGHT_PREFIX + n);
  /** The registry is the page's, shared by name: this painter removes only what it put there. */
  const mine = new Set<string>();

  const draw = () => {
    if (!api) return;
    const groups = new Map<string, Range[]>();
    const add = (name: string, r: Range) => groups.set(name, [...(groups.get(name) ?? []), r]);
    for (const p of painted) {
      add(HIGHLIGHT_PREFIX + p.colour, p.range);
      if (p.noted) add(HIGHLIGHT_PREFIX + NOTED, p.range);
      if (p.id === current) add(HIGHLIGHT_PREFIX + CURRENT, p.range);
      if (p.id === focused) add(HIGHLIGHT_PREFIX + FOCUS, p.range);
    }
    for (const name of names) {
      const ranges = groups.get(name);
      if (!ranges?.length) {
        if (mine.delete(name)) api.registry.delete(name);
        continue;
      }
      mine.add(name);
      const hl = api.make(ranges) as { priority?: number };
      // Where highlights overlap, the note's underline and the focus win over the plain colours.
      hl.priority = name === HIGHLIGHT_PREFIX + FOCUS ? 3 : name === HIGHLIGHT_PREFIX + CURRENT ? 2 : name === HIGHLIGHT_PREFIX + NOTED ? 1 : 0;
      api.registry.set(name, hl);
    }
  };

  return {
    /** Whether this browser can draw highlights at all. */
    supported: !!api,
    /** Replace everything drawn. */
    set(next: Painted[]) {
      painted = next;
      draw();
    },
    /** Flash one highlight as the one the reader came for (null: none). */
    focus(id: string | null) {
      focused = id;
      draw();
    },
    /** Mark one highlight as the one whose card is open (null: none). */
    current(id: string | null) {
      current = id;
      draw();
    },
    rangeOf: (id: string): Range | null => painted.find((p) => p.id === id)?.range ?? null,
    /** The highlights under a point of the viewport, the shortest (most specific) first. */
    at(x: number, y: number): string[] {
      const hits: { id: string; size: number }[] = [];
      for (const p of painted) {
        for (const r of Array.from(p.range.getClientRects?.() ?? [])) {
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            hits.push({ id: p.id, size: p.range.toString().length });
            break;
          }
        }
      }
      return hits.sort((a, b) => a.size - b.size).map((h) => h.id);
    },
    clear() {
      painted = [];
      focused = null;
      current = null;
      draw();
    },
  };
}

export type Painter = ReturnType<typeof createPainter>;

/**
 * Bring a range to the middle of the viewport (of whatever scrolls it). `inset` is how
 * much of the viewport's bottom is covered (a docked card): the middle is then the
 * middle of what is left.
 */
export function centre(range: Range, { smooth = true, inset = 0 }: { smooth?: boolean; inset?: number } = {}): void {
  const doc = range.startContainer.ownerDocument;
  const win = doc?.defaultView;
  if (!doc || !win) return;
  const el = range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement;
  const calm = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const behavior: ScrollBehavior = smooth && !calm ? 'smooth' : 'auto';
  // The element first (it scrolls every container in the way), then the range itself, which may be a
  // few lines of a long paragraph.
  el?.scrollIntoView?.({ block: 'center', behavior: 'auto' });
  const rect = range.getBoundingClientRect?.();
  if (!rect || (!rect.height && !rect.width)) return;
  const off = rect.top + rect.height / 2 - (win.innerHeight - inset) / 2;
  if (Math.abs(off) > 8) win.scrollBy({ top: off, behavior });
}
