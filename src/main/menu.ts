import { Menu, type MenuItemConstructorOptions } from 'electron';
import themesJson from '../themes.json';
import { LOCAL_CATS } from '../shared/local-cats';
import { READING_CHOICES } from '../shared/reading-choices';
import { ACCEL, TAB_JUMPS, tabAccelerator, themeAccelerator } from '../shared/shortcuts';
import type { TextStep } from '../shared/text-size';
import type { Choice, Themes } from '../shared/types';

const themes: Themes = themesJson;

// Art lives in renderer/cat-art.ts; ids here must match its CATS keys. 'none' hides the pet; private local cats follow.
export const CAT_CHOICES: readonly Choice[] = [
  ['none', 'No pet'], ['mika', 'Mika'], ['miki', 'Miki'], ['kira', 'Kira'], ['hoshi', 'Hoshi'], ['corgi', 'Corgi'],
  ...LOCAL_CATS.map(({ id, pet }): Choice => [id, pet.name]),
];
// Ids match SCENES in renderer/scenes.js; 'none' shows the cat alone.
export const SCENE_CHOICES: readonly Choice[] = [
  ['none', 'No Scene'], ['cherry', 'Cherry Blossom Picnic'], ['beach', 'Seaside Afternoon'], ['night', 'City Lights'], ['starlit', 'Starlit Window'],
  ['planetarium', 'Planetarium'], ['rug', 'Autumn Reading Nook'], ['winter', 'Snowy Hearth'], ['izakaya', 'Izakaya'], ['howl', "Wizard's Loft"],
  ['study', "Wizard's Study"], ['midcentury', 'Vinyl Lounge'], ['tarot', 'Tarot Room'],
];
export { READING_CHOICES, isReadingChoice } from '../shared/reading-choices';

export interface MenuOptions {
  currentTheme: string;
  onThemeSelected: (id: string) => void;
  currentCat: string;
  onCatSelected: (id: string) => void;
  currentScene: string;
  onSceneSelected: (id: string) => void;
  currentReading: string;
  onReadingSelected: (id: string) => void;
  onNewWindow: () => void;
  onNewTab: () => void;
  onCloseTab: () => void;
  onCycleTab: (delta: number) => void;
  onGoToTab: (index: number) => void; // -1: the last tab
  onNextWaiting: () => void;
  onToggleReader: () => void;
  onToggleHistory: () => void;
  onFindInReader: () => void;
  onToggleBoard: () => void;
  onToggleFocus: () => void;
  onToggleHeaders: () => void;
  onTextSize: (step: TextStep) => void;
  onStopClaude: () => void;
  onOpenSettings: () => void;
  onOpenPetGuide: () => void;
  onOpenColourKey: () => void;
  onToggleShortcuts: () => void;
  onOpenRepo: () => void;
  onCheckForUpdates: () => void;
}

