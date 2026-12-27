/**
 * The widget for one page: select text and keep it, see the page's highlights, open one.
 *
 *     const hl = mountHighlights({
 *       source: { id: 'doc-42', title: 'Field notes', url: '/d/doc-42' },
 *       parts: { title: document.querySelector('h1')!, body: document.querySelector('article')! },
 *       store: httpStore({ baseUrl: '/api/highlights' }),
 *       controls: document.querySelector('#toolbar')!,   // where the page's Highlights button goes
 *       focus: new URLSearchParams(location.search).get('h'),
 *     });
 *
 * What the reader gets: a Highlight button whenever text of the page is selected (one tap
 * saves; the name, note, tags and colour are optional and can be added at once or later);
 * the page's highlights drawn on it; a tap on one opens its card (note, tags, edit,
 * remove with undo); a Highlights button with their number that lists them, shows or
 * hides them, keeps the page by its title, and holds the two settings. A page opened on
 * one highlight (`focus`) is scrolled to it, centred, with its card open.
 */
import { DEFAULT_PART, DEFAULT_SETTINGS, hasDefaultName, newHighlight, normalizeTags, type Colour, type Highlight, type Settings, type Source } from '../model.js';
import { httpStore, type HighlightStore, type SettingsStore } from '../store.js';
import { createLocator, describeRange, describeWhole, partElement, type Described, type Located, type Parts } from './anchor.js';
import { createDrafts, DRAFT_FRESH_MS, type Drafts } from './drafts.js';
import { centre, createPainter } from './paint.js';
import { LABELS, button, closeIcon, colourOf, colourPicker, fill, h, penIcon, shortDate, swatch, type Labels } from './ui.js';

export interface MountOptions {
  /** The page: a stable id, its title (for default names and the list) and how to open it. A function when the title can change while the page is open (a rename). */
  source: Source | (() => Source);
  /** The regions a highlight may sit in. Default `{ body: document.body }`. A `title` part makes "keep this page" available. */
  parts?: Parts;
  /** Where highlights live. Default: the host's server, at `highlights` relative to the page. */
  store?: HighlightStore & { settings?: SettingsStore };
  /** Where the reader's settings live. Default: the store's own, else the defaults for this visit. */
  settings?: SettingsStore;
  /** An element that receives the page's Highlights button. Without it there is no button (and no panel). */
  controls?: Element | null;
  /** Extra classes for that button, so it looks like the host's own (`btn`). */
  controlClass?: string;
  /** The highlight to open on: scrolled to, centred, its card shown. */
  focus?: string | null;
  /** The address that opens a highlight, for Copy link. Without it there is no Copy link. */
  linkTo?: (h: Highlight) => string;
  /** The page listing every highlight, linked from the panel. */
  listHref?: string;
  /** Called instead of following a link of the widget's (a single-page app's router). */
  onNavigate?: (href: string) => void;
  /** Called when the highlight the reader is looking at changes (its card opened: the id; closed: null), so a host can keep it in its address. */
  onFocusChange?: (id: string | null) => void;
  /**
   * The page's own controls that the card should not cover when it can sit on the other side of
   * its passage. Default: the `controls` element; giving this replaces that default. Called at each placement.
   */
  keepClear?: () => Iterable<Element>;
  /** Called after a removal with a function that takes it back. When given, the widget shows no Undo of its own. */
  onRemoved?: (h: Highlight, undo: () => Promise<void>) => void;
  /** Called whenever the page's highlights change. */
  onChange?: (highlights: Highlight[]) => void;
  /** Called when the store refuses (401: the reader must sign in). Return true when handled. */
  onError?: (error: unknown) => boolean | void;
  /** Reworded or translated strings. */
  labels?: Partial<Labels>;
  /** Prefix of the keys an unsaved note is kept under for the visit (default `manicules`). */
  storageKey?: string;
  /** Where an unsaved note is kept while it is typed. Default: `localStorage` for a week (an old draft is offered with Restore, a recent one is put back as it was); `null` keeps none. */
  drafts?: Drafts | null;
  /**
   * Called when the panel or the editor opens as a sheet (`open` true) and when it closes (false),
   * with `close`, which closes it. A host with its own convention for sheets pushes a history
   * entry on open and calls `close` when the reader goes Back.
   */
  onSheet?: (open: boolean, close: () => void) => void;
}

export interface Mounted {
  /** Find the highlights again and redraw: call after the host redrew a part. */
  refresh(): void;
  /** Scroll to a highlight, centre it and open its card. */
  focus(id: string): void;
  /** The page's highlights, newest last. */
  highlights(): Highlight[];
  setShown(show: boolean): void;
  /** Open the page's panel (its highlights, show or hide, keep the page, settings): for a host that has its own menu entry instead of the button. */
  showPanel(): void;
  /** Resolves when the first load has finished (or failed). */
  ready: Promise<void>;
  destroy(): void;
}

const SELECTION_SETTLE_MS = 180;
const FOCUS_FLASH_MS = 2600;
/** How long "Highlight saved" stays when nobody touches it. */
const SAVED_NOTE_MS = 6000;
/** Space the bottom-docked Highlight button needs under the selection (its height, its margin and a gap); a selection ending lower moves the button to the top. */
const DOCK_CLEARANCE_PX = 48 + 18 + 12;
/** How long a page opened on a highlight waits for that highlight's part to be drawn before saying it is not there. */
const FOCUS_WAIT_MS = 8000;
const EXCERPT_CHARS = 140;
/** A page opened on a highlight says it is looking once this much time has passed without finding it. */
const FINDING_NOTE_MS = 1000;
const NARROW = '(max-width: 640px)';
const COARSE = '(pointer: coarse)';

