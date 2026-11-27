/**
 * manicules: saved highlights for any web page.
 *
 * A manicule (☞) is the pointing hand readers drew in a margin to mark a passage worth
 * returning to. This package is that, for web pages: select text, keep it with a name,
 * tags and a comment, find it again by searching, and reopen its page scrolled to the
 * passage. A highlight of a page's whole title keeps the page itself.
 *
 * This entry is the model and the store seam: no DOM, no schema library.
 *
 *     manicules          this: the model, search, `httpStore`
 *     manicules/dom      the widget for a page: `mountHighlights`, `mountHighlightList`
 *     manicules/node     `fileStore`: one JSON file, for the CLI and small servers
 *     manicules/schema   the Zod schemas the types come from
 *     manicules/operations   the agent primitives as a table (what the CLI reads)
 *     manicules/global   the widget as one script file (`window.Manicules`)
 */
export * from './model.js';
export { httpStore, StoreError, type HighlightStore, type SettingsStore, type HttpStoreOptions, type ListParams } from './store.js';
