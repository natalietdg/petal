// Terminal look and feel settings (Customize › Look › Terminal); config-store and the renderer share the bounds and cleaning.

export interface TerminalPrefs {
  fontFamily: string; // a CSS font-family list, first match wins per glyph
  lineHeight: number; // multiple of the font size
  letterSpacing: number; // extra px between cells
  copyOnSelect: boolean;
}

export interface NumberRange { min: number; max: number; step: number }

// Today's calm, airy look since the first release; the settings let a dense-terminal user tighten it.
export const DEFAULT_FONT_FAMILY = '"Atkinson Hyperlegible Mono", monospace';
export const LINE_HEIGHT: Readonly<NumberRange> = Object.freeze({ min: 1, max: 2, step: 0.05 });
export const LETTER_SPACING: Readonly<NumberRange> = Object.freeze({ min: 0, max: 4, step: 0.5 });
export const FONT_FAMILY_MAX = 300;

export const DEFAULT_TERMINAL_PREFS: Readonly<TerminalPrefs> = Object.freeze({
  fontFamily: DEFAULT_FONT_FAMILY,
  lineHeight: 1.5,
  letterSpacing: 1,
  copyOnSelect: false,
});

// Characters that could end the CSS value or the canvas font string; quotes and commas stay.
const UNSAFE = /[;{}<>\\\n\r\t]/g;

// Her list, cleaned, always ending in generic monospace so a missing font never falls back to a proportional one.
// Not text keeps the saved one; blank goes back to the default.
export function cleanFontFamily(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const list = value.replace(UNSAFE, '').slice(0, FONT_FAMILY_MAX)
    .split(',').map((name) => name.trim()).filter((name) => name && name !== '"' && name !== "'");
  if (!list.length) return DEFAULT_FONT_FAMILY;
  if (!list.some((name) => name.toLowerCase() === 'monospace')) list.push('monospace');
  return list.join(', ');
}

// Onto the range's grid and inside its bounds; anything but a finite number keeps the saved one.
export function cleanNumber(value: unknown, range: NumberRange, fallback: number): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  const snapped = range.min + Math.round((n - range.min) / range.step) * range.step;
  return Math.min(range.max, Math.max(range.min, Number(snapped.toFixed(2))));
}

// WebGL contexts are capped per page (~16 in Chromium), so only a shown terminal holds one.
export type GpuStep = 'attach' | 'release' | 'none';
export const MAX_WEBGL_FAILURES = 3; // lost or refused this often, the tab stays on the DOM renderer

export function gpuStep(shown: boolean, attached: boolean, failures: number): GpuStep {
  if (!shown) return attached ? 'release' : 'none';
  return attached || failures >= MAX_WEBGL_FAILURES ? 'none' : 'attach';
}
