import { defineConfig } from 'tsup';

/**
 * One ESM build (the model, the DOM widget, the Node store, the schema, the CLI) and one
 * script-tag file. annoquest's anchoring core is bundled in; zod, the one dependency, is
 * used by `manicules/schema`, `manicules/operations` and the CLI only (the page entries
 * never load it), and stays external.
 */
export default defineConfig([{
  entry: {
    index: 'src/index.ts',
    'dom/index': 'src/dom/index.ts',
    node: 'src/node.ts',
    schema: 'src/schema.ts',
    operations: 'src/operations.ts',
    'cli/main': 'src/cli/main.ts',
  },
  format: ['esm'],
  dts: { entry: { index: 'src/index.ts', 'dom/index': 'src/dom/index.ts', node: 'src/node.ts', schema: 'src/schema.ts', operations: 'src/operations.ts' } },
  splitting: true,
  treeshake: true,
  clean: false,
  target: 'es2022',
  platform: 'neutral',
  external: ['zod', /^node:/],
  noExternal: ['approx-string-match'],
  onSuccess: 'cp src/styles.css dist/styles.css',
},
{
  // The script-tag build: one self-contained file defining the global `Manicules`.
  entry: { manicules: 'src/dom/global.ts' },
  format: ['iife'],
  globalName: 'Manicules',
  outExtension: () => ({ js: '.global.js' }),
  minify: true,
  clean: false,
  target: 'es2020',
  platform: 'browser',
  noExternal: ['approx-string-match'],
  banner: { js: '/*! manicules (MIT). Includes approx-string-match (MIT, (c) 2020 Robert Knight), annoquest anchoring (MIT, (c) 2026 i2mint) and two Lucide icons (ISC): see THIRD_PARTY_NOTICES.md in the package. */' },
}]);
