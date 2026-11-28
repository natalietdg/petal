import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { MIN_CONTRAST, toXterm } from './theme';
import * as terminalFind from './terminal-find';
import { noteTerminalRows } from './layout';
import { pathsFromUriList, quotePaths } from '../shared/quote-path';
import { TERMINAL_FONT } from '../shared/text-size';
import { DEFAULT_TERMINAL_PREFS, gpuStep, type TerminalPrefs } from '../shared/terminal-prefs';
import { isIpcError } from './dom';
import type { TabId, Theme } from '../shared/types';

export const MONO_FONT = 'Atkinson Hyperlegible Mono';

export type RendererKind = 'webgl' | 'dom';

let prefs: TerminalPrefs = { ...DEFAULT_TERMINAL_PREFS }; // Customize › Look › Terminal
const live = new Set<{ term: Terminal; container: HTMLElement; refit: () => void }>();

export const SCROLLBACK_LINES = 10_000; // xterm keeps 1000 by default; long Claude sessions outgrow that

let fontSize = TERMINAL_FONT.initial; // new tabs open at the saved size (renderer/text-size.ts)

// ⌘= ⌘+ ⌘- ⌘0 belong to View › Bigger / Smaller Text / Actual Size, never to the shell.
const TEXT_SIZE_KEYS = new Set(['=', '+', '-', '0']);
const isTextSizeKey = (event: KeyboardEvent): boolean => event.metaKey && !event.ctrlKey && !event.altKey && TEXT_SIZE_KEYS.has(event.key);

export interface TermView {
  term: Terminal;
  readonly renderer: RendererKind; // live: 'dom' while hidden or after WebGL gave out
  refit: () => void;
}

// A WebGL context only while shown, so twenty tabs don't hit Chromium's ~16-context cap; without one xterm draws with the DOM.
function gpuRenderer(term: Terminal, isShown: () => boolean): { sync: () => void; kind: () => RendererKind } {
  let addon: WebglAddon | null = null;
  let failures = 0;
  const release = (): void => {
    addon?.dispose();
    addon = null;
  };
  const sync = (): void => {
    const step = gpuStep(isShown(), addon !== null, failures);
    if (step === 'release') release();
    if (step !== 'attach') return;
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        if (addon !== webgl) return;
        failures += 1;
        release();
        requestAnimationFrame(sync); // try again while shown, up to MAX_WEBGL_FAILURES
      });
      term.loadAddon(webgl);
      addon = webgl;
    } catch {
      failures += 1;
    }
  };
  return { sync, kind: () => (addon ? 'webgl' : 'dom') };
}

// Copy on select, on release so a drag writes the clipboard once.
function wireCopyOnSelect(container: HTMLElement, term: Terminal): void {
  container.addEventListener('mouseup', (event) => {
    if (!prefs.copyOnSelect || !term.hasSelection() || !term.element?.contains(event.target as Node)) return; // not from the find bar
    void navigator.clipboard.writeText(term.getSelection()).catch(() => undefined);
  });
}

// Ctrl+V makes Claude Code read the clipboard itself, so a pasted image arrives as [Image #n].
const CTRL_V = '\x16';

// A paste that is only an image (a screenshot), with no text to type.
export const isImageOnly = (data: DataTransfer | null): boolean =>
  Boolean(data) && !data?.getData('text/plain') && [...(data?.items ?? [])].some((item) => item.kind === 'file' && item.type.startsWith('image/'));

const carriesFiles = (data: DataTransfer | null): boolean => Boolean(data?.types.includes('Files') || data?.types.includes('text/uri-list'));

// Absolute paths of dropped files; Finder gives Files, other apps may give only file:// URLs.
export function droppedPaths(data: DataTransfer | null): string[] {
  if (!data) return [];
  const fromFiles = [...data.files].map((file) => window.pastel.pathForFile(file)).filter(Boolean);
  return fromFiles.length ? fromFiles : pathsFromUriList(data.getData('text/uri-list'));
}

