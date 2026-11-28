import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeTempDirs, tmpLeftovers, useTempUserData } from './helpers';

type ConfigStore = typeof import('../src/main/config-store');

let dir: string;
let config: ConfigStore;

beforeEach(async () => {
  dir = useTempUserData();
  vi.resetModules();
  config = await import('../src/main/config-store');
});
afterEach(removeTempDirs);

const configFile = () => path.join(dir, 'config.json');

describe('config-store defaults and load', () => {
  it('has every section with the documented defaults', () => {
    const d = config.defaults();
    expect(Object.keys(d)).toEqual(['organizer', 'flowTitles', 'responseHook', 'sessions', 'tarot', 'welcome', 'notesPanel', 'layout', 'history', 'reader', 'pet', 'getStarted', 'onboarding', 'claudeFolder', 'library', 'lessons', 'background', 'updates', 'calm', 'text', 'testing', 'attention', 'advanced', 'conclude', 'board', 'terminal']);
    expect(d.layout).toEqual({ splits: {}, terminalMinimised: false, autoCollapse: true });
    expect(d.history).toEqual({ listCollapsed: false, favorites: [] });
    expect(d.pet).toEqual({ size: 'normal' });
    expect(d.text).toEqual({ terminalFontSize: 16, readerPercent: 100 }); // today's look
    expect(d.reader).toEqual({ bannersCollapsed: false, headersMinimised: false, justAnswer: false });
    expect(d.welcome).toEqual({ seen: false });
    expect(d.getStarted).toEqual({ done: [] });
    expect(d.claudeFolder).toEqual({ choice: 'unasked' });
    expect(d.onboarding).toEqual({ step: 'welcome' }); // a new install meets the pet guide
    expect(d.library).toEqual({ autoBuild: false }); // it spends her Claude plan, so she opts in
    expect(d.lessons).toEqual({ learn: false }); // same: opt in
    expect(d.background).toEqual({ model: 'haiku' }); // new installs; returning users get 'organizer' (migratedBase)
    expect(d.updates).toEqual({ lastNotifiedVersion: '', lastSeenVersion: '', autoCheck: true });
    expect(d.calm).toEqual({ stillMotion: false, easyReading: false, readerFirst: false }); // today's look and dock
    expect(d.notesPanel).toEqual({ open: 'auto', width: 320 });
    expect(d.sessions).toEqual({ maxOpen: 20 });
    expect(d.tarot).toEqual({ birthdate: '' });
    expect({ ...d.organizer, prompt: undefined }).toEqual({ enabled: false, intervalMinutes: 10, perPass: 12, model: 'haiku', prompt: undefined });
    expect(d.organizer.prompt).toMatch(/^You label a Claude Code work session/);
    expect(d.flowTitles.prompt).toMatch(/^You turn a work log into STATE CHANGES/);
    expect(d.responseHook).toEqual({ command: '', notify: false });
    expect(d.testing).toEqual({ notify: true }); // Testing notifications are on until she turns them off
    expect(config.MODELS).toEqual(['haiku', 'sonnet', 'opus']);
  });

  it('a leftover highTech section from a dev build loads fine and is dropped on the next save', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ highTech: { on: true, palette: 'amber' }, pet: { size: 'small' } }));
    const loaded = config.load();
    expect(loaded).not.toHaveProperty('highTech');
    expect(loaded.pet.size).toBe('small');
    config.save({});
    expect(JSON.parse(fs.readFileSync(configFile(), 'utf8'))).not.toHaveProperty('highTech');
  });

  it('defaults() returns a fresh copy each time', () => {
    const a = config.defaults();
    a.organizer.perPass = 99;
    expect(config.defaults().organizer.perPass).toBe(12);
  });

  it('missing file -> defaults', () => {
    expect(fs.existsSync(configFile())).toBe(false);
    expect(config.load()).toEqual(config.defaults());
  });

  it('corrupt file -> defaults', () => {
    fs.writeFileSync(configFile(), '{not json');
    expect(config.load()).toEqual({ ...config.defaults(), welcome: { seen: true }, background: { model: 'organizer' }, onboarding: { step: 'existing' }, advanced: { on: true } }); // a config file means a returning user
  });

  it('a corrupt file is moved aside once and never overwritten by the next save', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fs.writeFileSync(configFile(), '{"claudeFolder": {"choice": "allowed"}');
    expect(config.load().claudeFolder.choice).toBe('unasked');
    const aside = fs.readdirSync(dir).filter((f) => /^config\.broken-\d+\.json$/.test(f));
    expect(aside).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, aside[0]), 'utf8')).toBe('{"claudeFolder": {"choice": "allowed"}');
    expect(warn).toHaveBeenCalledTimes(1);
    config.save({ pet: { size: 'small' } });
    expect(config.load().welcome.seen).toBe(true);
    expect(fs.readFileSync(path.join(dir, aside[0]), 'utf8')).toBe('{"claudeFolder": {"choice": "allowed"}');
    expect(fs.readdirSync(dir).filter((f) => f.includes('.broken-'))).toHaveLength(1);
    warn.mockRestore();
  });

  it('a config saved before the Testing notifications switch reads it as on; off is kept', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ sessions: { maxOpen: 9 }, welcome: { seen: true } }));
    expect(config.load().testing.notify).toBe(true);
    expect(config.save({ testing: { notify: false } }).testing.notify).toBe(false);
    expect(config.load().testing.notify).toBe(false);
    expect(config.save({ testing: { notify: 'no' } }).testing.notify).toBe(false); // a non-boolean keeps the saved value
    expect(config.load().attention.renudgeMinutes).toBe(0); // remind me again starts off
    expect(config.save({ attention: { renudgeMinutes: 10 } }).attention.renudgeMinutes).toBe(10);
    expect(config.save({ attention: { renudgeMinutes: 999 } }).attention.renudgeMinutes).toBe(120);
  });

  it('a partial file is filled in from defaults and invalid values fall back to defaults', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ organizer: { perPass: 7, model: 'gpt-9' }, responseHook: { notify: 'yes' } }));
    const c = config.load();
    expect(c.organizer.perPass).toBe(7);
    expect(c.organizer.model).toBe('haiku');
    expect(c.organizer.intervalMinutes).toBe(10);
    expect(c.responseHook.notify).toBe(false);
  });
});

