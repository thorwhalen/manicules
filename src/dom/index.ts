/**
 * manicules/dom: the widget for a page and the list of every highlight, with no framework.
 * Load `manicules/styles.css` beside it.
 */
export { mountHighlights, type MountOptions, type Mounted } from './widget.js';
export { mountHighlightList, type ListOptions, type MountedList } from './list.js';
export { createLocator, describeRange, describeWhole, locate, partOf, type AnchorOptions, type Parts, type PartRef, type Described, type Located } from './anchor.js';
export { createPainter, centre, type Painter, type Painted } from './paint.js';
export { createDrafts, type Drafts } from './drafts.js';
export { LABELS, type Labels } from './ui.js';
