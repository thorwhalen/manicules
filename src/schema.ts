/**
 * The shapes, as Zod schemas: the single source of truth for a highlight and for the
 * reader's settings. The TypeScript types are inferred from them, and
 * `highlight.schema.json` (written by the build) says the same to a server in another
 * language.
 *
 * Import this where data arrives from outside your own code (a server route, the CLI).
 * The page-sized widget does not: it trusts its store, so its bundle carries no schema
 * library. A zodal collection of highlights is `defineCollection(HighlightSchema)`.
 */
import { z } from 'zod';
import { DEFAULT_PART, DEFAULT_SETTINGS, ID_PATTERN, LIMITS, PALETTE, PART_PATTERN } from './model.js';

/** W3C Web Annotation `TextQuoteSelector`: the passage, with the text just before and after it. */
export const QuoteSchema = z.object({
  exact: z.string().min(1).max(LIMITS.exact),
  prefix: z.string().max(LIMITS.context).optional(),
  suffix: z.string().max(LIMITS.context).optional(),
});
export type Quote = z.infer<typeof QuoteSchema>;

/** W3C `TextPositionSelector`: where the passage was, in the part's text, when it was taken. A hint, never the proof. */
export const PositionSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
});
export type Position = z.infer<typeof PositionSchema>;

/** The page a highlight is on. `id` is the host's stable name for it; `url` is how to open it. */
export const SourceSchema = z.object({
  id: z.string().min(1).max(500),
  title: z.string().max(500).optional(),
  url: z.string().max(2000).optional(),
});
export type Source = z.infer<typeof SourceSchema>;

export const TargetSchema = z.object({
  source: SourceSchema,
  /** The named region of the page the passage is in (`body`, `title`, ...). */
  part: z.string().regex(PART_PATTERN, 'a short name: letters, digits, - and _').default(DEFAULT_PART),
  quote: QuoteSchema.optional(),
  position: PositionSchema.optional(),
  /** The whole part, whatever it says now: how a page's title is kept as a favourite. */
  whole: z.boolean().optional(),
});
export type Target = z.infer<typeof TargetSchema>;

export const ColourSchema = z.enum(PALETTE);

export const HighlightSchema = z.object({
  id: z.string().regex(ID_PATTERN, '1 to 64 letters, digits, - or _, and not a word the routes use'),
  name: z.string().min(1).max(LIMITS.name),
  target: TargetSchema,
  comment: z.string().max(LIMITS.comment).default(''),
  tags: z.array(z.string().min(1).max(LIMITS.tag)).max(LIMITS.tags).default([]),
  /** Absent or null: the reader's default colour, so changing the setting recolours it. */
  color: ColourSchema.nullish(),
  created: z.string().min(1),
  modified: z.string().optional(),
});
export type Highlight = z.infer<typeof HighlightSchema>;

/** What a caller sends to add one: a target, and whatever the reader typed. */
export const HighlightInputSchema = HighlightSchema.partial({ id: true, name: true, created: true });
export type HighlightInput = z.input<typeof HighlightInputSchema>;

const { name, comment, tags, color } = HighlightSchema.shape;
/**
 * What a reader may change afterwards. The target never changes: a different passage is a different highlight.
 * The fields carry no defaults, so what comes out holds only what was sent: a default here would clear the
 * note and the tags of a highlight that was only renamed.
 */
export const HighlightPatchSchema = z.object({ name, comment: comment.unwrap(), tags: tags.unwrap(), color }).partial();
export type HighlightPatch = z.infer<typeof HighlightPatchSchema>;

export const SettingsSchema = z.object({
  /** The colour of a highlight that names none. */
  color: ColourSchema.default(DEFAULT_SETTINGS.color),
  /** Whether a page opened on one highlight shows its other highlights too. */
  showOthers: z.boolean().default(DEFAULT_SETTINGS.showOthers),
});
export type Settings = z.infer<typeof SettingsSchema>;