describe('config-store save validation', () => {
  it('clamps to 1 and 50, rejects an unknown model, empty prompt -> default', () => {
    const c = config.save({ organizer: { intervalMinutes: 0, perPass: 999, model: 'gpt', prompt: '   ' } });
    expect(c.organizer.intervalMinutes).toBe(1);
    expect(c.organizer.perPass).toBe(50);
    expect(c.organizer.model).toBe('haiku');
    expect(c.organizer.prompt).toBe(config.defaults().organizer.prompt);
  });

  it('interval max is 240, a non-number keeps the saved value', () => {
    config.save({ organizer: { perPass: 20 } });
    const c = config.save({ organizer: { intervalMinutes: 500, perPass: 'abc' } });
    expect(c.organizer.intervalMinutes).toBe(240);
    expect(c.organizer.perPass).toBe(20);
  });

  it('null and empty string numbers keep the saved value', () => {
    config.save({ organizer: { intervalMinutes: 30 } });
    expect(config.save({ organizer: { intervalMinutes: null } }).organizer.intervalMinutes).toBe(30);
    expect(config.save({ organizer: { intervalMinutes: '' } }).organizer.intervalMinutes).toBe(30);
  });

  it('rounds numbers, accepts every whitelisted model', () => {
    expect(config.save({ organizer: { intervalMinutes: 7.4 } }).organizer.intervalMinutes).toBe(7);
    expect(config.save({ organizer: { intervalMinutes: '12.6' } }).organizer.intervalMinutes).toBe(13);
    for (const model of config.MODELS) expect(config.save({ organizer: { model } }).organizer.model).toBe(model);
  });

  it('a bad model keeps the saved model, not the default', () => {
    config.save({ organizer: { model: 'opus' } });
    expect(config.save({ organizer: { model: 'gpt-4' } }).organizer.model).toBe('opus');
    expect(config.save({ organizer: { model: 42 } }).organizer.model).toBe('opus');
  });

  it('trims the command, non-bool notify keeps the saved value', () => {
    config.save({ responseHook: { notify: true } });
    const c = config.save({ responseHook: { command: '  echo hi  ', notify: 'yes' } });
    expect(c.responseHook.command).toBe('echo hi');
    expect(c.responseHook.notify).toBe(true);
    expect(config.save({ responseHook: { notify: false } }).responseHook.notify).toBe(false);
  });

  it('a non-string command keeps the saved command', () => {
    config.save({ responseHook: { command: 'say hi' } });
    expect(config.save({ responseHook: { command: 7 } }).responseHook.command).toBe('say hi');
  });

  it('strips trailing whitespace from prompts but keeps leading text', () => {
    const c = config.save({ organizer: { prompt: 'Be brief.\n\n  ' }, flowTitles: { prompt: '  Terse.  ' } });
    expect(c.organizer.prompt).toBe('Be brief.');
    expect(c.flowTitles.prompt).toBe('  Terse.');
  });

  it('merges into one section only and persists to disk', () => {
    config.save({ organizer: { perPass: 33 }, responseHook: { command: 'true' } });
    config.save({ organizer: { intervalMinutes: 5 } });
    const onDisk = JSON.parse(fs.readFileSync(configFile(), 'utf8')) as ReturnType<ConfigStore['load']>;
    expect(onDisk.organizer.perPass).toBe(33);
    expect(onDisk.organizer.intervalMinutes).toBe(5);
    expect(onDisk.responseHook.command).toBe('true');
    expect(config.load()).toEqual(onDisk);
  });

  it('ignores unknown sections and keys', () => {
    const c = config.save({ organizer: { perPass: 3 }, ...({ bogus: { x: 1 } } as object) });
    expect(Object.keys(c)).toEqual(['organizer', 'flowTitles', 'responseHook', 'sessions', 'tarot', 'welcome', 'notesPanel', 'layout', 'history', 'reader', 'pet', 'getStarted', 'onboarding', 'claudeFolder', 'library', 'lessons', 'background', 'updates', 'calm', 'text', 'testing', 'attention', 'advanced', 'conclude', 'board', 'terminal']);
    expect(Object.keys(c.organizer)).toEqual(['enabled', 'intervalMinutes', 'perPass', 'model', 'prompt']);
  });

  it('notes panel keeps a known open state and clamps its width', () => {
    expect(config.save({ notesPanel: { open: 'open', width: 9999 } }).notesPanel).toEqual({ open: 'open', width: 520 });
    expect(config.save({ notesPanel: { open: 'sideways', width: 'wide' } }).notesPanel).toEqual({ open: 'open', width: 520 });
    expect(config.save({ notesPanel: { open: 'closed', width: 100 } }).notesPanel).toEqual({ open: 'closed', width: 260 });
  });

  it('atomic write leaves no .tmp', () => {
    config.save({ organizer: { perPass: 4 } });
    config.save({ organizer: { perPass: 5 } });
    expect(tmpLeftovers(dir)).toEqual([]);
  });

  it('notifies onChange listeners with the saved config until unsubscribed', () => {
    const seen: number[] = [];
    const off = config.onChange((c) => seen.push(c.organizer.perPass));
    config.save({ organizer: { perPass: 8 } });
    expect(off()).toBe(true);
    config.save({ organizer: { perPass: 9 } });
    expect(seen).toEqual([8]);
  });
});

