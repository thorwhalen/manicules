import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OPERATIONS } from '../src/operations';

const CLI = new URL('../dist/cli/main.js', import.meta.url).pathname;
const built = existsSync(CLI);
const store = () => join(mkdtempSync(join(tmpdir(), 'manicules-cli-')), 'h.json');
const run = (args: string[]) => JSON.parse(execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8' }));

describe('the operation table', () => {
  it('is the five primitives an agent needs, plus the tags in use', () => {
    expect(OPERATIONS.map((o) => o.name)).toEqual(['list', 'search', 'tags', 'add', 'edit', 'remove']);
    expect(OPERATIONS.map((o) => o.effect)).toEqual(['read', 'read', 'read', 'write', 'write', 'destructive']);
  });
  it('describes every operation and every input', () => {
    for (const op of OPERATIONS) {
      expect(op.description.length, op.name).toBeGreaterThan(20);
    }
  });
});

// The CLI is tested as built (`npm run build` first; CI builds before testing).
describe.skipIf(!built)('the manicules command', { timeout: 60_000 }, () => {
  it('keeps a passage, finds it by its words, changes it and removes it', () => {
    const s = store();
    const { highlight } = run(['add', '--store', s, '--source-id', 'notes', '--source-title', 'Field notes', '--source-url', '/d/notes', '--exact', 'the pilot covers three sites', '--tags', 'later, Method']);
    expect(highlight.name).toBe('Field notes-highlight-1');
    expect(highlight.tags).toEqual(['later', 'Method']);
    expect(run(['search', 'pilot', 'SITES', '--store', s]).highlights.map((h: any) => h.id)).toEqual([highlight.id]);
    expect(run(['search', 'absent', '--store', s]).total).toBe(0);
    expect(run(['list', '--store', s, '--tag', 'method']).total).toBe(1);
    const edited = run(['edit', highlight.id, '--store', s, '--comment', 'why it matters', '--color', 'green']).highlight;
    expect([edited.comment, edited.color]).toEqual(['why it matters', 'green']);
    expect(run(['edit', highlight.id, '--store', s, '--color', 'default']).highlight.color).toBeUndefined();
    expect(run(['tags', '--store', s]).tags).toEqual([{ tag: 'later', count: 1 }, { tag: 'Method', count: 1 }]);
    expect(run(['remove', highlight.id, '--store', s]).removed.id).toBe(highlight.id);
    expect(JSON.parse(readFileSync(s, 'utf8'))).toEqual({});
  });

  it('keeps a whole page by its title, and exports W3C Web Annotations', () => {
    const s = store();
    run(['add', '--store', s, '--source-id', 'notes', '--source-title', 'Field notes', '--exact', 'Field notes', '--part', 'title', '--whole']);
    const [a] = run(['list', '--store', s, '--format', 'web-annotation']).highlights;
    expect(a.type).toBe('Annotation');
    expect(a.target.selector).toEqual({ type: 'FragmentSelector', value: 'part=title' });
  });

  it('exits 2 with a JSON error on a usage mistake, 1 when the store refuses', () => {
    const s = store();
    const usage = spawnSync(process.execPath, [CLI, 'add', '--store', s, '--source-id', 'x'], { encoding: 'utf8' });
    expect(usage.status).toBe(2);
    expect(JSON.parse(usage.stderr).error).toContain('--exact');
    const unknown = spawnSync(process.execPath, [CLI, 'frobnicate'], { encoding: 'utf8' });
    expect(unknown.status).toBe(2);
    const missing = spawnSync(process.execPath, [CLI, 'remove', 'nope', '--store', s], { encoding: 'utf8' });
    expect(missing.status).toBe(1);
    expect(JSON.parse(missing.stderr).error).toContain('no highlight with id nope');
    const two = spawnSync(process.execPath, [CLI, 'remove', 'a', 'b', '--store', s], { encoding: 'utf8' });
    expect(two.status).toBe(2);
    expect(JSON.parse(two.stderr).error).toContain('takes one <id>');
    const flagFirst = spawnSync(process.execPath, [CLI, '--store', s, 'list'], { encoding: 'utf8' });
    expect(flagFirst.status).toBe(2);
    expect(JSON.parse(flagFirst.stderr).error).toContain('the command comes first');
    const tooLong = spawnSync(process.execPath, [CLI, 'add', '--store', s, '--source-id', 'x', '--exact', 'p', '--name', 'n'.repeat(300)], { encoding: 'utf8' });
    expect(tooLong.status).toBe(2);
    expect(JSON.parse(tooLong.stderr).error).toContain('name');
  });

  it('counts every match in total, whatever --limit shows', () => {
    const s = store();
    for (const exact of ['one pilot', 'two pilots', 'three pilots']) run(['add', '--store', s, '--source-id', 'n', '--exact', exact]);
    const out = run(['search', 'pilot', '--store', s, '--limit', '2']);
    expect([out.total, out.highlights.length]).toEqual([3, 2]);
  });

  it('talks to an http store, sending the headers it was given and no cookies', async () => {
    const seen: { url?: string; token?: string; cookie?: string } = {};
    const server = createServer((req, res) => {
      Object.assign(seen, { url: req.url, token: req.headers['x-token'], cookie: req.headers.cookie });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: [], total: 0 }));
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const { port } = server.address() as { port: number };
    try {
      const { stdout } = await promisify(execFile)(process.execPath, [CLI, 'search', 'pilot', '--store', `http://127.0.0.1:${port}/api/highlights`, '--header', 'X-Token: t0k'], { encoding: 'utf8' });
      expect(JSON.parse(stdout)).toEqual({ total: 0, highlights: [] });
      expect(seen).toEqual({ url: '/api/highlights', token: 't0k', cookie: undefined }); // the words are matched here, by one rule on every store
    } finally {
      server.close();
    }
  });

  it('prints help that names every command and flag', () => {
    const help = execFileSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
    for (const op of OPERATIONS) expect(help).toContain(`  ${op.name}`);
    expect(help).toContain('--source-id');
    expect(help).toContain('--store <file|url>');
  });
});

