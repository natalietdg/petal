// The Shortcuts guide can't drift from the menu: every accelerator the menu binds must be a row in the guide.
import { describe, expect, it } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { menuTemplate, type MenuOptions } from '../src/main/menu';
import { ACCEL, GUIDE, guideAccelerators, keyChips, tabAccelerator, themeAccelerator } from '../src/shared/shortcuts';
import { READING_CHOICES } from '../src/shared/reading-choices';
import { isConcludePrompt } from '../src/shared/conclusion';

const noop = (): void => undefined;
const OPTIONS = new Proxy({ currentTheme: '', currentCat: '', currentScene: '', currentReading: '' } as unknown as MenuOptions, {
  get: (target, key) => (key in target ? target[key as keyof MenuOptions] : noop),
});

function accelerators(items: MenuItemConstructorOptions[]): string[] {
  return items.flatMap((item) => [
    ...(typeof item.accelerator === 'string' ? [item.accelerator] : []),
    ...(Array.isArray(item.submenu) ? accelerators(item.submenu) : []),
  ]);
}

describe('Shortcuts guide', () => {
  const menu = accelerators(menuTemplate(OPTIONS));

  it('lists every menu accelerator', () => {
    expect(menu.length).toBeGreaterThan(15);
    const missing = menu.filter((accelerator) => !guideAccelerators().includes(accelerator));
    expect(missing).toEqual([]);
  });

  it('lists nothing the menu does not bind', () => {
    expect(guideAccelerators().filter((accelerator) => !menu.includes(accelerator))).toEqual([]);
  });

  it('opens from ⌘/ in the Help menu', () => {
    const help = menuTemplate(OPTIONS).find((item) => item.role === 'help');
    const item = (help?.submenu as MenuItemConstructorOptions[]).find((entry) => entry.label === 'Keyboard Shortcuts');
    expect(item?.accelerator).toBe(ACCEL.shortcuts);
    expect(menu.filter((accelerator) => accelerator === ACCEL.shortcuts)).toHaveLength(1);
  });

  it('has the five groups and a conclude word Petal really recognises', () => {
    expect(GUIDE.map((group) => group.title)).toEqual(['Views', 'Sessions', 'Reading', 'Layout', 'Words for Claude']);
    const words = GUIDE.flatMap((group) => group.rows.flatMap((row) => (row.word ? [row.word] : [])));
    expect(words.filter((word) => word.startsWith('conclude')).every(isConcludePrompt)).toBe(true);
    expect(words).toContain('/factory');
  });

  it('binds Bigger Text (⌘= and ⌘+), Smaller Text and Actual Size in the View menu', () => {
    const view = menuTemplate(OPTIONS).find((item) => item.label === 'View');
    const items = (view?.submenu as MenuItemConstructorOptions[]).filter((entry) => /Text|Actual Size/.test(String(entry.label)));
    expect(items.map((entry) => [entry.label, entry.accelerator, entry.visible ?? true])).toEqual([
      ['Bigger Text', 'CmdOrCtrl+=', true], ['Bigger Text', 'CmdOrCtrl+Plus', false], ['Smaller Text', 'CmdOrCtrl+-', true], ['Actual Size', 'CmdOrCtrl+0', true],
    ]);
    expect(keyChips(ACCEL.biggerTextPlus)).toEqual(['⌘', '+']);
    expect(keyChips(ACCEL.smallerText)).toEqual(['⌘', '-']);
  });

  it('draws mac glyphs in menu-bar order', () => {
    expect(keyChips('CmdOrCtrl+Shift+O')).toEqual(['⇧', '⌘', 'O']);
    expect(keyChips('CmdOrCtrl+Alt+2')).toEqual(['⌥', '⌘', '2']);
    expect(keyChips('Ctrl+Shift+Tab')).toEqual(['⌃', '⇧', '⇥']);
    expect(keyChips('CmdOrCtrl+/')).toEqual(['⌘', '/']);
    expect(keyChips('Home')).toEqual(['Home']);
  });

  it('gives ⌘1–8 and ⌘9 to tabs and ⌃⌘N to themes, each bound once', () => {
    const shell = menuTemplate(OPTIONS).find((item) => item.label === 'Shell');
    const jumps = (shell?.submenu as MenuItemConstructorOptions[]).filter((entry) => /^(Tab \d|Last Tab)$/.test(String(entry.label)));
    expect(jumps.map((entry) => entry.accelerator)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => `CmdOrCtrl+${n}`));
    expect(jumps.every((entry) => entry.visible === false && entry.acceleratorWorksWhenHidden)).toBe(true);
    expect(keyChips(themeAccelerator(0))).toEqual(['⌃', '⌘', '1']);
    expect(tabAccelerator(0)).toBe('CmdOrCtrl+1');
    expect(new Set(menu).size).toBe(menu.length);
  });

  it('leaves reading styles unbound (⌥⌘N is iTerm’s window switch) but lists them in the View menu and the guide', () => {
    const view = menuTemplate(OPTIONS).find((item) => item.label === 'View');
    const labels = READING_CHOICES.map(([, label]) => label);
    const items = (view?.submenu as MenuItemConstructorOptions[]).flatMap((entry) => (Array.isArray(entry.submenu) ? entry.submenu : [entry]));
    const reading = items.filter((entry) => labels.includes(String(entry.label)));
    expect(reading.map((entry) => entry.label)).toEqual(labels);
    expect(reading.every((entry) => entry.accelerator === undefined)).toBe(true);
    expect(menu.some((accelerator) => accelerator.includes('Alt'))).toBe(false);
    expect(GUIDE.find((group) => group.title === 'Reading')?.rows.some((row) => row.gesture && labels.every((label) => row.does.includes(label)))).toBe(true);
  });

  it('puts Go to Next Waiting in the Shell menu on ⌘J', () => {
    const shell = menuTemplate(OPTIONS).find((item) => item.label === 'Shell');
    const item = (shell?.submenu as MenuItemConstructorOptions[]).find((entry) => entry.label === 'Go to Next Waiting');
    expect(item?.accelerator).toBe(ACCEL.nextWaiting);
    expect(keyChips(ACCEL.nextWaiting)).toEqual(['⌘', 'J']);
  });
});

