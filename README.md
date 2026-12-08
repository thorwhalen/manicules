# manicules

A small JavaScript library that adds saved text highlights to your own web page or app. Your readers select text and keep it, with an optional name, tags and note; search what they kept; reopen a page scrolled to the passage. Highlighting a page's whole title keeps the page itself, so the same list is their favourites.

It is for a developer who would otherwise wrap passages in `<mark>` elements or embed a whole annotation client: manicules never touches the page's own elements, finds a passage again after the text was edited, and keeps the highlights in a store you supply.

![A page with two highlighted passages and the card of one open: its note, tags, previous and next, Edit, Copy link and Remove](docs/images/widget.png)

```bash
npm install manicules
```

Serve two files from the package, `dist/manicules.global.js` and `dist/styles.css` (here under `/vendor/manicules/`), and mount it:

```html
<link rel="stylesheet" href="/vendor/manicules/styles.css">
<script src="/vendor/manicules/manicules.global.js"></script>
<script>
  Manicules.mount({
    source: { id: 'doc-42', title: 'Field notes', url: '/d/doc-42' },
    parts: { title: document.querySelector('h1'), body: document.querySelector('article') },
    store: Manicules.httpStore({ baseUrl: '/api/highlights' }),
    focus: new URLSearchParams(location.search).get('h'),
  });
</script>
```

`httpStore` talks to seven JSON routes that you serve, listed under [Where highlights live](#where-highlights-live-the-store). With a bundler it is the same call:

```ts
import { mountHighlights, mountHighlightList } from 'manicules/dom';
import { httpStore } from 'manicules';
import 'manicules/styles.css';

mountHighlights({ /* the same options as Manicules.mount above */ });
```

For an agent or a shell, with no server at all:

```bash
npx manicules add --source-id notes --source-title "Field notes" --exact "the pilot covers three sites"
npx manicules search pilot sites
npx manicules edit <id> --comment "why it matters" --tags "method, later"
npx manicules remove <id>
```

The CLI keeps highlights in `~/.local/share/manicules/highlights.json` unless `--store` names another file or the http(s) address of your routes, and prints one JSON object per command.

## What the reader gets

- A **Highlight** button whenever text of the page is selected. One tap saves; the name defaults to `<page title>-highlight-<n>`. A short "Highlight saved" note shows what was kept, offers "Add a note or tags", and goes away by itself.
- The page's highlights **drawn on it** (CSS Custom Highlight API, so the page's own elements are never touched). A dotted underline marks the ones with a note.
- A tap on a highlight opens its **card**: the note, the tags, the date, Edit, Copy link, Remove (with Undo).
- A **panel** for the page: its highlights, a switch to show or hide them, "Highlight this page", and two settings (the default colour, and whether a page shows all its highlights when it opens).
- A page opened on one highlight (`focus`) is **scrolled to it and centred**, with its card open. The other highlights are shown unless the reader chose otherwise.
- A **list of every highlight** (`mountHighlightList`) that filters as you type over names, passages, notes, tags and page titles. A highlight that still has its default name is shown by its passage.

Six colours, each translucent so the page's own text colour shows through: legible on a light page and on a dark one (the tests hold body text at 7:1 or better on a light page and 5.5:1 on a dark one).

## What a highlight is

```json
{
  "id": "hmf3k2x9a1b2c3",
  "name": "Field notes-highlight-1",
  "target": {
    "source": { "id": "doc-42", "title": "Field notes", "url": "/d/doc-42" },
    "part": "body",
    "quote": { "exact": "the pilot covers three sites", "prefix": "said that ", "suffix": " this year" },
    "position": { "start": 310, "end": 338 }
  },
  "comment": "why it matters",
  "tags": ["method"],
  "color": "green",
  "created": "2026-11-27T10:00:00.000Z"
}
```

The target holds the two W3C Web Annotation text selectors: the quote with its context, and the position it was taken at. Finding the passage again tries the quote word for word, lets the context choose between identical passages, falls back on the position when the context cannot, and matches approximately when the text was edited. A passage that is gone is still listed, with what it said. `"whole": true` means the entire part whatever it says now, which is how a kept title survives a rename; a whole part named `title` is what lists and labels call the whole page. `toWebAnnotation(h)` exports standard JSON-LD.

The shapes are Zod schemas in `manicules/schema`; `manicules/highlight.schema.json` says the same to a server in another language.

## Where highlights live: the store