export function mountHighlights(opts: MountOptions): Mounted {
  const doc = document;
  const win = window;
  const L: Labels = { ...LABELS, ...opts.labels };
  const parts: Parts = opts.parts ?? { [DEFAULT_PART]: doc.body };
  const store = opts.store ?? httpStore();
  const settingsStore: SettingsStore | undefined = opts.settings ?? (store as { settings?: SettingsStore }).settings;
  const sourceNow = (): Source => (typeof opts.source === 'function' ? opts.source() : opts.source);
  const sourceId = sourceNow().id;
  const drafts = opts.drafts === null ? createDrafts('', null) : opts.drafts ?? createDrafts(`${opts.storageKey ?? 'manicules'}:draft:${sourceId}`, undefined, { sweepPrefix: `${opts.storageKey ?? 'manicules'}:draft:` });

  let all: Highlight[] = [];
  let settings: Settings = { ...DEFAULT_SETTINGS };
  let shown = true;
  let focusId: string | null = opts.focus ?? null;
  /** The highlight to open on, until its part of the page has been drawn (a host may render its text late). */
  let pendingFocus: string | null = opts.focus ?? null;
  let located = new Map<string, Located | null>();
  /** Highlights kept during this visit: drawn even when the reader chose not to show a page's highlights. */
  const pinned = new Set<string>();
  let destroyed = false;
  let loaded = false;
  let loadError = false;
  /** Saves still on their way, by highlight id: an edit waits for its highlight's creation. */
  const inflight = new Map<string, Promise<unknown>>();
  /** Changes made to a highlight while its creation was on its way: carried into a retry if that creation fails. */
  const queued = new Map<string, Partial<Highlight>>();
  /** Highlights removed while their creation was on its way: a failed creation is then nobody's news. */
  const abandoned = new Set<string>();
  let flash: ReturnType<typeof setTimeout> | undefined;
  let pendingTimer: ReturnType<typeof setTimeout> | undefined;
  const painter = createPainter(doc);
  const mq = (query: string): boolean => win.matchMedia?.(query).matches ?? false;
  const rectsOf = (range: Range): DOMRect[] => Array.from(range.getClientRects?.() ?? []);
  const boxOf = (range: Range): DOMRect | null => range.getBoundingClientRect?.() ?? null;

  // ---- the layer: everything the widget draws outside the page's own elements --------------
  // The line a sighted reader sees, and two regions a screen reader hears: they exist, empty, from the
  // start (a region that appears together with its text is often not announced), one polite, one for errors.
  const status = h('div', { class: 'mn-status', hidden: true });
  const polite = h('div', { class: 'mn-sr', role: 'status' });
  const alert = h('div', { class: 'mn-sr', role: 'alert' });
  // Behind a docked editor or panel: a tap on the page closes it (keeping what was typed) and goes no
  // further, so a stray touch never follows a link or selects text in the middle of a note.
  const scrim = h('div', { class: 'mn-scrim', hidden: true });
  const pill = button([penIcon(), h('span', null, L.highlight)], { class: 'mn-pill', title: L.highlightHint, hidden: true });
  const card = h('section', { class: 'mn-card', role: 'dialog', 'aria-label': L.panelButton, tabindex: -1, hidden: true });
  const layer = h('div', { class: 'mn-layer' }, scrim, pill, card, status, polite, alert);
  doc.body.append(layer);
  // The layer may sit inside a part (the default part is the whole body): its own words are never a passage.
  const anchoring = { ignore: [layer] };
  const locateAll = createLocator(parts, anchoring);

  const fail = (what: string, error: unknown, retry?: () => void) => {
    if (opts.onError?.(error)) return;
    const unsigned = (error as { status?: number } | null)?.status === 401;
    say(unsigned ? L.signIn : `${what}: ${(error as Error)?.message ?? error}`, retry && !unsigned ? { label: L.retry, run: retry } : undefined, true);
  };

  // ---- status line (the one live region): a message, at most one action, a way to close it ------
  const announce = (message: string, isError = false) => { (isError ? alert : polite).textContent = message; };
  function say(message: string, action?: { label: string; run: () => void }, isError = false) {
    if (destroyed) return;
    announce(message, isError);
    fill(status,
      h('span', { class: 'mn-status-text' }, message),
      action ? button(action.label, { class: 'mn-btn mn-btn-strong', onclick: () => { hush(); action.run(); } }) : null,
      button(closeIcon(), { class: 'mn-btn mn-icon-btn', 'aria-label': L.close, onclick: hush }),
    );
    status.classList.toggle('mn-status-error', isError);
    status.hidden = false;
    placePill();
  }
  function hush() {
    status.hidden = true;
    status.replaceChildren();
    placePill();
  }

  // ---- finding and drawing ------------------------------------------------------------------
  const byId = (id: string) => all.find((x) => x.id === id);
  const visible = () => all.filter((x) => (shown || x.id === focusId || pinned.has(x.id)) && located.get(x.id));
  const excerpt = (text: string) => (text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS).trimEnd()}…` : text);
  /** What a highlight is called on screen: its name, or its passage when the name is only the default one. */
  const titleOf = (x: Highlight) => (!hasDefaultName(x) ? x.name : x.target.whole && x.target.part === 'title' ? L.wholePage : excerpt(x.target.quote?.exact ?? '') || x.name);

  function draw() {
    if (destroyed) return; // a late answer for a page the reader has left
    located = locateAll(all);
    painter.set(visible().map((x) => ({ id: x.id, range: located.get(x.id)!.range, colour: colourOf(x, settings.color), noted: !!x.comment })));
    drawControl();
    if (openPanel) renderPanel();
    opts.onChange?.([...all]);
    if (pendingFocus && loaded) {
      const hl = byId(pendingFocus);
      // Wait while its part is not on the page yet; once it is, found or not, open on it.
      if (!hl) pendingFocus = focusId = null;
      else if (!(hl.target.part in parts) || partElement(parts[hl.target.part])) {
        const id = pendingFocus;
        pendingFocus = null;
        api.focus(id);
      }
    }
  }

  // ---- the selection pill -------------------------------------------------------------------
  let picked: { described: Described; range: Range } | null = null;
  let settle: ReturnType<typeof setTimeout> | undefined;
  /** What was picked when a press on the pill began: a touch can collapse the selection before its click arrives. */
  let armed: { described: Described; range: Range } | null = null;
  /** A pick is waiting for the page's highlights to load: the selection is looked at again when they have, or could not be. */
  let waiting = false;

  function placePill() {
    if (pill.hidden || !picked) return;
    if (mq(COARSE) || mq(NARROW)) {
      pill.classList.add('mn-pill-docked');
      pill.style.removeProperty('left');
      pill.style.removeProperty('top');
      const end = rectsOf(picked.range).at(-1) ?? boxOf(picked.range);
      const message = status.hidden ? 0 : status.offsetHeight;
      layer.style.setProperty('--mn-status-h', `${message}px`);
      pill.classList.toggle('mn-pill-over-status', message > 0);
      const under = message && message + (card.classList.contains('mn-card-docked') && !card.hidden ? card.offsetHeight : 0);
      const keyboard = win.visualViewport ? Math.max(0, win.innerHeight - win.visualViewport.height - win.visualViewport.offsetTop) : 0;
      pill.classList.toggle('mn-pill-docked-top', !!end && end.bottom > win.innerHeight - keyboard - under - DOCK_CLEARANCE_PX);
      return;
    }
    pill.classList.remove('mn-pill-docked', 'mn-pill-docked-top');
    const rects = rectsOf(picked.range);
    const last = rects[rects.length - 1] ?? boxOf(picked.range);
    if (!last) return;
    const w = pill.offsetWidth || 120;
    const ht = pill.offsetHeight || 36;
    const left = Math.min(Math.max(8, last.right - w / 2), win.innerWidth - w - 8);
    const below = last.bottom + 8;
    pill.style.left = `${left}px`;
    pill.style.top = `${below + ht > win.innerHeight ? Math.max(8, last.top - ht - 8) : below}px`;
  }
  function hidePill() {
    picked = null;
    pill.hidden = true;
  }
  function onSelection() {
    clearTimeout(settle);
    settle = setTimeout(() => {
      if (armed || waiting) return; // a press on the pill is under way: it decides, not the selection it disturbed
      const sel = doc.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return hidePill();
      const range = sel.getRangeAt(0);
      const described = describeRange(parts, range, anchoring);
      if (!described) return hidePill();
      picked = { described, range: range.cloneRange() };
      pill.hidden = false;
      placePill();
    }, SELECTION_SETTLE_MS);
  }
  // A press on the pill must end in a highlight. Preventing the default keeps a mouse from clearing
  // the selection; a touch may clear it anyway, so the pick is held from the moment the press begins,
  // and the pill stays up until the press ends.
  const arm = () => { armed = picked; };
  const disarm = () => {
    if (!armed) return;
    armed = null;
    onSelection(); // the press came to nothing: look at the selection again
  };
  pill.addEventListener('pointerdown', (e) => { e.preventDefault(); arm(); });
  pill.addEventListener('touchstart', arm, { passive: true });
  pill.addEventListener('mousedown', (e) => e.preventDefault());
  pill.addEventListener('pointercancel', disarm);
  pill.addEventListener('pointerleave', disarm);
  pill.addEventListener('click', () => {
    const use = armed ?? picked;
    armed = null;
    if (!use) return;
    hidePill();
    if (!loaded) return void keepOnceLoaded(use);
    doc.getSelection()?.removeAllRanges();
    void keep(use.described);
  });
  /**
   * Picked before the page's highlights arrived, or after they failed to: keep it once they have (its
   * name counts them), loading them again if need be. The selection stays until then, so a load that
   * fails (`load` says so) leaves the reader with the passage selected and the button to press again.
   */
  async function keepOnceLoaded({ described, range }: { described: Described; range: Range }): Promise<void> {
    waiting = true;
    const sel = doc.getSelection();
    if (sel?.isCollapsed) { // the touch that pressed the button collapsed it
      sel.removeAllRanges();
      sel.addRange(range);
    }
    say(L.loading);
    const loadingNote = status.firstChild;
    if (loadError) api.ready = load();
    try {
      await api.ready;
    } finally {
      waiting = false;
      if (!destroyed) {
        if (status.firstChild === loadingNote) hush(); // no other message has taken its place
        onSelection();
      }
    }
    if (destroyed || !loaded) return;
    // By its ends, not its words: a browser spells a selection's line breaks its own way. Another passage is left alone.
    const now = sel?.rangeCount ? sel.getRangeAt(0) : null;
    if (now && !now.compareBoundaryPoints(Range.START_TO_START, range) && !now.compareBoundaryPoints(Range.END_TO_END, range)) sel!.removeAllRanges();
    void keep(described);
  }

  // ---- keeping, changing, removing ------------------------------------------------------------
  async function keep(described: Described, fields: Partial<Pick<Highlight, 'name' | 'comment' | 'tags' | 'color'>> = {}, id?: string): Promise<void> {
    // A retry keeps the id of the first try, so a note typed meanwhile (kept as a draft under it) is found again.
    const hl = newHighlight({ target: { source: sourceNow(), ...described }, ...fields, ...(id ? { id } : {}) }, { existing: all });
    all.push(hl);
    pinned.add(hl.id);
    draw();
    openCard(hl.id, { fresh: true });
    announce(L.saved);
    const saving = store.create(hl).then((saved) => {
      if (saved && saved.id) all = all.map((x) => (x.id === hl.id ? { ...x, ...saved, id: hl.id } : x));
      if (openCardId !== hl.id) drafts.forget(hl.id); // a retried save carried the note with it
    });
    inflight.set(hl.id, saving);
    try {
      await saving;
    } catch (error) {
      // What was typed on it meanwhile (the editor still open, or a change already queued) goes into the retry.
      const typed = { ...queued.get(hl.id), ...(openCardId === hl.id && dirty ? dirty() : null) } as typeof fields;
      all = all.filter((x) => x.id !== hl.id);
      pinned.delete(hl.id);
      // The draft of what was typed stays: only a save that worked, or the reader, may drop it.
      if (openCardId === hl.id) closeCard({ discard: true, keepDraft: true });
      draw();
      if (abandoned.has(hl.id)) drafts.forget(hl.id);
      else fail(L.couldNotSave, error, () => void keep(described, { ...fields, ...typed }, hl.id));
    } finally {
      inflight.delete(hl.id);
      queued.delete(hl.id);
      abandoned.delete(hl.id);
    }
  }

  /** A change as the editor's fields, so a save that failed can be picked up where it was. */
  const draftOf = (patch: Partial<Highlight>): Record<string, string> => ({
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.comment !== undefined ? { comment: patch.comment } : {}),
    ...(patch.tags !== undefined ? { tags: patch.tags.join(', ') } : {}),
  });

  async function change(id: string, patch: Partial<Highlight>): Promise<boolean> {
    const before = byId(id);
    if (!before) return false;
    all = all.map((x) => (x.id === id ? { ...x, ...patch } : x));
    draw();
    const creating = inflight.get(id);
    if (creating) {
      queued.set(id, { ...queued.get(id), ...patch });
      try {
        await creating;
      } catch {
        return false; // its creation failed: `keep` says so, and carries this change into the retry
      }
    }
    try {
      if (!byId(id)) return false;
      const saved = await store.update(id, patch);
      if (saved) all = all.map((x) => (x.id === id ? { ...x, ...saved, id } : x));
      return true;
    } catch (error) {
      all = all.map((x) => (x.id === id ? before : x));
      draw();
      // What was typed is still kept as a draft: Try again opens the editor on it.
      drafts.write(id, { ...drafts.read(id), ...draftOf(patch) });
      fail(L.couldNotSave, error, () => openCard(id, { editing: true }));
      return false;
    }
  }

  async function remove(id: string): Promise<void> {
    const hl = byId(id);
    if (!hl) return;
    const at = all.indexOf(hl);
    all = all.filter((x) => x.id !== id);
    if (focusId === id) focusId = null;
    if (openCardId === id) closeCard({ discard: true });
    draw();
    const creating = inflight.get(id);
    if (creating) {
      abandoned.add(id);
      try {
        await creating;
      } catch {
        return; // it was never saved: there is nothing to remove, and nothing to undo
      }
    }
    // Undo is offered at once, not when the server has answered: it waits for the removal, then puts it back.
    let removing: Promise<unknown> = Promise.resolve();
    let undone = false;
    const undo = async () => {
      undone = true;
      all.splice(Math.min(at, all.length), 0, hl); // back on the page at once
      draw();
      try {
        await removing.catch(() => undefined);
        const back = await store.create(hl).catch(async (error) => {
          // the removal had failed, so it is still there: nothing to put back
          if (await store.getOne(hl.id).then(() => true, () => false)) return hl;
          throw error;
        });
        if (back?.id) all = all.map((x) => (x.id === hl.id ? { ...hl, ...back, id: hl.id } : x));
        draw();
      } catch (error) {
        all = all.filter((x) => x.id !== hl.id);
        draw();
        fail(L.couldNotUndo, error, () => void undo());
      }
    };
    if (opts.onRemoved) opts.onRemoved(hl, undo);
    else say(L.removed(titleOf(hl)), { label: L.undo, run: () => void undo() });
    removing = store.delete(id);
    try {
      await removing;
    } catch (error) {
      if (undone) return; // the reader already took it back
      all.splice(Math.min(at, all.length), 0, hl);
      draw();
      fail(L.couldNotRemove, error, () => void remove(id));
    }
  }

  // ---- the card: one highlight's note and details, or its editor -------------------------------
  let openCardId: string | null = null;
  let openPanel = false;
  /** The editor's unsaved fields, committed when the card closes by any way but Cancel. */
  let dirty: (() => Partial<Highlight> | null) | null = null;
  let savedNote: ReturnType<typeof setTimeout> | undefined;

  /**
   * The top of a floating card: under `anchor`, else over it. When that covers one of `kept` (the
   * page's controls) and the other side is wholly on screen and clear, the other side.
   */
  function topBeside(anchor: DOMRect, left: number, w: number, ht: number, gap: number, kept: Element[]): number {
    const below = anchor.bottom + gap;
    const above = anchor.top - ht - gap;
    // not clamped to the screen: a card whose passage scrolls away goes with it
    const usual = below + ht <= win.innerHeight - 8 ? below : above >= 8 ? above : Math.max(8, win.innerHeight - ht - 8);
    const rects = kept.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
    const covers = (top: number) => rects.some((r) => r.left < left + w && r.right > left && r.top < top + ht && r.bottom > top);
    if (!covers(usual)) return usual;
    return [below, above].find((top) => top >= 8 && top + ht <= win.innerHeight - 8 && !covers(top)) ?? usual;
  }

  // only elements: a script-tag page's `querySelector` can hand back null for a control that is not there
  const keptClear = (): Element[] => [...(opts.keepClear?.() ?? (opts.controls ? [opts.controls] : []))].filter((el): el is Element => el instanceof Element);

  function placeCard() {
    if (card.hidden) return;
    const range = openCardId ? located.get(openCardId)?.range : null;
    const rect = range ? boxOf(range) : null;
    const anchor = openPanel && !mq(NARROW) && control ? control.getBoundingClientRect() : null;
    const beside = !!anchor && (anchor.width > 0 || anchor.height > 0);
    card.classList.toggle('mn-card-side', !mq(NARROW) && !rect && !beside);
    if (beside) {
      // The panel opens next to the control that opened it, not in a corner far from it.
      card.classList.remove('mn-card-docked');
      layer.style.removeProperty('--mn-card-h');
      const w = card.offsetWidth;
      const ht = card.offsetHeight;
      const left = Math.min(Math.max(8, anchor.right - w), win.innerWidth - w - 8);
      // The element holding the control that opened the panel is where the panel belongs, not something to avoid.
      const top = topBeside(anchor, left, w, ht, 8, keptClear().filter((el) => !el.contains(control)));
      card.style.left = `${left}px`;
      card.style.top = `${top}px`;
      return;
    }
    if (!mq(NARROW) && !rect) {
      // No passage to sit beside (the panel, or a highlight that is gone): a corner of a wide screen.
      card.classList.remove('mn-card-docked');
      card.style.removeProperty('left');
      card.style.removeProperty('top');
      layer.style.removeProperty('--mn-card-h');
      return;
    }
    if (mq(NARROW) || !rect) {
      card.classList.add('mn-card-docked');
      card.style.removeProperty('left');
      card.style.removeProperty('top');
      // the status line sits above a docked card, never under it
      layer.style.setProperty('--mn-card-h', `${card.offsetHeight}px`);
      return;
    }
    layer.style.removeProperty('--mn-card-h');
    card.classList.remove('mn-card-docked');
    const w = card.offsetWidth;
    const ht = card.offsetHeight;
    const left = Math.min(Math.max(8, rect.left), win.innerWidth - w - 8);
    const top = topBeside(rect, left, w, ht, 10, keptClear());
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }

  /** True for the rest of the event that opened the card: the click a host opened it from must not close it as it bubbles on. */
  let justOpened = false;

  /** What had focus before the card opened: it gets it back when the card closes. */
  let returnTo: HTMLElement | null = null;
  /** Android's Back (and any other "close this" gesture the browser knows) closes an editor or the panel. */
  let watcher: { destroy(): void } | null = null;
  let sheetOpen = false;
  const watch = (on: boolean) => {
    watcher?.destroy();
    watcher = null;
    if (on !== sheetOpen) {
      sheetOpen = on;
      opts.onSheet?.(on, () => { closeCard(); drawControl(); });
    }
    const Watcher = (win as unknown as { CloseWatcher?: new () => { onclose: (() => void) | null; destroy(): void } }).CloseWatcher;
    if (!on || !Watcher) return;
    try {
      const w = new Watcher();
      w.onclose = () => { watcher = null; closeCard(); drawControl(); };
      watcher = w;
    } catch { /* no user gesture to open it on: Escape and the close button still work */ }
  };

  function showCard(children: (Node | null)[], label: string, { takeFocus = true, modal = false }: { takeFocus?: boolean; modal?: boolean } = {}) {
    if (destroyed) return;
    if (card.hidden) {
      const active = doc.activeElement as HTMLElement | null;
      returnTo = active && active !== doc.body && !layer.contains(active) ? active : null;
    }
    card.toggleAttribute('data-modal', modal);
    watch(modal);
    justOpened = true;
    win.setTimeout(() => { justOpened = false; }, 0);
    card.classList.remove('mn-card-brief');
    card.replaceChildren(...children.filter((c): c is Node => !!c));
    card.setAttribute('aria-label', label);
    card.hidden = false;
    placeCard();
    scrim.hidden = !(modal && card.classList.contains('mn-card-docked'));
    // A keyboard user lands in the card; nothing in it is an input yet, so a phone shows no keyboard.
    if (takeFocus) card.focus?.({ preventScroll: true });
  }

  /** Bring a highlight out from under the docked card (or back onto the screen) when it is not in view. */
  function reveal(id: string) {
    const rect = located.get(id) ? boxOf(located.get(id)!.range) : null;
    if (!rect || (!rect.height && !rect.width)) return;
    const covered = card.classList.contains('mn-card-docked') ? card.offsetHeight : 0;
    if (rect.top < 8 || rect.bottom > win.innerHeight - covered - 8) centre(located.get(id)!.range, { inset: covered });
  }

  /** The highlight the reader is looking at, as last told to the host. */
  let told: string | null = opts.focus ?? null;
  /** Set while the widget is taken down: the reader left the page, they did not close the card. */
  let leaving = false;
  const tell = (id: string | null) => {
    if (id === told || leaving) return;
    told = id;
    opts.onFocusChange?.(id);
  };

  function closeCard({ discard = false, keepDraft = false }: { discard?: boolean; keepDraft?: boolean } = {}) {
    const id = openCardId;
    const hadFocus = layer.contains(doc.activeElement) || doc.activeElement === doc.body;
    watch(false);
    scrim.hidden = true;
    clearTimeout(savedNote);
    const patch = !discard && dirty ? dirty() : null;
    dirty = null;
    openCardId = null;
    openPanel = false;
    card.hidden = true;
    card.replaceChildren();
    painter.current(null);
    painter.focus(null);
    clearTimeout(flash);
    layer.style.removeProperty('--mn-card-h');
    if (id && patch) void change(id, patch).then((ok) => { if (ok) drafts.forget(id); });
    else if (id && !keepDraft) drafts.forget(id);
    if (id) tell(null);
    if (hadFocus && returnTo?.isConnected) returnTo.focus?.({ preventScroll: true });
    returnTo = null;
  }

  /** The page's located highlights in the order they appear on it. */
  const inPageOrder = (): string[] =>
    all
      .filter((x) => located.get(x.id))
      .sort((a, b) => located.get(a.id)!.range.compareBoundaryPoints(Range.START_TO_START, located.get(b.id)!.range))
      .map((x) => x.id);
  /** Previous and next highlight, in page order: the way through them without a pointer. Null when there is nothing to walk to. */
  function walker(id: string): HTMLElement | null {
    const order = inPageOrder();
    const at = order.indexOf(id);
    if (order.length < 2 || at < 0) return null;
    const go = (step: number) => {
      const to = order[(at + step + order.length) % order.length]!;
      openCard(to);
      reveal(to);
    };
    return h('div', { class: 'mn-walk' },
      button('‹', { class: 'mn-btn mn-icon-btn', 'aria-label': L.previousHighlight, title: L.previousHighlight, onclick: () => go(-1) }),
      h('span', { class: 'mn-muted mn-meta', 'aria-live': 'polite' }, L.positionOf(at + 1, order.length)),
      button('›', { class: 'mn-btn mn-icon-btn', 'aria-label': L.nextHighlight, title: L.nextHighlight, onclick: () => go(1) }));
  }
  function openCard(id: string, { editing = false, fresh = false }: { editing?: boolean; fresh?: boolean } = {}) {
    const hl = byId(id);
    if (!hl) return;
    if (openCardId && openCardId !== id) closeCard();
    else dirty = null;
    clearTimeout(savedNote);
    openCardId = id;
    if (!fresh) tell(id);
    painter.current(id);
    openPanel = false;
    const found = located.get(id);
    const close = button(closeIcon(), { class: 'mn-btn mn-icon-btn', 'aria-label': L.close, onclick: () => closeCard() });
    const colourNow = colourOf(hl, settings.color);
    const head = (title: string) => h('header', { class: 'mn-card-head' }, swatch(colourNow), h('strong', { class: 'mn-card-title' }, title), close);
    const missing = found ? null : h('div', { class: 'mn-missing' }, h('p', { class: 'mn-muted' }, L.notFoundLong), h('blockquote', { class: 'mn-quote' }, hl.target.quote?.exact ?? ''));

    if (!editing && fresh) {
      // Just kept: a short note that it worked, with the two things one may want next. It goes
      // away by itself, so reading carries on; the passage stays in view above it.
      showCard([
        head(L.saved),
        hl.target.quote?.exact ? h('p', { class: 'mn-brief-quote' }, h('span', { class: `mn-mark mn-bg-${colourNow}` }, hl.target.quote.exact)) : null,
        h('div', { class: 'mn-actions' },
          button(L.addNote, { class: 'mn-btn mn-btn-strong', onclick: () => openCard(id, { editing: true, fresh: true }) }),
          button(L.remove, { class: 'mn-btn mn-btn-danger', onclick: () => void remove(id) })),
      ], L.saved, { takeFocus: false });
      card.classList.add('mn-card-brief');
      placeCard();
      reveal(id);
      savedNote = setTimeout(() => {
        const busy = card.matches?.(':hover') || card.contains(doc.activeElement);
        if (openCardId === id && !dirty && !busy) closeCard();
      }, SAVED_NOTE_MS);
      return;
    }
    if (!editing) {
      showCard([
        head(titleOf(hl)),
        missing,
        hl.comment ? h('p', { class: 'mn-note' }, hl.comment) : null,
        hl.tags?.length ? h('p', { class: 'mn-tags' }, hl.tags.map((t) => h('span', { class: 'mn-tag' }, t))) : null,
        walker(id),
        h('div', { class: 'mn-actions' },
          button(L.edit, { class: 'mn-btn', onclick: () => openCard(id, { editing: true }) }),
          opts.linkTo ? button(L.copyLink, { class: 'mn-btn', onclick: () => void copy(opts.linkTo!(hl)) }) : null,
          button(L.remove, { class: 'mn-btn mn-btn-danger', onclick: () => void remove(id) }),
          h('span', { class: 'mn-muted mn-meta mn-when' }, shortDate(hl.created))),
      ], hl.name);
      return;
    }

    const stored = drafts.read(id);
    const written = drafts.when?.(id) ?? null;
    // A draft from this visit goes back into the editor as it was; an old one is offered, not imposed.
    const old = !!stored && written !== null && Date.now() - written > DRAFT_FRESH_MS;
    const draft = old ? null : stored;
    // A default name is shown as the placeholder: the field is for a name of the reader's own.
    const name = h('input', { class: 'mn-input', type: 'text', maxlength: 200, value: draft?.name ?? (hasDefaultName(hl) ? '' : hl.name), placeholder: hl.name, enterkeyhint: 'done', autocomplete: 'off' });
    const note = h('textarea', { class: 'mn-input mn-textarea', rows: 3, maxlength: 10000, placeholder: L.notePlaceholder });
    note.value = draft?.comment ?? hl.comment ?? '';
    const tags = h('input', { class: 'mn-input', type: 'text', value: draft?.tags ?? (hl.tags ?? []).join(', '), placeholder: L.tagsPlaceholder, autocapitalize: 'none', autocomplete: 'off' });
    let colour: Colour | null = hl.color ?? null;
    const fields = () => ({ name: name.value, comment: note.value, tags: tags.value });
    const patch = (): Partial<Highlight> | null => {
      const next: Partial<Highlight> = {};
      const n = name.value.trim();
      if (n && n !== hl.name) next.name = n;
      if (note.value !== (hl.comment ?? '')) next.comment = note.value;
      const t = normalizeTags(tags.value);
      if (t.join('\n') !== (hl.tags ?? []).join('\n')) next.tags = t;
      if (colour !== (hl.color ?? null)) next.color = colour;
      return Object.keys(next).length ? next : null;
    };
    dirty = patch;
    for (const input of [name, note, tags]) input.addEventListener('input', () => drafts.write(id, fields()));
    const field = (label: string, input: HTMLElement) => h('label', { class: 'mn-field' }, h('span', { class: 'mn-label' }, label), input);
    const restore = old && stored && (stored.name ?? name.value) + (stored.comment ?? note.value) + (stored.tags ?? tags.value) !== name.value + note.value + tags.value
      ? button(L.restoreDraft, { class: 'mn-btn', onclick: () => {
        name.value = stored.name ?? name.value;
        note.value = stored.comment ?? note.value;
        tags.value = stored.tags ?? tags.value;
        drafts.write(id, fields());
        restore!.hidden = true;
      } })
      : null;
    const form = h('form', { class: 'mn-form', onsubmit: (e: Event) => { e.preventDefault(); closeCard(); } },
      restore,
      field(L.note, note),
      field(L.name, name),
      field(L.tags, tags),
      h('div', { class: 'mn-field' }, h('span', { class: 'mn-label' }, L.colour), colourPicker(`mn-colour-${id}`, colour, { withDefault: settings.color, labels: L, onPick: (c) => { colour = c; } })),
      h('div', { class: 'mn-actions' },
        h('button', { class: 'mn-btn mn-btn-strong', type: 'submit' }, fresh ? L.done : L.save),
        fresh
          ? button(L.remove, { class: 'mn-btn mn-btn-danger', onclick: () => { drafts.forget(id); void remove(id); } })
          : button(L.cancel, { class: 'mn-btn', onclick: () => { drafts.forget(id); dirty = null; openCard(id); } })));
    showCard([head(titleOf(hl)), missing, form], hl.name, { modal: true });
  }

  async function copy(text: string) {
    try {
      await win.navigator.clipboard.writeText(text);
      say(L.linkCopied);
      setTimeout(() => { if (status.textContent?.startsWith(L.linkCopied)) hush(); }, 1800);
    } catch {
      say(text);
    }
  }

  // ---- the page's button and its panel ------------------------------------------------------------
  const count = h('span', { class: 'mn-count' });
  const control = opts.controls ? button([penIcon(), h('span', { class: 'mn-control-label' }, L.panelButton), count], { class: `mn-control ${opts.controlClass ?? ''}`.trim(), title: L.panelTitle, 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => (openPanel ? closeCard() : showPanel()) }) : null;
  if (control) opts.controls!.append(control);

  function drawControl() {
    if (!control) return;
    count.textContent = all.length ? String(all.length) : '';
    control.setAttribute('aria-label', all.length ? `${L.panelButton}: ${L.count(all.length)}` : L.panelButton);
    control.setAttribute('aria-expanded', String(openPanel));
    control.toggleAttribute('data-has', all.length > 0);
  }

  /** Whether the panel's settings are unfolded, and what to give focus back to after it is drawn again. */
  let settingsOpen = false;
  let refocus: string | null = null;

  function showPanel() {
    if (openCardId) closeCard();
    painter.current(null);
    openPanel = true;
    renderPanel();
    drawControl();
  }

  function renderPanel() {
    const close = button(closeIcon(), { class: 'mn-btn mn-icon-btn', 'aria-label': L.close, onclick: () => { closeCard(); drawControl(); } });
    const showBox = h('input', { type: 'checkbox', class: 'mn-check', onchange: () => api.setShown(showBox.checked) });
    showBox.checked = shown;
    const titlePart = !!parts.title;
    const kept = all.find((x) => x.target.part === 'title' && x.target.whole);
    const keepBtn = titlePart && !kept
      ? button([penIcon(), h('span', null, L.keepPage)], { class: 'mn-btn', title: L.keepPageHint, onclick: () => { const d = describeWhole(parts, 'title', anchoring); if (d) void keep(d); } })
      : null;
    const rows = [...all].reverse().map((x) => {
      const found = located.get(x.id);
      return h('li', null, button([
        swatch(colourOf(x, settings.color)),
        // A default name says nothing the page does not: the passage is what tells two rows apart.
        h('span', { class: 'mn-row-text' },
          h('span', { class: 'mn-row-name' }, titleOf(x)),
          h('span', { class: 'mn-row-quote mn-muted' }, !found ? L.notFound : x.comment || (hasDefaultName(x) ? '' : x.target.quote?.exact ?? ''))),
      ], { class: 'mn-row', onclick: () => api.focus(x.id) }));
    });
    const defaultPicker = colourPicker('mn-default-colour', settings.color, { withDefault: null, labels: L, onPick: (c) => { if (c) void setSettings({ color: c }); } });
    const othersBox = h('input', { type: 'checkbox', class: 'mn-check', onchange: () => void setSettings({ showOthers: othersBox.checked }) });
    othersBox.checked = settings.showOthers;
    const details = h('details', { class: 'mn-settings', open: settingsOpen, ontoggle: () => { settingsOpen = details.open; } },
      h('summary', null, L.settings),
      h('div', { class: 'mn-field' }, h('span', { class: 'mn-label' }, L.defaultColour), defaultPicker),
      h('label', { class: 'mn-switch' }, othersBox, h('span', null, L.showOthers)));
    const listLink = opts.listHref
      ? h('a', { class: 'mn-link', href: opts.listHref, onclick: (e: MouseEvent) => { if (opts.onNavigate && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); closeCard(); opts.onNavigate(opts.listHref!); } } }, `${L.allHighlights} ›`)
      : null;
    if (!loaded || loadError) {
      // Not "none yet": nothing is known yet, or the list could not be read.
      showCard([
        h('header', { class: 'mn-card-head' }, penIcon(), h('strong', { class: 'mn-card-title' }, L.panelTitle), close),
        loadError
          ? h('div', { class: 'mn-actions' }, h('span', null, L.couldNotLoad), button(L.retry, { class: 'mn-btn mn-btn-strong', onclick: () => { api.ready = load(); renderPanel(); } }))
          : h('p', { class: 'mn-muted', 'aria-busy': 'true' }, L.loading),
        listLink ? h('p', { class: 'mn-meta' }, listLink) : null,
      ], L.panelTitle, { modal: true });
      return;
    }
    showCard([
      h('header', { class: 'mn-card-head' }, penIcon(), h('strong', { class: 'mn-card-title' }, L.panelTitle), close),
      all.length ? h('label', { class: 'mn-switch' }, showBox, h('span', null, L.show)) : null,
      all.length ? h('ul', { class: 'mn-rows' }, rows) : h('p', { class: 'mn-muted' }, L.none),
      keepBtn ?? (kept ? h('p', { class: 'mn-muted mn-meta' }, L.pageKept) : null),
      details,
      listLink ? h('p', { class: 'mn-meta' }, listLink) : null,
    ], L.panelTitle, { takeFocus: !refocus, modal: true });
    if (refocus) card.querySelector<HTMLElement>(refocus)?.focus?.({ preventScroll: true });
    refocus = null;
  }

  async function setSettings(patch: Partial<Settings>) {
    const before = settings;
    settings = { ...settings, ...patch };
    // drawing renders the panel again: keep the reader where they were in it
    refocus = 'color' in patch ? '.mn-settings .mn-colour-input:checked' : '.mn-settings .mn-check';
    draw();
    if (!settingsStore) return;
    try {
      settings = { ...settings, ...(await settingsStore.save(patch)) };
    } catch (error) {
      settings = before;
      draw();
      fail(L.couldNotSave, error);
    }
  }

  // ---- taps on the page, keys, scrolling ----------------------------------------------------------
  // A tap is read from pointer events: WebKit on a phone sends no click to the document for a tap on
  // plain text or empty page, so a card would never close there. The click that may follow the same
  // tap is then ignored; a click with no pointer before it (a keyboard, a script) is still a tap.
  const TAP_SLOP_PX = 10;
  const CLICK_AFTER_TAP_MS = 700;
  let down: { x: number; y: number; id: number } | null = null;
  let tappedAt = -Infinity;
  function onPointerDown(e: PointerEvent) {
    down = e.isPrimary === false ? null : { x: e.clientX, y: e.clientY, id: e.pointerId };
  }
  function onPointerUp(e: PointerEvent) {
    const from = down;
    down = null;
    if (!from || from.id !== e.pointerId || e.button > 0) return;
    if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > TAP_SLOP_PX) return; // a drag or a scroll
    tappedAt = e.timeStamp;
    onTap(e);
  }
  function onPointerCancel() {
    down = null;
  }
  function onClick(e: MouseEvent) {
    if (e.timeStamp - tappedAt < CLICK_AFTER_TAP_MS) return;
    onTap(e);
  }
  function onTap(e: MouseEvent) {
    const target = e.target as Element | null;
    // A press on the widget's own controls, or on one that its handler has already redrawn away.
    if (!target || !target.isConnected || layer.contains(target) || control?.contains(target)) return;
    const sel = doc.getSelection();
    const selecting = !!sel && !sel.isCollapsed;
    const inPart = Object.values(parts).some((ref) => partElement(ref)?.contains(target));
    const hit = inPart && !selecting && !target.closest('a, button, input, textarea, select, summary, label') ? painter.at(e.clientX, e.clientY)[0] : undefined;
    if (hit) return openCard(hit);
    if (!card.hidden && !selecting && !justOpened) {
      closeCard();
      drawControl();
    }
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && !card.hidden) {
      e.stopPropagation();
      closeCard();
      drawControl();
    }
  }
  let frame = 0;
  function onMove() {
    if (frame) return;
    const later = win.requestAnimationFrame ?? ((f: FrameRequestCallback) => win.setTimeout(f, 16));
    frame = later(() => {
      frame = 0;
      placePill();
      placeCard();
    });
  }
  /** Keeps the docked card above an on-screen keyboard (a fixed element otherwise hides behind it). */
  function onViewport() {
    const vv = win.visualViewport;
    layer.style.setProperty('--mn-keyboard', vv ? `${Math.max(0, win.innerHeight - vv.height - vv.offsetTop)}px` : '0px');
    onMove();
  }

  scrim.addEventListener('click', () => { closeCard(); drawControl(); });
  doc.addEventListener('selectionchange', onSelection);
  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('pointerup', onPointerUp);
  doc.addEventListener('pointercancel', onPointerCancel);
  doc.addEventListener('click', onClick);
  doc.addEventListener('keydown', onKey);
  win.addEventListener('scroll', onMove, { passive: true, capture: true });
  win.addEventListener('resize', onMove);
  win.visualViewport?.addEventListener('resize', onViewport);
  win.visualViewport?.addEventListener('scroll', onViewport);

  // ---- the public handle ----------------------------------------------------------------------------
  const api: Mounted = {
    refresh: () => { if (!destroyed) draw(); },
    focus(id) {
      const hl = byId(id);
      if (!hl) return;
      focusId = id;
      draw();
      openCard(id);
      clearTimeout(finding);
      if (status.textContent?.startsWith(L.finding)) hush();
      const found = located.get(id);
      if (!found) return;
      painter.focus(id);
      clearTimeout(flash);
      flash = setTimeout(() => painter.focus(null), FOCUS_FLASH_MS);
      // The docked card covers the bottom of a phone: centre in what is left above it.
      const covered = card.classList.contains('mn-card-docked') ? card.offsetHeight : 0;
      centre(found.range, { inset: covered });
    },
    highlights: () => [...all],
    setShown(show) {
      shown = show;
      if (!show) pinned.clear(); // the reader said hide: that includes the ones just kept
      draw();
    },
    showPanel,
    ready: Promise.resolve(),
    destroy() {
      // A note being typed when the reader leaves the page is saved, not left behind as a draft nobody sees.
      if (!card.hidden) {
        leaving = true;
        closeCard();
      }
      destroyed = true;
      clearTimeout(settle);
      clearTimeout(finding);
      clearTimeout(flash);
      clearTimeout(savedNote);
      clearTimeout(pendingTimer);
      doc.removeEventListener('selectionchange', onSelection);
      doc.removeEventListener('pointerdown', onPointerDown, true);
      doc.removeEventListener('pointerup', onPointerUp);
      doc.removeEventListener('pointercancel', onPointerCancel);
      doc.removeEventListener('click', onClick);
      doc.removeEventListener('keydown', onKey);
      win.removeEventListener('scroll', onMove, { capture: true });
      win.removeEventListener('resize', onMove);
      win.visualViewport?.removeEventListener('resize', onViewport);
      win.visualViewport?.removeEventListener('scroll', onViewport);
      painter.clear();
      layer.remove();
      control?.remove();
    },
  };

  let finding: ReturnType<typeof setTimeout> | undefined;
  async function load() {
    loadError = false;
    try {
      const [list, saved] = await Promise.all([store.getList({ source: sourceId }), settingsStore ? settingsStore.load().catch(() => null) : null]);
      if (destroyed) return;
      // A store that does not narrow by page returns everyone's; oldest first, so the newest paints last.
      all = list.data.filter((x: Highlight) => x.target?.source?.id === sourceId).sort((a: Highlight, b: Highlight) => (a.created < b.created ? -1 : 1));
      if (saved) settings = { ...DEFAULT_SETTINGS, ...saved };
      shown = settings.showOthers;
      loaded = true;
      draw();
      // Its part may be drawn late; if it never is, say that the passage is not there instead of saying nothing.
      if (pendingFocus) {
        finding = setTimeout(() => { if (pendingFocus && !destroyed) say(L.finding); }, FINDING_NOTE_MS);
        pendingTimer = setTimeout(() => {
          const id = pendingFocus;
          pendingFocus = null;
          if (id && !destroyed) api.focus(id);
        }, FOCUS_WAIT_MS);
      }
    } catch (error) {
      if (destroyed) return;
      loadError = true;
      drawControl();
      if (openPanel) renderPanel();
      fail(L.couldNotLoad, error, () => { api.ready = load(); });
    }
  }
  drawControl();
  api.ready = load();
  return api;
}
