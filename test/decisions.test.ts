// "Your calls": the decisions log's cap, its words, and the per-session store in userData.
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDecision, DECISIONS_CAP, decisionText, optionWords, permissionTool, toDecision, type Decision } from '../src/shared/decisions';
import * as store from '../src/main/decisions-store';
import { useTempUserData } from './helpers';

const d = (at: number, over: Partial<Decision> = {}): Decision => ({ at, kind: 'permission', tool: 'npm test', choice: 'Yes', ...over });

describe('decisions', () => {
  it('keeps the newest 50, newest first', () => {
    let list: Decision[] = [];
    for (let i = 0; i < 60; i++) list = addDecision(list, d(i));
    expect(list).toHaveLength(DECISIONS_CAP);
    expect(list[0]?.at).toBe(59);
    expect(list.at(-1)?.at).toBe(10);
  });

  it('reads as approved or declined, a question as answered', () => {
    expect(decisionText(d(1), '4m ago')).toEqual({ verb: 'You approved', tool: 'npm test', choice: 'Yes', ago: '4m ago' });
    expect(decisionText(d(1, { choice: 'No, and tell Claude what to do differently' }), '').verb).toBe('You declined');
    expect(decisionText(d(1, { kind: 'question', tool: 'Which branch?', choice: 'main' }), '').verb).toBe('You answered');
  });

  it('short tool and option words', () => {
    expect(permissionTool('Bash command', ['  npm test  ', 'second'])).toBe('npm test');
    expect(permissionTool('Bash command', ['List files in /private/tmp with details', 'ls -la /private/tmp'])).toBe('ls -la /private/tmp'); // the command, not its description
    expect(permissionTool('Edit file', ['src/renderer/tabs.ts'])).toBe('src/renderer/tabs.ts');
    expect(permissionTool('Fetch', ['Reads a web page'])).toBe('Reads a web page');
    expect(permissionTool('Edit file', [])).toBe('Edit file');
    expect(permissionTool('Bash', ['x'.repeat(100)])).toHaveLength(60);
    expect(optionWords('2. No, and tell Claude')).toBe('No, and tell Claude');
  });

  it('drops malformed rows', () => {
    expect(toDecision({ at: 1, kind: 'permission', tool: 't', choice: '' })).toBeNull();
    expect(toDecision({ at: 'x', kind: 'permission', tool: 't', choice: 'Yes' })).toBeNull();
    expect(toDecision({ at: 1, kind: 'menu', tool: 't', choice: 'Yes' })).toBeNull();
    expect(toDecision(null)).toBeNull();
  });
});

describe('decisions store', () => {
  let dir: string;
  beforeEach(() => { dir = useTempUserData(); });

  it('writes one file per session in userData, capped, and reads it back', () => {
    const id = 'b0a4d000-0000-4000-8000-500000000001';
    for (let i = 0; i < 55; i++) store.add(id, d(i));
    const file = path.join(dir, 'decisions', `${id}.json`);
    expect(fs.existsSync(file)).toBe(true);
    expect(store.list(id)).toHaveLength(DECISIONS_CAP);
    expect(store.list('other')).toEqual([]);
  });

  it('never writes outside its folder or for a bad decision', () => {
    expect(store.add('../escape', d(1))).toEqual([]);
    expect(store.add('ok-id', { at: 1 })).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'decisions', 'ok-id.json'))).toBe(false);
  });
});