describe('config-store reset', () => {
  it('reset one key keeps the rest', () => {
    config.save({ organizer: { prompt: 'Custom style: titles in Title Case.', intervalMinutes: 45 } });
    const c = config.reset('organizer.intervalMinutes');
    expect(c.organizer.intervalMinutes).toBe(10);
    expect(c.organizer.prompt).toBe('Custom style: titles in Title Case.');
  });

  it('reset a whole section restores its defaults and leaves other sections', () => {
    config.save({ organizer: { perPass: 40, model: 'opus' }, responseHook: { command: 'echo x' } });
    const c = config.reset('organizer');
    expect(c.organizer).toEqual(config.defaults().organizer);
    expect(c.responseHook.command).toBe('echo x');
  });

  it('rejects unknown paths', () => {
    expect(() => config.reset('organizer.nope')).toThrow('Unknown setting: organizer.nope');
    expect(() => config.reset('bogus')).toThrow(/Unknown setting/);
    expect(() => config.reset('')).toThrow(/Unknown setting/);
    expect(() => config.reset('constructor')).toThrow(/Unknown setting/);
  });
});

describe('config-store keeps saved values for unusable input', () => {
  it('blank, whitespace or boolean numbers keep the saved value', () => {
    config.save({ organizer: { intervalMinutes: 30, perPass: 7 } });
    const c = config.save({ organizer: { intervalMinutes: '   ', perPass: false } } as never);
    expect(c.organizer.intervalMinutes).toBe(30);
    expect(c.organizer.perPass).toBe(7);
  });

  it('a non-text prompt keeps the saved prompt; an empty one resets to the default', () => {
    config.save({ organizer: { prompt: 'Title sessions in Malay.' } });
    expect(config.save({ organizer: { prompt: 42 } } as never).organizer.prompt).toBe('Title sessions in Malay.');
    expect(config.save({ organizer: { prompt: '  ' } }).organizer.prompt).toBe(config.defaults().organizer.prompt);
  });
});

