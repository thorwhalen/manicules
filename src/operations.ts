/**
 * manicules/operations: the agent primitives over a highlights store, as one table.
 *
 * Each operation has a stable name, a description, a typed Zod input, an effect (`read`,
 * `write`, `destructive`) and one `run(input, store)` returning JSON. The CLI reads this
 * table for its commands, its flags and its help; any other surface (an MCP server, a
 * tool list for a model, a command registry in a page) is another reader of the same
 * table, never a second list. The table loads nothing but zod and the model, so it can
 * be imported in a page as well as in Node; opening a store from a `--store` value is
 * Node's business (`openStore` in `manicules/node`).
 */
import { z } from 'zod';
import { LIMITS, newHighlight, normalizeTags, searchHighlights, tagCounts, toWebAnnotation, PALETTE, type Highlight } from './model.js';
import { HighlightSchema } from './schema.js';
import type { HighlightStore } from './store.js';

export interface Operation<S extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  input: S;
  /** For a command line: the input field a bare argument fills (`manicules edit <id>`). */
  positional?: keyof S & string;
  /** For a command line: whether several bare arguments are joined into it (`manicules search two words`). */
  joined?: boolean;
  /** What it does to the store, least to most: a host may serve `read` freely, ask before `write`, and keep `destructive` back. */
  effect: 'read' | 'write' | 'destructive';
  run(input: z.output<z.ZodObject<S>>, store: HighlightStore): Promise<unknown>;
}

const define = <S extends z.ZodRawShape>(op: Operation<S>): Operation<S> => op;
const colour = z.enum(PALETTE);

const filters = {
  source: z.string().optional().describe('Only highlights of this page (its source id).'),
  tag: z.string().optional().describe('Only highlights carrying this tag.'),
  limit: z.coerce.number().int().positive().optional().describe('At most this many, newest first.'),
  format: z.enum(['json', 'web-annotation']).optional().describe('`web-annotation`: W3C Web Annotation JSON-LD instead of the native shape.'),
};

async function listed(store: HighlightStore, q: { search?: string; source?: string; tag?: string; limit?: number; format?: string }) {
  // `search` is never handed to the store: stores match words by rules of their own (a zodal provider
  // looks for one phrase in top-level fields), and this table promises one rule, on every store.
  // `source` and `tag` are hints a store may use to send less; the filter below is what decides.
  const { data } = await store.getList({ ...(q.source ? { source: q.source } : {}), ...(q.tag ? { tag: q.tag } : {}) });
  const found = searchHighlights(data, q);
  const shown = found.slice(0, q.limit ?? Infinity);
  // `total` counts every match, so a caller knows when `limit` cut the list
  return { total: found.length, highlights: q.format === 'web-annotation' ? shown.map(toWebAnnotation) : shown };
}

export const OPERATIONS = [
  define({
    name: 'list',
    description: 'List highlights, newest first, optionally of one page or one tag.',
    input: filters,
    effect: 'read',
    run: (i, store) => listed(store, i),
  }),
  define({
    name: 'search',
    description: 'Find highlights whose name, passage, note, tags or page title contain every given word.',
    input: { query: z.string().describe('Words that must all appear (case ignored).'), ...filters },
    positional: 'query',
    joined: true,
    effect: 'read',
    run: (i, store) => listed(store, { ...i, search: i.query }),
  }),
  define({
    name: 'tags',
    description: 'Every tag in use, with how many highlights carry it.',
    input: {},
    effect: 'read',
    run: async (_i, store) => ({ tags: tagCounts((await store.getList({})).data) }),
  }),
  define({
    name: 'add',
    description: 'Keep a passage of a page as a highlight. Give the page (source id, and its title and url when known) and the passage word for word; prefix and suffix (the text just before and after) make it findable when the passage occurs twice. `whole` keeps the entire part (with part `title`: the page itself).',
    input: {
      sourceId: z.string().min(1).describe('The host\'s stable id of the page.'),
      sourceTitle: z.string().optional().describe('The page\'s title: used for the default name and shown in lists.'),
      sourceUrl: z.string().optional().describe('How to open the page.'),
      exact: z.string().min(1).describe('The passage, word for word.'),
      prefix: z.string().optional().describe('The text just before the passage.'),
      suffix: z.string().optional().describe('The text just after it.'),
      part: z.string().optional().describe('The region of the page it is in (default `body`; `title` for the title).'),
      whole: z.boolean().optional().describe('The whole part, whatever it says later.'),
      name: z.string().max(LIMITS.name).optional().describe('Default: `<page title>-highlight-<n>`.'),
      comment: z.string().max(LIMITS.comment).optional(),
      tags: z.array(z.string()).optional().describe('Tags (on a command line: comma separated).'),
      color: colour.optional(),
    },
    effect: 'write',
    run: async (i, store) => {
      const existing = (await store.getList({ source: i.sourceId })).data.filter((h) => h.target.source.id === i.sourceId);
      const draft = newHighlight({
        target: {
          source: { id: i.sourceId, ...(i.sourceTitle ? { title: i.sourceTitle } : {}), ...(i.sourceUrl ? { url: i.sourceUrl } : {}) },
          part: i.part ?? 'body',
          quote: { exact: i.exact, ...(i.prefix ? { prefix: i.prefix } : {}), ...(i.suffix ? { suffix: i.suffix } : {}) },
          ...(i.whole ? { whole: true } : {}),
        },
        ...(i.name ? { name: i.name } : {}), ...(i.comment ? { comment: i.comment } : {}), ...(i.tags ? { tags: i.tags } : {}), ...(i.color ? { color: i.color } : {}),
      }, { existing });
      return { highlight: await store.create(HighlightSchema.parse(draft)) };
    },
  }),
  define({
    name: 'edit',
    description: 'Change a highlight\'s name, note, tags or colour. The passage itself never changes: a different passage is a different highlight.',
    input: {
      id: z.string().min(1),
      name: z.string().min(1).max(LIMITS.name).optional(),
      comment: z.string().max(LIMITS.comment).optional().describe('Replaces the note; an empty string clears it.'),
      tags: z.array(z.string()).optional().describe('Replaces the tags; an empty list clears them (on a command line: comma separated, "" clears).'),
      color: z.union([colour, z.literal('default')]).optional().describe('`default`: follow the reader\'s default colour again.'),
    },
    positional: 'id',
    effect: 'write',
    run: async (i, store) => {
      const patch: Partial<Highlight> = {};
      if (i.name !== undefined) patch.name = i.name;
      if (i.comment !== undefined) patch.comment = i.comment;
      if (i.tags !== undefined) patch.tags = normalizeTags(i.tags);
      if (i.color !== undefined) patch.color = i.color === 'default' ? null : i.color;
      if (!Object.keys(patch).length) throw new Error('nothing to change: give --name, --comment, --tags or --color');
      return { highlight: await store.update(i.id, patch) };
    },
  }),
  define({
    name: 'remove',
    description: 'Delete a highlight. The answer carries the deleted highlight, which is the only copy once it is gone.',
    input: { id: z.string().min(1) },
    positional: 'id',
    effect: 'destructive',
    run: async (i, store) => {
      const highlight = await store.getOne(i.id);
      await store.delete(i.id);
      return { removed: highlight };
    },
  }),
] as const satisfies readonly Operation<any>[];

export type OperationName = (typeof OPERATIONS)[number]['name'];
