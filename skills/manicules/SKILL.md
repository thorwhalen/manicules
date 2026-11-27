---
name: manicules
description: Saved text highlights for a web page, with the manicules npm package (W3C Web Annotation selectors, CSS Custom Highlight API). Let a reader select text and keep it (name, tags, note, colour), list and search what they kept, reopen a page scrolled to a passage, keep a whole page by its title (favourites); and work on a highlights collection as an agent (list, search, add, edit, remove) through the manicules CLI. Use when a page or app should get highlights, annotations on text, bookmarks or favourites of passages, "save this quote", "highlight and comment", a highlights list; when adding the server routes for them; or when asked to find, add, change or remove highlights kept in a manicules store (its JSON file, or a server answering its routes). Not for syntax highlighting of code.
---

# manicules: keep a passage, find it again

Two jobs: put highlights in a page (sections 1-3), or act on a collection of them (section 4).

## 1. Mount it

```js
import { mountHighlights } from 'manicules/dom';
import { httpStore } from 'manicules';
import 'manicules/styles.css';

const hl = mountHighlights({
  source: { id: doc.id, title: doc.title, url: `d/${doc.id}` },            // id: your stable name for the page
  parts: { title: () => document.querySelector('h1'), body: () => document.querySelector('article') },
  store: httpStore({ baseUrl: '/api/highlights' }),
  focus: new URLSearchParams(location.search).get('h'),                    // open on this highlight
  linkTo: (h) => `${location.origin}/d/${doc.id}?h=${h.id}`,
  listHref: '/highlights',
  onError: (e) => e.status === 401 && (goToSignIn(), true),
});
```

No bundler: load `manicules/global` (`dist/manicules.global.js`) and `styles.css`; the same calls are `Manicules.mount`, `Manicules.mountList`, `Manicules.httpStore`.

Not on npm yet (0.1.0): until it is, `npm install manicules` and `npx manicules` find nothing. Work from a checkout of `thorwhalen/manicules` (`npm ci && npm run build`), and run the CLI below as `node dist/cli/main.js`. Never install a package of this name from anywhere else.

- **`parts` are functions when your page redraws.** Give each part as `() => element`, and call `hl.refresh()` after you redraw (a markdown re-render, a title rename). A highlight is found again from its quote, so a redraw loses nothing.
- **Name a `title` part** and the reader can keep the whole page (selecting the title, or "Highlight this page" in the panel). That is the favourite; do not build a second one. Give `source` as a function when the title can be renamed while the page is open.
- **Where the panel opens from**: pass `controls` (an element that receives a Highlights button) or call `hl.showPanel()` from your own menu entry. On a reading screen with a full toolbar, prefer the menu entry.
- **`hl.destroy()`** when the view goes away (a single-page app's route change).
- The list of everything: `mountHighlightList(el, { store, hrefOf: (h) => ..., onOpen: (h, href) => router.go(href), search, onQuery })`. Keep `search` in your address with `onQuery` (replace, not push).
- Do not render highlights of a rendered document in its *source* view: give no `body` part there.
- `source.url` is a relative or http(s) address of the page; the list refuses to link to anything else.

## 2. Serve it

`httpStore` needs seven routes, per signed-in reader (README, "Where highlights live"). On the server:

- Key the data by the reader's identity from your session, never from the request body.
- Validate against `manicules/highlight.schema.json` (limits and the id and part patterns included). Only `name`, `comment`, `tags` and `color` can be patched; a target never changes. Also yours to check: a target has a quote or is `whole`, a position ends after it starts, `source.url` is a page of your own site.
- Replay `manicules/conformance.json` in your server's tests (default names, tags, search): it is how the two sides stay one rule.
- Accept an `id` and `created` the page sends (Undo posts back exactly what was deleted) and refuse an id that exists.
- Refuse cross-site writes (`Sec-Fetch-Site`, `Origin`).
- Highlights are personal data: never in a public repository, a log or a shared page.

A working server side in Python (FastAPI, one JSON file per reader): `annals/highlights.py` in `thorwhalen/annals`.

## 3. What not to change without a reason

- One tap saves. Do not put a form between the selection and the highlight; the name, note and tags are optional and come after.
- The default name is `<page title>-highlight-<n>`. Lists show the passage instead of a default name.
- Colours are the six palette names. They are translucent so text stays legible in light and dark; do not store CSS colours.
- Removing offers Undo; if your app has a toast for that, take it over with `onRemoved(h, undo)`.

## 4. As an agent: the CLI

```bash
npx manicules list [--source <page id>] [--tag <tag>] [--limit N]
npx manicules search <words...>            # every word must appear: name, passage, note, tags, page title
npx manicules add --source-id <id> --source-title "<title>" --source-url <url> --exact "<the passage, word for word>" [--prefix "..."] [--suffix "..."] [--name ...] [--comment ...] [--tags "a, b"] [--color green]
npx manicules add --source-id <id> --source-title "<title>" --exact "<title>" --part title --whole    # keep the page itself
npx manicules edit <id> [--name ...] [--comment ...] [--tags "a, b"] [--color blue|default]
npx manicules remove <id>                   # prints the removed highlight
npx manicules tags
```

`--store` says where: a JSON file (default `~/.local/share/manicules/highlights.json`) or an `http(s)` address answering the routes above (`--header "Name: value"` for a token). Every command prints one JSON object; errors go to stderr as `{"error": ...}` with exit 1 (2 for a usage mistake). `--format web-annotation` on `list` and `search` gives W3C Web Annotation JSON-LD.

- `--exact` is the text as the page shows it, not its markdown or html source. Give `--prefix` or `--suffix` when the passage occurs more than once.
- Another surface (an MCP server, a tool list for a model) reads the same table: `import { OPERATIONS } from 'manicules/operations'` and, in Node, `import { openStore } from 'manicules/node'`. Each operation has a typed input (`tags` is a list) and an `effect` (`read`, `write`, `destructive`); keep `remove` behind a confirmation.
- Against a host's own highlights file, the CLI is for reading. Changes go through the host's verbs or routes, which know its lock and its rules.
- A host may have its own verbs over the same data, which know where the reader's file is and who the reader is (annals: `annals highlights`, `annals highlight-add`, ...). Prefer those when they exist.
- Read before you write someone's highlights, and say what you changed: they are the reader's own notes.
