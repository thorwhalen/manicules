# ADR 0001: saved highlights get their own small package

Status: accepted, 2026-11-27.

## Context

A reading app needed its reader to keep passages: select part of a page, save it with an optional name, tags and note, search the saved ones, and open one on its page with the passage in view. A highlight of a whole title was to work as a favourite. The request was to make it reusable ("highlight collections CRUD" for other situations), with agent primitives, and to decide whether it belongs in zodal, in a builder package, or on its own.

## Decision

1. **A package of its own, `manicules`** (npm; free on npm, PyPI and GitHub when checked on 2026-11-27, as were `florilegium`, `excerpta` and `passagemark`; `hilite` is free but npm refuses it as too close to `hi-lite`, and `hilites` reads as syntax highlighting). A manicule is the pointing hand readers drew in margins to mark a passage.
2. **Not a zodal satellite.** zodal derives UI and storage from a schema. The heart of this package is something else: turning a selection into an anchor that survives edits, finding it again, drawing it, and the select-then-save gesture. Only the *list* of highlights is a zodal collection, and that needs no code in zodal: the Zod schema here is enough for `defineCollection`, and the store seam is the shape of zodal's `DataProvider`, so a zodal store provider can be passed as the store (`tests/zodal.test.ts` runs every operation over one). Searching is never delegated to the store: a provider matches words by its own rule, and this package promises one rule on every store.
3. **Not a builder package.** A builder tier for tagged collections is being written elsewhere (polytag). A highlight collection is an input to it, a schema plus a provider, so nothing here is rebuilt when it ships.
4. **The anchoring engine is reused, not rewritten.** annoquest already had it (quote with context, exact then approximate matching with `approx-string-match`, the way the Hypothesis client re-anchors) with its research. It now exports the module as `annoquest/anchor` (i2mint/annoquest#31). Until that version (0.3.1) is on npm, this package carries a pinned, unedited copy (`scripts/vendor-anchor.sh`); then `src/dom/anchor.ts` imports `annoquest/anchor`, bundled at build time, and the copy is deleted. Other libraries were checked on 2026-11-27 and passed over: `@apache-annotator/dom` (last release 2022, pulls a babel runtime), `dom-anchor-text-quote` (2022, needs diff-match-patch), `@recogito/text-annotator` (maintained, but a whole annotator with nine dependencies and its own state).
5. **Drawn with the CSS Custom Highlight API, one painter.** No element of the page is wrapped or split, so a host's own scripts never meet markup they did not write, overlapping highlights need no nesting, and a redraw costs nothing. Browsers without it (before Chrome 105, Safari 17.2, Firefox 140) draw nothing and still save, list and scroll.
6. **Zod is the schema; the page does not load it.** The types are inferred from `src/schema.ts`, the build emits `highlight.schema.json` for a server in another language, and the widget trusts its store, so the script-tag bundle is about 36 kB (14 kB gzipped) and loads nothing else. zod is still a real dependency of the package, not an optional peer: the CLI and `manicules/schema` import it, and `npx manicules` on a machine with nothing installed has to work.
7. **A highlight's colour is a name from a palette of six**, never a CSS value: each is translucent, so it stays legible on light and dark pages by construction, and no stored value can carry style into a page.
8. **A target has a named part and may be whole.** `{part: 'title', whole: true}` is "this page", found again after the title is reworded. That is the favourite, with no second mechanism.

## What already existed (the search, 2026-11-27)

- **annoquest** (`anchor.ts`, and a viewer that paints with the Highlight API): the anchoring is reused (decision 4). Its painting lives inside its viewer app; the painter here is some sixty lines, and the two could share one later.
- **zodal** (`DataProvider`, `@zodal/store-http`, `-localstorage`, `-fs`): reused by shape at the store seam; not imported, so a page needs no zodal to use this.
- **undo-toast**: the standard for offering undo. The widget follows its advice for a removal (the note stays until Undo, Close or the next action; the close control is an ×) with its own status line, and hands the offer to the host through `onRemoved` when the host has a toast. Now that it is on npm, it stays a recipe in the README and not a dependency: the script file needs nothing else, and an app that already shows the toast would otherwise carry it twice.
- **acture**: a command registry with an MCP projection and no CLI projection. The operation table here is hand-written in the same shape as sigilsmith's (one table, read by the CLI).
- Strict W3C selector schemas exist in two other packages of the fleet, a few lines each; not worth a dependency.

## Seams

| # | Seam | v1 default | Replacement we can point at |
|---|---|---|---|
| 1 | `store`: where highlights live | page: `httpStore()` against the host's per-reader routes; CLI: `fileStore()` | any `@zodal/store-*` provider |
| 2 | `settings`: the default colour and show-others (`{load, save}`) | the store's `/settings` routes | a zodal-dials cascade |
| 3 | `parts`: the regions a highlight may sit in | `{body: document.body}` | a host with a title, a transcript, several columns |
| 4 | `onRemoved`: who offers the undo | the widget's own status line | undo-toast's `offerUndo`, passed by the host |

Not seams, on purpose: where an unsaved note is kept while it is typed (this visit's `sessionStorage`, in one module, `src/dom/drafts.ts`; an option exists to turn it off or redirect it, but no replacement is in sight, so it is not counted as a seam), the anchoring algorithm, the painter, the palette, the name rule (`<title>-highlight-<n>`), the search (every word, anywhere among name, passage, note, tags and page title), the editor form (four fields, written directly: generating it from the schema would put the zodal UI stack in a page-sized bundle).

Surfaces: the shipped skill, the CLI and the DOM widget are built. MCP: not built; the operation table is what it would be emitted from (it is exported as `manicules/operations`, with typed inputs and each operation's effect: `read`, `write` or `destructive`; it loads no Node module, so a command registry in a page can read it as well), and every agent that calls it today has a shell. Whether that server is acture's MCP projection over a registry built from the table, or a small one written here, is decided when a caller needs it. HTTP server: none here; the wire is specified, and the first host implements it in Python.

The one-command test: `manicules add --store f.json --source-id demo --source-title Demo --exact "a passage" && manicules search passage --store f.json` prints the highlight (`tests/cli.test.ts`).

## What an independent review changed before the first release (2026-11-27)

- The widget's own card and panel are never part of a passage: annoquest's `indexText` gained a `skip` option for this (i2mint/annoquest#32), since the default part is the whole body and the widget lives in it.
- A press on the Highlight button holds the selection from the moment it begins (a touch can collapse it before the click), and taps are read from pointer events (WebKit on a phone sends no click to the document for a tap on plain text).
- A painter removes only the highlights it registered, and a destroyed widget draws nothing: a host that mounts one widget per page view would otherwise have a late timer of the last page wipe the next page's highlights.
- Text cut by length never leaves half of a character at its edge; a triple click (which runs on to the start of the next block) is cut back to its part.
- A stored page address is only ever a relative or http(s) one in a link.

## Consequences

- A host adds a per-reader store behind seven routes and mounts the widget; annals is the first.
- The first npm publish is the owner's (a new name needs their login); CI publishes later versions with trusted publishing.
- When `annoquest@0.3.1` is on npm, the vendored copy is replaced by the dependency. No caller changes; the edit is the import in `src/dom/anchor.ts`, the two `noExternal` lists in `tsup.config.ts` (`annoquest` beside `approx-string-match`), `package.json` (`annoquest` as a dev dependency, bundled at build time), and the deletion of `src/vendor/` and `scripts/vendor-anchor.sh`.
- A host in another language shares four rules with the page (default names, tags, what a search matches, what is safe to link to). They are written once here; the build emits `conformance.json` (inputs and this package's answers) for the host to replay in its tests, and `highlight.schema.json` carries the shape, the limits and the id and part patterns.
- What only a browser can show is tested here too (`tests/browser.test.ts`: a real selection, the Highlight API, centring), so a breaking change to the widget fails this package's own CI, not only its first host's.