describe('config-store sessions.maxOpen', () => {
  it('clamps to 1-50 and rounds', () => {
    expect(config.save({ sessions: { maxOpen: 0 } }).sessions.maxOpen).toBe(1);
    expect(config.save({ sessions: { maxOpen: 51 } }).sessions.maxOpen).toBe(50);
    expect(config.save({ sessions: { maxOpen: '12.4' } }).sessions.maxOpen).toBe(12);
  });

  it('unusable input keeps the saved value, not the default', () => {
    config.save({ sessions: { maxOpen: 3 } });
    for (const bad of ['', '  ', 'lots', null, true, undefined]) {
      expect(config.save({ sessions: { maxOpen: bad } } as never).sessions.maxOpen).toBe(3);
    }
  });

  it('an older config.json without the section gets the default, and reset restores it', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ organizer: { perPass: 5 } }));
    expect(config.load().sessions.maxOpen).toBe(20);
    config.save({ sessions: { maxOpen: 30 } });
    expect(config.reset('sessions.maxOpen').sessions.maxOpen).toBe(20);
  });
});

describe('config-store tarot.birthdate', () => {
  it('saves a real calendar date and clears with reset', () => {
    expect(config.save({ tarot: { birthdate: '1995-03-14' } }).tarot.birthdate).toBe('1995-03-14');
    expect(JSON.parse(fs.readFileSync(configFile(), 'utf8')).tarot).toEqual({ birthdate: '1995-03-14' });
    expect(config.reset('tarot.birthdate').tarot.birthdate).toBe('');
  });

  it('rejects anything but a real date and keeps the saved one; an empty string clears', () => {
    config.save({ tarot: { birthdate: '2000-02-29' } });
    for (const bad of ['2001-02-29', '1995-13-01', '1995-3-14', '14/03/1995', 'soon', 19950314, null, true]) {
      expect(config.save({ tarot: { birthdate: bad } } as never).tarot.birthdate).toBe('2000-02-29');
    }
    expect(config.save({ tarot: { birthdate: '' } }).tarot.birthdate).toBe('');
  });

  it('an older config.json without the section loads with no birthday', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ sessions: { maxOpen: 4 } }));
    expect(config.load().tarot).toEqual({ birthdate: '' });
  });
});

