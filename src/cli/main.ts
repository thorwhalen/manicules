#!/usr/bin/env node
/**
 * The `manicules` CLI: the operation table (`../operations.ts`) over a store, as commands.
 *
 *     manicules add --source-id notes --source-title "Field notes" --exact "a passage"
 *     manicules search passage
 *     manicules edit <id> --comment "why it matters" --tags "method, later"
 *     manicules remove <id>
 *
 * `--store` says where the highlights are: a JSON file (default
 * `~/.local/share/manicules/highlights.json`) or an http(s) address answering the routes
 * of `httpStore` (`--header "Name: value"` adds a request header, repeatable). Every
 * command prints one JSON object on stdout; an error prints `{"error": ...}` on stderr
 * and exits 1 (2 for a usage mistake).
 */
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { UsageError, defaultStorePath, openStore } from '../node.js';
import { OPERATIONS, type Operation } from '../operations.js';

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
/** What an input field is underneath its `optional()`: `boolean` is a flag, `array` a comma separated value. */
const kindOf = (t: z.ZodType): string | undefined => {
  let inner: any = t;
  while (inner?.def?.innerType) inner = inner.def.innerType;
  return inner?.def?.type;
};
const isBoolean = (t: z.ZodType): boolean => kindOf(t) === 'boolean';

function help(): string {
  const lines = ['manicules: saved highlights (keep a passage of a page, find it again).', '', 'Usage: manicules <command> [options]', '', 'Commands'];
  for (const op of OPERATIONS as readonly Operation[]) {
    lines.push(`  ${op.name}${op.positional ? ` <${op.positional}>` : ''}`.padEnd(22) + op.description);
    for (const [key, type] of Object.entries(op.input)) {
      if (key === op.positional) continue;
      lines.push(`      --${kebab(key)}`.padEnd(26) + ((type as z.ZodType).description ?? ''));
    }
  }
  lines.push('', 'Everywhere', `  --store <file|url>    where the highlights are (default ${defaultStorePath()})`, '  --header "Name: value"  a request header for an http store (repeatable)', '  --help');
  return lines.join('\n');
}

export async function main(argv: string[]): Promise<number> {
  const [name, ...rest] = argv;
  if (!name || name === '--help' || name === '-h' || name === 'help') {
    process.stdout.write(`${help()}\n`);
    return name ? 0 : 2;
  }
  const op = (OPERATIONS as readonly Operation[]).find((o) => o.name === name);
  try {
    if (name.startsWith('-')) throw new UsageError(`the command comes first: manicules <command> [options]; commands: ${OPERATIONS.map((o) => o.name).join(', ')}`);
    if (!op) throw new UsageError(`unknown command ${JSON.stringify(name)}; commands: ${OPERATIONS.map((o) => o.name).join(', ')}`);
    const options: Record<string, { type: 'string' | 'boolean'; multiple?: boolean }> = { store: { type: 'string' }, header: { type: 'string', multiple: true }, help: { type: 'boolean' } };
    for (const [key, type] of Object.entries(op.input)) options[kebab(key)] = { type: isBoolean(type as z.ZodType) ? 'boolean' : 'string' };
    let parsed;
    try {
      parsed = parseArgs({ args: rest, options, allowPositionals: true, strict: true });
    } catch (e) {
      throw new UsageError((e as Error).message);
    }
    if (parsed.values.help) {
      process.stdout.write(`${help()}\n`);
      return 0;
    }
    const input: Record<string, unknown> = {};
    for (const [key, type] of Object.entries(op.input)) {
      const v = parsed.values[kebab(key)];
      if (v === undefined) continue;
      // a list is written comma separated on a command line; "" is the empty list
      input[key] = kindOf(type as z.ZodType) === 'array' ? String(v).split(',').map((part) => part.trim()).filter(Boolean) : v;
    }
    if (parsed.positionals.length) {
      if (!op.positional) throw new UsageError(`${op.name} takes no bare argument, got ${JSON.stringify(parsed.positionals[0])}`);
      if (parsed.positionals.length > 1 && !op.joined) throw new UsageError(`${op.name} takes one <${op.positional}>, got ${parsed.positionals.length}: ${parsed.positionals.join(' ')}`);
      input[op.positional] = parsed.positionals.join(' ');
    }
    const checked = z.object(op.input).safeParse(input);
    if (!checked.success) throw new UsageError(checked.error.issues.map((i) => `--${kebab(String(i.path[0] ?? ''))}: ${i.message}`).join('; '));
    const store = openStore(parsed.values.store as string | undefined, (parsed.values.header as string[] | undefined) ?? []);
    process.stdout.write(`${JSON.stringify(await op.run(checked.data, store), null, 2)}\n`);
    return 0;
  } catch (e) {
    // a value the schema refuses (a passage too long, a colour that is none of the six) is the caller's mistake
    const usage = e instanceof UsageError || e instanceof z.ZodError;
    const message = e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ') : (e as Error).message;
    process.stderr.write(`${JSON.stringify({ error: message })}\n`);
    return usage ? 2 : 1;
  }
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
