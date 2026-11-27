/**
 * The script-tag build: `<script src="manicules.global.js">` defines `window.Manicules`
 * for a page with no build step.
 *
 *     Manicules.mount({ source, parts, store: Manicules.httpStore({ baseUrl }) })
 *     Manicules.mountList(element, { store, hrefOf })
 */
export { mountHighlights as mount } from './widget.js';
export { mountHighlightList as mountList } from './list.js';
export { httpStore, StoreError } from '../store.js';
export { PALETTE, DEFAULT_SETTINGS, defaultName, searchHighlights, toWebAnnotation } from '../model.js';
export { describeRange, locate } from './anchor.js';
