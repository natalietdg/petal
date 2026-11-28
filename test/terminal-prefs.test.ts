// Terminal settings cleaning and the show/hide rule for WebGL contexts.
import { describe, expect, it, vi } from 'vitest';
import { removeTempDirs, useTempUserData } from './helpers';
import { DEFAULT_FONT_FAMILY, LETTER_SPACING, LINE_HEIGHT, MAX_WEBGL_FAILURES, cleanFontFamily, cleanNumber, gpuStep } from '../src/shared/terminal-prefs';

describe('terminal font family', () => {
  it('keeps her list and ends it in monospace', () => {
    expect(cleanFontFamily('"Berkeley Mono", "Symbols Nerd Font Mono"', 'x')).toBe('"Berkeley Mono", "Symbols Nerd Font Mono", monospace');
    expect(cleanFontFamily('Menlo, monospace', 'x')).toBe('Menlo, monospace');
  });

  it('goes back to the default when blank, and keeps the saved one for non-text', () => {
    expect(cleanFontFamily('  , ,', 'saved')).toBe(DEFAULT_FONT_FAMILY);
    expect(cleanFontFamily(42, 'saved')).toBe('saved');
  });

  it('strips characters that could break out of the CSS value', () => {
    expect(cleanFontFamily('Menlo; color: red}<x>', 'x')).toBe('Menlo color: redx, monospace');
  });

  it('caps the length', () => {
    expect(cleanFontFamily('a'.repeat(1000), 'x').length).toBeLessThanOrEqual(300 + ', monospace'.length);
  });
});

describe('terminal spacing numbers', () => {
  it('snaps to the step and clamps', () => {
    expect(cleanNumber(1.12, LINE_HEIGHT, 1.5)).toBe(1.1);
    expect(cleanNumber(9, LINE_HEIGHT, 1.5)).toBe(LINE_HEIGHT.max);
    expect(cleanNumber(-3, LETTER_SPACING, 1)).toBe(0);
    expect(cleanNumber('0.5', LETTER_SPACING, 1)).toBe(0.5);
  });

  it('keeps the saved value for anything unusable', () => {
    expect(cleanNumber('', LINE_HEIGHT, 1.5)).toBe(1.5);
    expect(cleanNumber(Number.NaN, LINE_HEIGHT, 1.5)).toBe(1.5);
    expect(cleanNumber(true, LINE_HEIGHT, 1.5)).toBe(1.5);
  });
});

describe('WebGL only while shown', () => {
  it('attaches when shown and gives the context back when hidden', () => {
    expect(gpuStep(true, false, 0)).toBe('attach');
    expect(gpuStep(false, true, 0)).toBe('release');
    expect(gpuStep(true, true, 0)).toBe('none');
    expect(gpuStep(false, false, 0)).toBe('none');
  });

  it('stays on the DOM renderer after repeated failures, and still releases', () => {
    expect(gpuStep(true, false, MAX_WEBGL_FAILURES - 1)).toBe('attach');
    expect(gpuStep(true, false, MAX_WEBGL_FAILURES)).toBe('none');
    expect(gpuStep(false, true, MAX_WEBGL_FAILURES)).toBe('release');
  });

  it('holds one context for twenty tabs with one shown', () => {
    const attached = Array.from({ length: 20 }, (_, i) => gpuStep(i === 7, false, 0) === 'attach');
    expect(attached.filter(Boolean)).toHaveLength(1);
  });
});

describe('terminal section in config-store', () => {
  it('defaults to today\'s look and cleans what Customize sends', async () => {
    useTempUserData();
    vi.resetModules();
    const config = await import('../src/main/config-store');
    expect(config.defaults().terminal).toEqual({ fontFamily: DEFAULT_FONT_FAMILY, lineHeight: 1.5, letterSpacing: 1, copyOnSelect: false });
    const saved = config.save({ terminal: { fontFamily: 'Menlo', lineHeight: 1.13, letterSpacing: 'wide', copyOnSelect: true } }).terminal;
    expect(saved).toEqual({ fontFamily: 'Menlo, monospace', lineHeight: 1.15, letterSpacing: 1, copyOnSelect: true });
    expect(config.reset('terminal').terminal).toEqual(config.defaults().terminal);
    removeTempDirs();
  });
});
