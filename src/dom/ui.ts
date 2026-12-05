/**
 * Small DOM helpers shared by the widget and the list: an element builder, the pressed
 * state every tappable thing gets, the words shown to the reader, and the icons.
 */
import { PALETTE, type Colour, type Highlight } from '../model.js';

type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | number | boolean | null | undefined | ((e: any) => void)>;

/** `h('button', {class: 'x', onclick}, 'Save')`: an element with attributes, listeners and children. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

/** Replace an element's children, skipping the absent ones. */
export function fill(el: Element, ...children: (Child | Child[])[]): void {
  el.replaceChildren(...children.flat().filter((c): c is Node | string => c != null && c !== false));
}

/** A button that shows it was pressed in the same frame (`data-pressed`), and acts on click. */
export function button(label: Child | Child[], attrs: Attrs = {}): HTMLButtonElement {
  const b = h('button', { type: 'button', ...attrs }, label);
  const off = () => b.removeAttribute('data-pressed');
  b.addEventListener('pointerdown', () => b.setAttribute('data-pressed', ''));
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) b.addEventListener(ev, off);
  return b;
}

/** Marks a control as busy (ignoring presses) while `work` runs. */
export async function pending<T>(el: HTMLElement, work: () => Promise<T>): Promise<T | undefined> {
  if (el.getAttribute('aria-busy') === 'true') return undefined;
  el.setAttribute('aria-busy', 'true');
  try {
    return await work();
  } finally {
    el.removeAttribute('aria-busy');
    el.removeAttribute('data-pressed');
  }
}

/** Every word the reader sees, so a host can reword or translate (`labels`). */
export const LABELS = {
  highlight: 'Highlight',
  highlightHint: 'Keep the selected text as a highlight',
  saved: 'Highlight saved',
  addNote: 'Add a note or tags',
  name: 'Name',
  note: 'Note',
  notePlaceholder: 'Why this matters (optional)',
  tags: 'Tags',
  tagsPlaceholder: 'comma, separated',
  colour: 'Colour',
  colourDefault: 'Your default colour',
  done: 'Done',
  save: 'Save',
  cancel: 'Cancel',
  edit: 'Edit',
  remove: 'Remove',
  copyLink: 'Copy link',
  linkCopied: 'Link copied',
  close: 'Close',
  undo: 'Undo',
  removed: (name: string) => `“${name}” removed`,
  restoreDraft: 'Restore unsaved changes',
  couldNotSave: 'Could not save the highlight',
  couldNotRemove: 'Could not remove the highlight',
  couldNotLoad: 'Could not load your highlights',
  couldNotUndo: 'Could not undo',
  retry: 'Try again',
  signIn: 'Sign in to keep highlights',
  panelTitle: 'Highlights on this page',
  panelButton: 'Highlights',
  show: 'Show highlights on the page',
  none: 'None yet. Select some text, then tap Highlight.',
  keepPage: 'Highlight this page',
  keepPageHint: 'Highlights the title, so the whole page is in your highlights list',
  pageKept: 'This page is highlighted',
  wholePage: 'The whole page',
  keptPage: 'Whole page',
  notFound: 'Not found on this page any more',
  notFoundLong: 'This passage is not on the page any more. What was highlighted:',
  settings: 'Settings',
  defaultColour: 'Highlight colour',
  showOthers: 'Show all of a page’s highlights when it opens',
  allHighlights: 'All highlights',
  search: 'Search highlights',
  searchPlaceholder: 'Search names, passages, notes, tags',
  loading: 'Loading…',
  finding: 'Finding the passage…',
  noMatches: 'No highlight matches.',
  noHighlights: 'No highlights yet. On any page, select some text and tap Highlight; highlight a title to keep the whole page.',
  count: (n: number) => (n === 1 ? '1 highlight' : `${n} highlights`),
  open: 'Open',
  previousHighlight: 'Previous highlight',
  nextHighlight: 'Next highlight',
  positionOf: (i: number, n: number) => `${i} of ${n}`,
  allTags: 'All',
};
export type Labels = typeof LABELS;

export const colourOf = (hl: Pick<Highlight, 'color'>, fallback: Colour): Colour => (hl.color && (PALETTE as readonly string[]).includes(hl.color) ? hl.color : fallback);

const svg = (paths: string) => {
  const span = document.createElement('span');
  span.className = 'mn-ico';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  return span;
};
/** A highlighter pen. Paths from Lucide (ISC licence, https://lucide.dev); see THIRD_PARTY_NOTICES.md. */
export const penIcon = () => svg('<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>');
/** A cross. Paths from Lucide (ISC licence, https://lucide.dev); see THIRD_PARTY_NOTICES.md. */
export const closeIcon = () => svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>');

/** A dot in a highlight's colour. */
export const swatch = (colour: Colour) => h('span', { class: `mn-swatch mn-bg-${colour}`, 'aria-hidden': 'true' });

/** A date a person reads: `27 Nov 2026`. */
export function shortDate(iso: string, locale?: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * One row of colour choices (radio buttons). `withDefault` is the reader's default colour
 * when "follow my default" is a choice (it is then the first one, drawn in that colour
 * with a dashed edge, and its value is `null`), or `null` when a colour must be picked.
 */
export function colourPicker(name: string, value: Colour | null, { withDefault, labels, onPick }: { withDefault: Colour | null; labels: Labels; onPick: (c: Colour | null) => void }): HTMLElement {
  const choices: (Colour | null)[] = withDefault ? [null, ...PALETTE] : [...PALETTE];
  return h('div', { class: 'mn-colours', role: 'radiogroup', 'aria-label': labels.colour },
    choices.map((c) => {
      const input = h('input', { type: 'radio', name, value: c ?? '', class: 'mn-colour-input', 'aria-label': c ?? labels.colourDefault, title: c ?? labels.colourDefault, onchange: () => onPick(c) });
      input.checked = c === value;
      return h('label', { class: 'mn-colour' }, input, c ? swatch(c) : h('span', { class: `mn-swatch mn-swatch-default mn-bg-${withDefault}`, 'aria-hidden': 'true' }));
    }));
}