describe('first launch and the organizer migration', () => {
  it('a fresh userData: organizer off, first-run screen not seen', () => {
    const c = config.load();
    expect(c.organizer.enabled).toBe(false);
    expect(c.welcome.seen).toBe(false);
  });

  it('organizer.json without a saved choice keeps the organizer on and skips the first-run screen', () => {
    fs.writeFileSync(path.join(dir, 'organizer.json'), '{}');
    const c = config.load();
    expect(c.organizer.enabled).toBe(true);
    expect(c.welcome.seen).toBe(true);
    expect(c.library.autoBuild).toBe(false); // returning users opt in too
  });

  it('a saved choice wins over organizer.json', () => {
    fs.writeFileSync(path.join(dir, 'organizer.json'), '{}');
    fs.writeFileSync(configFile(), JSON.stringify({ organizer: { enabled: false } }));
    expect(config.load().organizer.enabled).toBe(false);
  });

  it('settings.json alone means a returning user: no first-run screen, organizer still off', () => {
    fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
    const c = config.load();
    expect(c.welcome.seen).toBe(true);
    expect(c.organizer.enabled).toBe(false);
  });

  it('a fresh userData starts the pet guide; any returning user never sees it', () => {
    expect(config.load().onboarding.step).toBe('welcome');
    fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
    expect(config.load().onboarding.step).toBe('existing');
  });

  it('an older config.json without onboarding counts as existing; a saved step sticks; junk keeps the saved one', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ welcome: { seen: true } }));
    expect(config.load().onboarding.step).toBe('existing');
    fs.writeFileSync(configFile(), JSON.stringify({ onboarding: { step: 'scene' } }));
    expect(config.load().onboarding.step).toBe('scene');
    config.save({ onboarding: { step: 'nonsense' } });
    expect(config.load().onboarding.step).toBe('scene');
    config.save({ onboarding: { step: 'skipped' } });
    expect(config.load().onboarding.step).toBe('skipped');
  });

  it('Advanced is off for a new install and on for a returning one, so she keeps every tool she had', () => {
    expect(config.load().advanced.on).toBe(false);
    fs.writeFileSync(configFile(), JSON.stringify({ welcome: { seen: true } }));
    expect(config.load().advanced.on).toBe(true);
  });

  it('a saved Advanced choice wins over the migration; junk keeps the saved one', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ welcome: { seen: true }, advanced: { on: false } }));
    expect(config.load().advanced.on).toBe(false);
    config.save({ advanced: { on: 'yes' as unknown as boolean } });
    expect(config.load().advanced.on).toBe(false);
    config.save({ advanced: { on: true } });
    expect(config.load().advanced.on).toBe(true);
  });

  it('the first-conclude warning starts unseen and stays seen once saved; junk keeps the saved value', () => {
    expect(config.load().conclude.warned).toBe(false);
    config.save({ conclude: { warned: true } });
    expect(config.load().conclude.warned).toBe(true);
    config.save({ conclude: { warned: 'no' as unknown as boolean } });
    expect(config.load().conclude.warned).toBe(true);
  });

  it('saving welcome.seen sticks for the next launch', () => {
    config.save({ welcome: { seen: true } });
    expect(config.load().welcome.seen).toBe(true);
  });
});

describe('config-store history list', () => {
  it('saves the collapsed list, and only a real boolean changes it', () => {
    config.save({ history: { listCollapsed: true } });
    expect(config.load().history.listCollapsed).toBe(true);
    config.save({ history: { listCollapsed: 'no' } });
    expect(config.load().history.listCollapsed).toBe(true);
  });
});

describe('config-store reader banners', () => {
  it('saves the folded banners for the next launch, and only a real boolean changes it', () => {
    config.save({ reader: { bannersCollapsed: true } });
    expect(config.load().reader.bannersCollapsed).toBe(true);
    config.save({ reader: { bannersCollapsed: 'yes' } });
    expect(config.load().reader.bannersCollapsed).toBe(true);
    config.save({ reader: { bannersCollapsed: false } });
    expect(config.load().reader.bannersCollapsed).toBe(false);
  });

  it('a config file from before the setting opens expanded and keeps its other sections', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ history: { listCollapsed: true } }));
    expect(config.load().reader).toEqual({ bannersCollapsed: false, headersMinimised: false, justAnswer: false });
    config.save({ reader: { bannersCollapsed: true } });
    expect(config.load().history.listCollapsed).toBe(true);
  });

  it('resetting the section expands them again', () => {
    config.save({ reader: { bannersCollapsed: true } });
    expect(config.reset('reader.bannersCollapsed').reader.bannersCollapsed).toBe(false);
  });
});

