import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PALETTE } from '../src/index';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const dark = css.split('@media (prefers-color-scheme: dark)').slice(1).map((part) => part.slice(0, part.indexOf('\n}\n'))).join('\n');
const light = css.replace(/@media \(prefers-color-scheme: dark\) \{[\s\S]*?\n\}\n/g, '');

type Rgba = [number, number, number, number];
const parse = (v: string): Rgba => {
  const m = /rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/.exec(v);
  if (!m) throw new Error(`not an rgb() colour: ${v}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
};
const token = (sheet: string, name: string) => parse(new RegExp(`--mn-${name}: ([^;]+);`).exec(sheet)![1]!);
const painted = (sheet: string, name: string) => parse(new RegExp(`::highlight\\(mn-${name}\\) \\{ background-color: ([^;]+); \\}`).exec(sheet)![1]!);

const over = ([r, g, b, a]: Rgba, [br, bg, bb]: [number, number, number]) => [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)] as [number, number, number];
const luminance = ([r, g, b]: [number, number, number]) => {
  const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const contrast = (a: [number, number, number], b: [number, number, number]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

// A light page (dark text on near-white) and a dark one (light text on near-black).
const PAGES = { light: { sheet: light, bg: [250, 250, 247], fg: [29, 29, 27] }, dark: { sheet: dark, bg: [18, 19, 22], fg: [231, 231, 227] } } as const;

describe('the highlight colours', () => {
  it.each(PALETTE)('%s is drawn in the colour its swatch shows, in both schemes', (name) => {
    expect(painted(light, name)).toEqual(token(light, name));
    expect(painted(dark, name)).toEqual(token(dark, name));
  });

  // Light pages: 7:1 (AAA). Dark pages: 5.5:1, well past AA (4.5): a dark highlight has to be strong
  // enough to read as a highlighter and not as a smudge, and that costs a little contrast.
  const FLOOR = { light: 7, dark: 5.5 };
  it.each(PALETTE.flatMap((name) => (['light', 'dark'] as const).map((scheme) => [name, scheme] as const)))('%s keeps body text readable on a %s page', (name, scheme) => {
    const page = PAGES[scheme];
    const bg = over(painted(page.sheet, name), [...page.bg] as [number, number, number]);
    expect(contrast(bg, [...page.fg] as [number, number, number])).toBeGreaterThanOrEqual(FLOOR[scheme]);
  });

  it.each(PALETTE.flatMap((name) => (['light', 'dark'] as const).map((scheme) => [name, scheme] as const)))('%s is visibly different from a %s page', (name, scheme) => {
    const page = PAGES[scheme];
    const bg = over(painted(page.sheet, name), [...page.bg] as [number, number, number]);
    const distance = Math.hypot(...bg.map((c, i) => c - page.bg[i]!));
    expect(distance).toBeGreaterThan(scheme === 'dark' ? 70 : 45);
  });

  it('has a rule for every colour of the palette and no other', () => {
    const named = [...light.matchAll(/::highlight\(mn-([a-z]+)\)/g)].map((m) => m[1]);
    expect(new Set(named)).toEqual(new Set([...PALETTE, 'noted', 'current', 'focus']));
  });
});

describe('the widget\'s own look', () => {
  it('never sets a font family or a base size on its roots (the host\'s typography shows through)', () => {
    expect(css).not.toMatch(/font-family/);
    expect(css).not.toMatch(/\.mn-(layer|list|card)[^{]*\{[^}]*font:(?! inherit)/);
  });
  it('makes [hidden] win over its own display rules', () => {
    expect(css).toMatch(/\.mn-layer \[hidden\],[\s\S]*display: none !important/);
  });
  it('keeps text inputs at 16px or more, so a phone does not zoom on focus', () => {
    expect(css).toMatch(/\.mn-input \{[^}]*font-size: max\(16px, 1em\)/);
  });
  it('gates hover styles to devices that hover', () => {
    const outside = css.replace(/@media \(hover: hover\)[^{]*\{[\s\S]*?\n\}\n/g, '');
    expect(outside).not.toMatch(/:hover/);
  });
});