// Lets a drop land: without preventDefault on dragover, the browser never fires drop.
export function acceptFileDrags(target: HTMLElement): void {
  target.addEventListener('dragover', (event) => {
    if (!carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
}

// Paste and drop on the terminal: an image becomes Claude's Ctrl+V, files become quoted paths.
function wireFiles(container: HTMLElement, term: Terminal, tabId: TabId): void {
  // Capture phase, so xterm's own paste handler never sees an image-only paste.
  container.addEventListener('paste', (event) => {
    if (!term.element?.contains(event.target as Node)) return; // a paste into the find bar stays there
    if (!isImageOnly(event.clipboardData)) return;
    event.preventDefault();
    event.stopPropagation();
    window.pastel.write(tabId, CTRL_V);
  }, { capture: true });
  acceptFileDrags(container);
  container.addEventListener('drop', (event) => {
    const paths = droppedPaths(event.dataTransfer);
    if (!paths.length) return;
    event.preventDefault();
    term.paste(`${quotePaths(paths)} `);
    term.focus();
  });
}

// Now and after xterm's viewport catches up with the new size: its scroll sync can pull the view back up a line.
export function pinToBottom(term: Terminal): void {
  term.scrollToBottom();
  requestAnimationFrame(() => term.scrollToBottom());
}

// One xterm per tab; its pty output is routed in by tabs.ts.
export function create(container: HTMLElement, theme: Theme, tabId: TabId): TermView {
  const term = new Terminal({
    fontFamily: prefs.fontFamily,
    fontSize,
    lineHeight: prefs.lineHeight,
    letterSpacing: prefs.letterSpacing,
    fontWeight: 400,
    fontWeightBold: 700,
    cursorStyle: 'bar',
    cursorBlink: false,
    macOptionIsMeta: true,
    macOptionClickForcesSelection: true, // ⌥-drag selects even while Claude Code has mouse reporting on
    theme: toXterm(theme),
    minimumContrastRatio: MIN_CONTRAST,
    scrollback: SCROLLBACK_LINES,
    allowProposedApi: true, // find highlights use term.registerDecoration, a proposed API that throws otherwise
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon((_event, url) => window.pastel.openLink(url)));
  terminalFind.attach(container, term);
  term.open(container);
  const gpu = gpuRenderer(term, () => container.offsetHeight > 0);

  // Hidden pane (reader-only) or background tab has no size; fitting it would collapse the grid.
  const refit = () => {
    if (container.offsetHeight <= 0) return;
    const buffer = term.buffer.active;
    const atBottom = buffer.viewportY >= buffer.baseY;
    fit.fit();
    if (atBottom) pinToBottom(term); // reflowing a long scrollback can leave the view short of the bottom
    const screen = container.querySelector<HTMLElement>('.xterm-screen');
    if (screen && term.rows > 0) noteTerminalRows(term.rows, screen.offsetHeight / term.rows);
  };
  // Showing or hiding a tab resizes its host to or from zero, so this is where WebGL is taken and given back.
  new ResizeObserver(() => { gpu.sync(); refit(); }).observe(container);
  gpu.sync(); // WebGL's cell size before the first fit, so the shell spawns at its final grid and no resize lands mid-command
  refit();

  term.attachCustomKeyEventHandler((event) => !isTextSizeKey(event));
  term.onResize(({ cols, rows }) => window.pastel.resize(tabId, { cols, rows }));
  term.onData((data) => window.pastel.write(tabId, data));
  wireFiles(container, term, tabId);
  wireCopyOnSelect(container, term);
  live.add({ term, container, refit });

  return { term, get renderer() { return gpu.kind(); }, refit };
}

// Font family, line height and letter spacing on every open xterm and new ones; copy on select is read on each release.
export function applyPrefs(next: TerminalPrefs): void {
  prefs = { ...next };
  for (const view of [...live]) {
    if (!view.container.isConnected) { live.delete(view); continue; } // its tab closed
    const { options } = view.term;
    if (options.fontFamily === prefs.fontFamily && options.lineHeight === prefs.lineHeight && options.letterSpacing === prefs.letterSpacing) continue;
    const buffer = view.term.buffer.active;
    const atBottom = buffer.viewportY >= buffer.baseY;
    Object.assign(options, { fontFamily: prefs.fontFamily, lineHeight: prefs.lineHeight, letterSpacing: prefs.letterSpacing });
    view.refit(); // a hidden tab refits when it is shown
    if (atBottom) pinToBottom(view.term);
  }
}

// Saved settings at start; on focus too, so a change made in another window reaches this one.
const loadPrefs = (): void => {
  void window.pastel.config.get().then((state) => { if (!isIpcError(state) && state.config.terminal) applyPrefs(state.config.terminal); });
};
loadPrefs();
window.addEventListener('focus', loadPrefs);

export const setNewTabFontSize = (px: number): void => { fontSize = px; };

// The new size refits the grid, so the pty resizes and Claude Code redraws; a view at the bottom stays there.
export function setFontSize({ term, refit }: Pick<TermView, 'term' | 'refit'>, px: number): void {
  if (term.options.fontSize === px) return;
  const buffer = term.buffer.active;
  const atBottom = buffer.viewportY >= buffer.baseY;
  term.options.fontSize = px;
  refit(); // a hidden tab refits when it is activated
  if (atBottom) pinToBottom(term);
}
