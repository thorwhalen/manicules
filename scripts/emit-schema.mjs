// Writes dist/highlight.schema.json from the Zod schemas, for a server in another language.
import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import { HighlightSchema, HighlightPatchSchema, SettingsSchema } from '../dist/schema.js';

const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://github.com/thorwhalen/manicules/highlight.schema.json',
  title: 'manicules',
  description: 'A saved highlight, what may be changed on it, and the reader\'s settings.',
  $defs: {
    Highlight: z.toJSONSchema(HighlightSchema, { io: 'input' }),
    HighlightPatch: z.toJSONSchema(HighlightPatchSchema, { io: 'input' }),
    Settings: z.toJSONSchema(SettingsSchema, { io: 'input' }),
    // One reader's collection as a file: what `fileStore` keeps, and what a host may keep per reader.
    Collection: { type: 'object', additionalProperties: { $ref: '#/$defs/Highlight' } },
  },
};
writeFileSync(new URL('../dist/highlight.schema.json', import.meta.url), `${JSON.stringify(schema, null, 2)}\n`);
console.log('wrote dist/highlight.schema.json');