// Pure, so the Shortcuts guide's drift test can read every accelerator without Electron.
export function menuTemplate({ currentTheme, onThemeSelected, currentCat, onCatSelected, currentScene, onSceneSelected, currentReading, onReadingSelected, onNewWindow, onNewTab, onCloseTab, onCycleTab, onGoToTab, onNextWaiting, onToggleReader, onToggleHistory, onFindInReader, onToggleBoard, onToggleFocus, onToggleHeaders, onTextSize, onStopClaude, onOpenSettings, onOpenPetGuide, onOpenColourKey, onToggleShortcuts, onOpenRepo, onCheckForUpdates }: MenuOptions): MenuItemConstructorOptions[] {
  const themeItems: MenuItemConstructorOptions[] = Object.entries(themes).map(([id, theme], index) => ({
    label: theme.label,
    type: 'radio',
    checked: id === currentTheme,
    accelerator: themeAccelerator(index),
    click: () => onThemeSelected(id),
  }));

  const catItems: MenuItemConstructorOptions[] = CAT_CHOICES.map(([id, label]) => ({
    label,
    type: 'radio',
    checked: id === currentCat,
    click: () => onCatSelected(id),
  }));

  const sceneItems: MenuItemConstructorOptions[] = SCENE_CHOICES.map(([id, label]) => ({
    label,
    type: 'radio',
    checked: id === currentScene,
    click: () => onSceneSelected(id),
  }));

  // No accelerators: ⌥⌘N is iTerm's window switch.
  const readingItems: MenuItemConstructorOptions[] = READING_CHOICES.map(([id, label]) => ({
    label,
    type: 'radio',
    checked: id === currentReading,
    click: () => onReadingSelected(id),
  }));

  // ⌘1–8 and ⌘9 (last), hidden like Chrome's: the Shortcuts guide lists them.
  const tabJumpItems: MenuItemConstructorOptions[] = [
    ...Array.from({ length: TAB_JUMPS }, (_, index): MenuItemConstructorOptions => ({ label: `Tab ${index + 1}`, accelerator: tabAccelerator(index), click: () => onGoToTab(index), visible: false, acceleratorWorksWhenHidden: true })),
    { label: 'Last Tab', accelerator: ACCEL.lastTab, click: () => onGoToTab(-1), visible: false, acceleratorWorksWhenHidden: true },
  ];

  return [
    {
      label: 'Petal', // macOS titles the first menu with the app name either way
      submenu: [
        { role: 'about' },
        { label: 'Check for Updates…', click: onCheckForUpdates },
        { type: 'separator' },
        { label: 'Settings…', accelerator: ACCEL.settings, click: onOpenSettings },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Shell',
      submenu: [
        { label: 'New Tab', accelerator: ACCEL.newTab, click: onNewTab },
        { label: 'New Window', accelerator: ACCEL.newWindow, click: onNewWindow },
        { label: 'Open Repo…', accelerator: ACCEL.openRepo, click: onOpenRepo },
        { type: 'separator' },
        { label: 'Stop Claude', accelerator: ACCEL.stopClaude, click: onStopClaude },
        { type: 'separator' },
        { label: 'Next Tab', accelerator: ACCEL.nextTab, click: () => onCycleTab(1) },
        { label: 'Previous Tab', accelerator: ACCEL.previousTab, click: () => onCycleTab(-1) },
        // Ctrl+Tab too, as in Safari and Terminal.
        { label: 'Next Tab', accelerator: ACCEL.nextTabCtrl, click: () => onCycleTab(1), visible: false, acceleratorWorksWhenHidden: true },
        { label: 'Previous Tab', accelerator: ACCEL.previousTabCtrl, click: () => onCycleTab(-1), visible: false, acceleratorWorksWhenHidden: true },
        ...tabJumpItems,
        { label: 'Go to Next Waiting', accelerator: ACCEL.nextWaiting, click: onNextWaiting },
        { type: 'separator' },
        { label: 'Close Tab', accelerator: ACCEL.closeTab, click: onCloseTab },
        { role: 'close', label: 'Close Window', accelerator: ACCEL.closeWindow },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Minimise Terminal', accelerator: ACCEL.minimiseTerminal, click: onToggleReader },
        // The Focus control's two levels (renderer/focus-mode.ts); each key toggles its own level.
        { label: 'Focus: Minimise Headers', accelerator: ACCEL.minimiseHeaders, click: onToggleHeaders },
        { label: 'Focus: Only the Reply', accelerator: ACCEL.focus, click: onToggleFocus },
        { label: 'History', accelerator: ACCEL.history, click: onToggleHistory },
        { label: 'Find in Reader', accelerator: ACCEL.findInReader, click: onFindInReader },
        { label: 'Sessions Board', accelerator: ACCEL.board, click: onToggleBoard },
        { type: 'separator' },
        // Acts on the terminal when it has focus, otherwise the reader (renderer/text-size.ts).
        { label: 'Bigger Text', accelerator: ACCEL.biggerText, click: () => onTextSize(1) },
        { label: 'Bigger Text', accelerator: ACCEL.biggerTextPlus, click: () => onTextSize(1), visible: false, acceleratorWorksWhenHidden: true },
        { label: 'Smaller Text', accelerator: ACCEL.smallerText, click: () => onTextSize(-1) },
        { label: 'Actual Size', accelerator: ACCEL.actualSize, click: () => onTextSize(0) },
        { type: 'separator' },
        ...readingItems,
      ],
    },
    { label: 'Theme', submenu: themeItems },
    { label: 'Pet', submenu: [...catItems, { type: 'separator' }, { label: 'Scene', submenu: sceneItems }] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'Get started', click: onOpenPetGuide }, { label: 'Colour key', click: onOpenColourKey }, { type: 'separator' }, { label: 'Keyboard Shortcuts', accelerator: ACCEL.shortcuts, click: onToggleShortcuts }] },
  ];
}

export function buildMenu(options: MenuOptions): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(options)));
}