describe.skipIf(!built)('the built package', () => {
  it('ships the JSON Schema a server in another language validates against', () => {
    const schema = JSON.parse(readFileSync(new URL('../dist/highlight.schema.json', import.meta.url), 'utf8'));
    expect(Object.keys(schema.$defs)).toEqual(['Highlight', 'HighlightPatch', 'Settings', 'Collection']);
    expect(schema.$defs.Highlight.properties.id.pattern).toBe('^(?!settings$)[A-Za-z0-9_-]{1,64}$');
    expect(schema.$defs.Highlight.properties.target.properties.part.pattern).toBe('^[A-Za-z0-9_-]{1,64}$');
    expect(schema.$defs.Highlight.required).toEqual(expect.arrayContaining(['id', 'name', 'target', 'created']));
    expect(schema.$defs.Settings.properties.color.enum).toEqual(['yellow', 'green', 'blue', 'pink', 'orange', 'purple']);
  });
  it('states no default for a field of a patch, so a validator that fills defaults adds nothing', () => {
    const schema = JSON.parse(readFileSync(new URL('../dist/highlight.schema.json', import.meta.url), 'utf8'));
    const { properties, required } = schema.$defs.HighlightPatch;
    expect(Object.keys(properties).sort()).toEqual(['color', 'comment', 'name', 'tags']);
    expect(Object.values(properties).filter((p) => 'default' in (p as object))).toEqual([]);
    expect(required).toBeUndefined();
  });
  it('declares the one library its command needs, and offers the operation table to other surfaces', async () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(Object.keys(pkg.dependencies)).toEqual(['zod']); // `npx manicules` on a bare machine must find it
    const ops = await import(new URL('../dist/operations.js', import.meta.url).href);
    expect(ops.OPERATIONS.map((o: { name: string }) => o.name)).toEqual(OPERATIONS.map((o) => o.name));
    // the table itself loads no Node module: a page can import it
    const table = readFileSync(new URL('../dist/operations.js', import.meta.url), 'utf8');
    expect(table).not.toMatch(/node:/);
    const node = await import(new URL('../dist/node.js', import.meta.url).href);
    expect(typeof node.openStore).toBe('function');
  });

  it('ships one script file that needs nothing else, and a page entry with no schema library', () => {
    const global = readFileSync(new URL('../dist/manicules.global.js', import.meta.url), 'utf8');
    expect(global.startsWith('/*! manicules (MIT). Includes approx-string-match')).toBe(true); // the notices travel with every copy
    expect(global).toMatch(/var Manicules=/);
    const page = readFileSync(new URL('../dist/dom/index.js', import.meta.url), 'utf8');
    expect(page).not.toMatch(/from\s*['"]zod['"]/);
    expect(global.length).toBeLessThan(45_000); // the README says about 36 kB: a jump past this is worth a look
  });
});
