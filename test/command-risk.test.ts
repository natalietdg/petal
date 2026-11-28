// Petal's plain tags on the permission card: deletes, overwrites, outside the folder. Over-eager by design.
import { describe, expect, it } from 'vitest';
import { commandRisks, isOutside, permissionRisks, shellWords } from '../src/shared/command-risk';

const CWD = '/Users/ana/exports';
const kinds = (command: string, cwd: string | null = CWD) => commandRisks(command, cwd).map((r) => r.kind);

describe('shellWords', () => {
  it('splits on operators and drops quotes', () => {
    expect(shellWords(`rm -f "a b.csv" && echo 'ok' > out.txt`)).toEqual(['rm', '-f', 'a b.csv', '&&', 'echo', 'ok', '>', 'out.txt']);
    expect(shellWords('cmd 2>&1 | tee log')).toEqual(['cmd', '>&', '1', '|', 'tee', 'log']);
    expect(shellWords('a >> b')).toEqual(['a', '>>', 'b']);
  });
});

describe('commandRisks: deletes', () => {
  it.each([
    'rm old.csv', 'rm -rf build', 'sudo rm x', '/bin/rm x', 'rmdir empty', 'git clean -fd', 'git rm notes.md',
    'find . -name "*.tmp" -delete', 'find . -exec rm {} \\;', 'ls | xargs rm', 'bash -c "rm -rf tmp"', 'echo $(rm x)',
    'rsync -a --delete src/ dst/', 'mkdir a; rm b',
  ])('%s', (command) => {
    expect(kinds(command)).toContain('deletes');
  });

  it('leaves commands that only read alone', () => {
    expect(kinds('ls -la')).toEqual([]);
    expect(kinds('cat notes.md | grep term')).toEqual([]);
    expect(kinds('git status')).toEqual([]);
  });
});

describe('commandRisks: overwrites', () => {
  it('> redirection writes over a file; >>, 2>&1 and /dev/null do not', () => {
    expect(commandRisks('echo hi > out.txt', CWD)).toEqual([{ kind: 'overwrites', label: 'Overwrites files', why: 'It writes over out.txt with >.' }]);
    expect(kinds('echo hi >> log.txt')).toEqual([]);
    expect(kinds('npm test 2>&1')).toEqual([]);
    expect(kinds('cmd > /dev/null 2>&1')).toEqual([]);
    expect(kinds('cmd 2> errors.txt')).toContain('overwrites');
  });

  it('mv and cp may overwrite, unless -n', () => {
    expect(commandRisks('mv a.csv archive/', CWD)[0]?.label).toBe('May overwrite files');
    expect(kinds('cp -n a b')).toEqual([]);
    expect(kinds('mv --no-clobber a b')).toEqual([]);
  });

  it('a sure overwrite wins over a maybe', () => {
    expect(commandRisks('mv a b; echo x > c', CWD)[0]?.label).toBe('Overwrites files');
  });

  it.each(['sed -i "" s/a/b/ f.txt', 'perl -pi -e s/a/b/ f', 'truncate -s 0 f', 'tee out.txt', 'dd if=a of=b', 'git reset --hard', 'git checkout -- .', 'git restore f'])('%s', (command) => {
    expect(kinds(command)).toContain('overwrites');
  });

  it('tee -a appends', () => {
    expect(kinds('tee -a log')).toEqual([]);
  });
});

describe('commandRisks: outside this folder', () => {
  it('absolute paths elsewhere, ~, $HOME and ../ escapes', () => {
    expect(kinds('ls -la /private/tmp')).toEqual(['outside']);
    expect(kinds('cat ~/notes.md')).toEqual(['outside']);
    expect(kinds('cat $HOME/notes.md')).toEqual(['outside']);
    expect(kinds('cp a.csv ../backup/')).toEqual(['overwrites', 'outside']);
    expect(kinds('echo x > /tmp/out')).toEqual(['overwrites', 'outside']);
    expect(kinds('npm --prefix=/usr/local i')).toEqual(['outside']);
  });

  it('paths inside the folder stay quiet', () => {
    expect(kinds(`ls ${CWD}/sub`)).toEqual([]);
    expect(kinds('cat ~/exports/a.csv')).toEqual([]);
    expect(kinds('cat sub/../a.csv')).toEqual([]);
    expect(kinds('cat ./a.csv')).toEqual([]);
  });

  it('with no known folder every absolute path counts as outside', () => {
    expect(isOutside('/Users/ana/exports/a', null)).toBe(true);
    expect(isOutside('a/b', null)).toBe(false);
    expect(isOutside('/dev/null', null)).toBe(false);
  });

  it('a sibling folder sharing a prefix is outside', () => {
    expect(isOutside('/Users/ana/exports-old/a', CWD)).toBe(true);
  });
});

describe('permissionRisks', () => {
  it('reads Bash cards (description, command, trailing note) and nothing else', () => {
    const details = ['Tidy the exports', 'rm -rf /Users/ana/old && mv a.csv b.csv', 'This command requires approval'];
    expect(permissionRisks('Bash command', details, CWD).map((r) => r.kind)).toEqual(['deletes', 'overwrites', 'outside']);
    expect(permissionRisks('Read file', ['/private/tmp/x'], CWD)).toEqual([]);
  });

  it('reads a command that wrapped across rows', () => {
    expect(permissionRisks('Bash command', ['Clean', 'find . -name x -del', 'ete'], CWD).map((r) => r.kind)).toEqual(['deletes']);
  });

  it('the round-1 capture: ls of /private/tmp is outside, deletes nothing', () => {
    expect(permissionRisks('Bash command', ['List files in /private/tmp with details', 'ls -la /private/tmp'], CWD).map((r) => r.label)).toEqual(['Outside this folder']);
  });
});