`store` is anything with `getList`, `getOne`, `create`, `update` and `delete`: the same five calls as [zodal](https://github.com/i2mint/zodal)'s `DataProvider`, so a `@zodal/store-*` provider can be passed as `store`.

| Store | For | Where |
|---|---|---|
| `httpStore({ baseUrl })` | a page: each reader's highlights on your server, behind your sign-in, so they follow the reader to every device | `manicules` |
| `fileStore(path)` | Node: one JSON file, `{ "<id>": highlight }`. The CLI's store, and a small server's per-reader file | `manicules/node` |

A server implements seven routes for `httpStore` (JSON in and out, relative to `baseUrl`):

```
GET    <base>?q=<words>&source=<page id>&tag=<tag>   -> {data: [...], total}
GET    <base>/<id>                                    -> highlight
POST   <base>            a highlight (id optional)    -> highlight
PATCH  <base>/<id>       name, comment, tags, color   -> highlight
DELETE <base>/<id>
GET    <base>/settings                                -> {color, showOthers}
PUT    <base>/settings   fields to change             -> {color, showOthers}
```

Keep them per signed-in reader, refuse cross-site writes, and validate what arrives (the JSON Schema has the limits and the id and part patterns). `manicules/conformance.json` holds inputs and expected answers for the rules a server shares with the page (default names, tags, what a search matches): replay it in your server's tests. [annals](https://github.com/thorwhalen/annals) is the first host: its `annals/highlights.py` is that server side in Python (validation, one JSON file per reader, search), with FastAPI routes in `annals/api.py`.

## Options

`mountHighlights(options)`:

| Option | What |
|---|---|
| `source` | the page: `{ id, title?, url? }`, or a function returning it (when the title can change while the page is open). `id` is your stable name for it; `title` feeds default names and the list; `url` should be a relative or http(s) address |
| `parts` | the named regions a highlight may sit in, each an element or a function returning it now (a host that redraws). Default `{ body: document.body }`. A `title` part enables "Highlight this page" |
| `store`, `settings` | where highlights and the two settings live. `settings` defaults to the store's own (`httpStore` has them, at `<base>/settings`); with a store that has none, pass one (`{ load, save }`) or the two settings last for the visit only |
| `focus` | the highlight to open on |
| `controls`, `controlClass` | an element that receives the page's Highlights button; or call `showPanel()` from your own menu |
| `linkTo(h)`, `listHref` | the address that opens a highlight (for Copy link), and the page listing them all |
| `keepClear()` | the page's own controls the card should not cover: it takes the other side of its passage when it can (default: the `controls` element; giving it replaces that default) |
| `onRemoved(h, undo)` | take over the Undo offer (with your own toast) |
| `onError(e)` | return true when handled (a 401: send the reader to sign in) |
| `labels` | reword or translate any string |
| `drafts` | where an unsaved note is kept while it is typed (default: `localStorage` for a week, then dropped; a draft younger than ten minutes is put back as it was, an older one is offered with a *Restore unsaved changes* button; `null`: nowhere) |
| `onSheet` | `(open, close) => void`, called when the panel or the editor opens as a sheet and when it closes; a host with its own convention for sheets pushes a history entry on open and calls `close` on Back |

With [undo-toast](https://www.npmjs.com/package/undo-toast) in your app, the Undo of a removal is its toast. It is not a dependency of manicules:

```ts
import { offerUndo } from 'undo-toast';
import { mountUndoToast } from 'undo-toast/dom'; // once; skip it if your app already shows the toast
import 'undo-toast/styles.css';

mountUndoToast();
mountHighlights({
  source: { id: 'doc-42' },
  onRemoved: (_, undo) => offerUndo({ message: 'Highlight removed', undo, context: 'remove-item' }),
});
```

The `undo` you receive resolves even when the store refuses it. The widget then reports the failure itself (with *Try again*, or a sign-in message on a 401), unless your `onError` handled it.

It returns `{ refresh(), focus(id), showPanel(), setShown(bool), highlights(), ready, destroy() }`. Call `refresh()` after you redraw a part.

Style it with the `--mn-*` custom properties (`styles.css` lists them: surfaces, `--mn-accent` for links and checks, `--mn-strong` for the main button). Fonts are inherited from the page.

The package has one dependency, zod, used by `manicules/schema`, `manicules/operations` and the CLI. The page entries (`manicules`, `manicules/dom`, the script file) never load it: the script file is about 36 kB minified (14 kB gzipped) and needs nothing else. `manicules/operations` exports the CLI's operation table (`OPERATIONS`, each with a name, a description, a typed Zod input, an effect and `run(input, store)`), for a surface other than the CLI; it loads no Node module, so a page can import it too. `openStore` (a `--store` value to a store) is in `manicules/node`.

## Limits

- Drawing needs the CSS Custom Highlight API (Chrome 105, Safari 17.2, Firefox 140). Without it nothing is drawn; saving, listing and scrolling still work.
- A highlight sits inside one part: a selection across two parts offers nothing.
- Text inside a sandboxed or cross-origin frame is out of reach. Such a page can still be kept by its title.
- `fileStore` does not lock and does not know a host's rules: one writer at a time, and against a host's own file, read with it and change through the host.

## The name

A manicule (☞) is the pointing hand readers drew in a margin to mark a passage worth coming back to.

## Development

`npm ci && npm run typecheck && npm run build && npm test` (the browser tests need `npx playwright install chromium` once, and skip without it). The anchoring engine is [annoquest](https://github.com/i2mint/annoquest)'s, carried as a pinned copy (`scripts/vendor-anchor.sh`); `docs/adr/0001-manicules.md` has the decisions and the seams. MIT; what the built files include from others is in `THIRD_PARTY_NOTICES.md`.