describe('config-store history favorites', () => {
  const A = 'a1a1a1a1-0000-4000-8000-0000000000a1';
  const B = 'b2b2b2b2-0000-4000-8000-0000000000b2';

  it('saves starred session ids and reloads them from config.json', () => {
    config.save({ history: { favorites: [A, B] } });
    expect(config.load().history.favorites).toEqual([A, B]);
    expect(JSON.parse(fs.readFileSync(configFile(), 'utf8')).history.favorites).toEqual([A, B]);
  });

  it('keeps only session ids, each once, and drops non-strings', () => {
    const saved = config.save({ history: { favorites: [A, 'not-an-id', 7, null, A, B, `${B}/../x`, A.toUpperCase()] } });
    expect(saved.history.favorites).toEqual([A, B]);
  });

  it('a non-list keeps the saved favorites; an empty list clears them', () => {
    config.save({ history: { favorites: [A] } });
    expect(config.save({ history: { favorites: 'all' } }).history.favorites).toEqual([A]);
    expect(config.save({ history: { favorites: { 0: B } } }).history.favorites).toEqual([A]);
    expect(config.save({ history: { favorites: [] } }).history.favorites).toEqual([]);
  });

  it('saving the collapsed list keeps the favorites, and the other way round', () => {
    config.save({ history: { favorites: [A] } });
    config.save({ history: { listCollapsed: true } });
    expect(config.load().history).toEqual({ listCollapsed: true, favorites: [A] });
    config.save({ history: { favorites: [B] } });
    expect(config.load().history).toEqual({ listCollapsed: true, favorites: [B] });
  });

  it('a hand-edited file with junk favorites loads the usable ids', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ history: { favorites: [B, 'x', B] } }));
    expect(config.load().history.favorites).toEqual([B]);
  });

  it('keeps the newest stars past the cap', async () => {
    const { MAX_FAVORITES } = await import('../src/shared/favorites');
    const many = Array.from({ length: MAX_FAVORITES + 3 }, (_, i) => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`);
    const kept = config.save({ history: { favorites: many } }).history.favorites;
    expect(kept).toHaveLength(MAX_FAVORITES);
    expect(kept[0]).toBe(many[3]);
    expect(kept.at(-1)).toBe(many.at(-1));
  });
});

describe('config-store text sizes', () => {
  it('clamps the terminal font to 10-28 px and rounds to whole px', () => {
    expect(config.save({ text: { terminalFontSize: 22 } }).text.terminalFontSize).toBe(22);
    expect(config.save({ text: { terminalFontSize: 40 } }).text.terminalFontSize).toBe(28);
    expect(config.save({ text: { terminalFontSize: 4 } }).text.terminalFontSize).toBe(10);
    expect(config.save({ text: { terminalFontSize: 17.6 } }).text.terminalFontSize).toBe(18);
  });

  it('snaps the reader text to 10% steps inside 80-160%', () => {
    expect(config.save({ text: { readerPercent: 140 } }).text.readerPercent).toBe(140);
    expect(config.save({ text: { readerPercent: 133 } }).text.readerPercent).toBe(130);
    expect(config.save({ text: { readerPercent: 300 } }).text.readerPercent).toBe(160);
    expect(config.save({ text: { readerPercent: 50 } }).text.readerPercent).toBe(80);
  });

  it('a non-number keeps the saved size, and one size saves without touching the other', () => {
    config.save({ text: { terminalFontSize: 20, readerPercent: 120 } });
    for (const junk of ['22', null, true, NaN, Infinity, {}]) {
      expect(config.save({ text: { terminalFontSize: junk, readerPercent: junk } }).text).toEqual({ terminalFontSize: 20, readerPercent: 120 });
    }
    expect(config.save({ text: { readerPercent: 150 } }).text).toEqual({ terminalFontSize: 20, readerPercent: 150 });
    expect(JSON.parse(fs.readFileSync(configFile(), 'utf8')).text).toEqual({ terminalFontSize: 20, readerPercent: 150 });
  });

  it('an older config.json without the section opens at today\'s sizes, and reset goes back to them', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ pet: { size: 'small' } }));
    expect(config.load().text).toEqual({ terminalFontSize: 16, readerPercent: 100 });
    config.save({ text: { terminalFontSize: 24, readerPercent: 160 } });
    expect(config.reset('text.terminalFontSize').text).toEqual({ terminalFontSize: 16, readerPercent: 160 });
    expect(config.reset('text').text).toEqual({ terminalFontSize: 16, readerPercent: 100 });
    expect(config.load().pet.size).toBe('small');
  });
});

describe('config-store pet size', () => {
  it('saves a known size, and anything else keeps the saved one', () => {
    expect(config.save({ pet: { size: 'large' } }).pet.size).toBe('large');
    expect(config.save({ pet: { size: 'huge' } }).pet.size).toBe('large');
    expect(config.save({ pet: { size: 2 } }).pet.size).toBe('large');
    expect(config.reset('pet.size').pet.size).toBe('normal');
  });
});

describe('config-store minimised headers and terminal', () => {
  it('saves both for the next launch, and only a real boolean changes them', () => {
    config.save({ reader: { headersMinimised: true }, layout: { terminalMinimised: true } });
    expect(config.load().reader.headersMinimised).toBe(true);
    expect(config.load().layout.terminalMinimised).toBe(true);
    config.save({ reader: { headersMinimised: 'no' }, layout: { terminalMinimised: 1 } });
    expect(config.load().reader.headersMinimised).toBe(true);
    expect(config.load().layout.terminalMinimised).toBe(true);
    config.save({ reader: { headersMinimised: false }, layout: { terminalMinimised: false } });
    expect(config.load().reader.headersMinimised).toBe(false);
    expect(config.load().layout.terminalMinimised).toBe(false);
  });

  it('each lives beside its section neighbour without touching it', () => {
    config.save({ reader: { bannersCollapsed: true }, layout: { splits: { 0: 0.4 } } });
    config.save({ reader: { headersMinimised: true }, layout: { terminalMinimised: true } });
    expect(config.load().reader).toEqual({ bannersCollapsed: true, headersMinimised: true, justAnswer: false });
    expect(config.load().layout).toEqual({ splits: { 0: 0.4 }, terminalMinimised: true, autoCollapse: true });
    // A split saved while minimised keeps the flag; restore uses the split as it was.
    config.save({ layout: { splits: { 0: 0.6 } } });
    expect(config.load().layout).toEqual({ splits: { 0: 0.6 }, terminalMinimised: true, autoCollapse: true });
  });

  it('a config file from before the setting opens with both shown', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ layout: { splits: { 0: 0.5 } }, reader: { bannersCollapsed: true } }));
    expect(config.load().layout).toEqual({ splits: { 0: 0.5 }, terminalMinimised: false, autoCollapse: true });
    expect(config.load().reader).toEqual({ bannersCollapsed: true, headersMinimised: false, justAnswer: false });
  });

  it('resetting brings them back', () => {
    config.save({ reader: { headersMinimised: true }, layout: { terminalMinimised: true } });
    expect(config.reset('reader.headersMinimised').reader.headersMinimised).toBe(false);
    expect(config.reset('layout.terminalMinimised').layout.terminalMinimised).toBe(false);
  });
});

describe('config-store layout splits', () => {
  it('saves each window slot separately, clamped to 20–85%', () => {
    config.save({ layout: { splits: { 0: 0.4, 1: 0.95, 2: 0.05 } } });
    expect(config.load().layout.splits).toEqual({ 0: 0.4, 1: 0.85, 2: 0.2 });
  });

  it('drops non-slot keys and non-numbers, and a non-map keeps the saved splits', () => {
    config.save({ layout: { splits: { 0: 0.5, x: 0.3, 1: 'wide', 99: 0.4, 3: Number.NaN } } });
    expect(config.load().layout.splits).toEqual({ 0: 0.5 });
    config.save({ layout: { splits: [0.3] } });
    expect(config.load().layout.splits).toEqual({ 0: 0.5 });
  });
});

describe('config-store Get started and the Claude folder choice', () => {
  it('a new install starts unasked with no steps done', () => {
    const c = config.load();
    expect(c.claudeFolder.choice).toBe('unasked');
    expect(c.getStarted.done).toEqual([]);
  });

  it('an existing install (1.0.0 config.json) still gets the folder question and the checklist', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ organizer: { enabled: false }, welcome: { seen: true } }));
    const c = config.load();
    expect(c.welcome.seen).toBe(true);
    expect(c.claudeFolder.choice).toBe('unasked');
    expect(c.getStarted.done).toEqual([]);
  });

  it('keeps known step ids once, in checklist order, and drops the rest', () => {
    expect(config.save({ getStarted: { done: ['ask', 'bogus', 'install', 'ask', 7] } }).getStarted.done).toEqual(['install', 'ask']);
    expect(config.save({ getStarted: { done: 'all' } }).getStarted.done).toEqual(['install', 'ask']); // a non-list keeps the saved one
  });

  it('takes only a known folder choice', () => {
    expect(config.save({ claudeFolder: { choice: 'allowed' } }).claudeFolder.choice).toBe('allowed');
    expect(config.save({ claudeFolder: { choice: 'sure' } }).claudeFolder.choice).toBe('allowed');
    expect(config.save({ claudeFolder: { choice: 'declined' } }).claudeFolder.choice).toBe('declined');
  });

  it('keeps update versions only when they look like versions', () => {
    expect(config.save({ updates: { lastSeenVersion: '1.0.7', lastNotifiedVersion: '1.0.8' } }).updates).toEqual({ lastSeenVersion: '1.0.7', lastNotifiedVersion: '1.0.8', autoCheck: true });
    expect(config.save({ updates: { lastSeenVersion: 'latest', lastNotifiedVersion: 7 } }).updates).toEqual({ lastSeenVersion: '1.0.7', lastNotifiedVersion: '1.0.8', autoCheck: true });
  });

  it('automatic update checks stay on until switched off, and only a real boolean changes them', () => {
    expect(config.load().updates.autoCheck).toBe(true);
    expect(config.save({ updates: { autoCheck: 'no' } }).updates.autoCheck).toBe(true);
    expect(config.save({ updates: { autoCheck: false } }).updates.autoCheck).toBe(false);
    expect(config.save({ updates: { lastSeenVersion: '1.0.9' } }).updates.autoCheck).toBe(false); // another updates field keeps it
  });

  it('calm switches start off (today’s look) and save one at a time', () => {
    expect(config.load().calm).toEqual({ stillMotion: false, easyReading: false, readerFirst: false });
    expect(config.save({ calm: { easyReading: true } }).calm).toEqual({ stillMotion: false, easyReading: true, readerFirst: false });
    expect(config.save({ calm: { readerFirst: 1 } }).calm.readerFirst).toBe(false);
    expect(config.save({ calm: { stillMotion: true, readerFirst: true } }).calm).toEqual({ stillMotion: true, easyReading: true, readerFirst: true });
  });
});

describe('config-store load cache', () => {
  it('re-reads after the file changes outside Petal', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ pet: { size: 'small' } }));
    expect(config.load().pet.size).toBe('small');
    fs.writeFileSync(configFile(), JSON.stringify({ pet: { size: 'large' }, padding: 'x' }));
    expect(config.load().pet.size).toBe('large');
  });

  it('hands out copies, so a caller changing one never changes the next load', () => {
    fs.writeFileSync(configFile(), JSON.stringify({ pet: { size: 'small' } }));
    const first = config.load();
    first.pet.size = 'large';
    expect(config.load().pet.size).toBe('small');
  });
});

describe('board grouping', () => {
  it('By repo by default; By stage persists and survives a lastLooked save; junk keeps the saved choice', () => {
    expect(config.load().board.byStage).toBe(false);
    config.save({ board: { byStage: true } });
    config.save({ board: { lastLooked: 123 } });
    expect(config.load().board).toEqual({ lastLooked: 123, byStage: true, startScreen: true });
    config.save({ board: { byStage: 'yes' as unknown as boolean } });
    expect(config.load().board.byStage).toBe(true);
  });
});
