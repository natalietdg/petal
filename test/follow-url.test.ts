// petal://follow?cwd=… links: what is accepted, and which live session a folder means.
import { describe, expect, it } from 'vitest';
import { FOLLOW_URL_NOTES, parseFollowUrl, sessionInFolder } from '../src/shared/follow-url';

describe('parseFollowUrl', () => {
  it('reads the folder from the shell one-liner, spaces and all', () => {
    expect(parseFollowUrl('petal://follow?cwd=/Users/n/My%20Notes')).toEqual({ cwd: '/Users/n/My Notes', hideTerminal: false });
    expect(parseFollowUrl('petal://follow?cwd=/Users/n/app/')).toEqual({ cwd: '/Users/n/app', hideTerminal: false });
    expect(parseFollowUrl('petal://follow?cwd=/')).toEqual({ cwd: '/', hideTerminal: false });
  });

  it('turns on follow-only with terminal=hide, and nothing else does', () => {
    expect(parseFollowUrl('petal://follow?cwd=/a&terminal=hide')).toEqual({ cwd: '/a', hideTerminal: true });
    expect(parseFollowUrl('petal://follow?cwd=/a&terminal=yes')).toEqual({ cwd: '/a', hideTerminal: false });
  });

  it('refuses other schemes, other actions, and links that are not links', () => {
    expect(parseFollowUrl('https://follow?cwd=/a')).toEqual({ note: FOLLOW_URL_NOTES.bad });
    expect(parseFollowUrl('petal://open?cwd=/a')).toEqual({ note: FOLLOW_URL_NOTES.bad });
    expect(parseFollowUrl('not a url')).toEqual({ note: FOLLOW_URL_NOTES.bad });
  });

  it('refuses a missing, relative or poisoned folder', () => {
    expect(parseFollowUrl('petal://follow')).toEqual({ note: FOLLOW_URL_NOTES.noCwd });
    expect(parseFollowUrl('petal://follow?cwd=')).toEqual({ note: FOLLOW_URL_NOTES.noCwd });
    expect(parseFollowUrl('petal://follow?cwd=app')).toEqual({ note: FOLLOW_URL_NOTES.notFolder });
    expect(parseFollowUrl('petal://follow?cwd=/a%00b')).toEqual({ note: FOLLOW_URL_NOTES.notFolder });
    expect(parseFollowUrl(`petal://follow?cwd=/${'a'.repeat(5000)}`)).toEqual({ note: FOLLOW_URL_NOTES.notFolder });
  });
});

describe('sessionInFolder', () => {
  const live = [
    { sessionId: 'old', cwd: '/w/app', updatedAt: 1 },
    { sessionId: 'new', cwd: '/w/app/', updatedAt: 5 },
    { sessionId: 'child', cwd: '/w/app', updatedAt: 9, entrypoint: 'sdk-cli' },
    { sessionId: 'other', cwd: '/w/site', updatedAt: 7 },
  ];

  it('picks the newest live session in that exact folder, never a headless child', () => {
    expect(sessionInFolder(live, ['/w/app'])?.sessionId).toBe('new');
  });

  it('matches either spelling of the folder (as typed, or resolved through a symlink)', () => {
    expect(sessionInFolder(live, ['/tmp/link', '/w/site'])?.sessionId).toBe('other');
  });

  it('finds nothing for a folder with no session, or a parent folder', () => {
    expect(sessionInFolder(live, ['/w'])).toBeNull();
    expect(sessionInFolder([], ['/w/app'])).toBeNull();
  });
});
