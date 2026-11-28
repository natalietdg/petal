// git off the main thread: every window keeps answering while it runs.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 10_000; // a stuck read gives up rather than holding the Board
const GIT_MAX_BUFFER = 32 * 1024 * 1024; // a big diff is cut later, not lost here

export async function gitAsync(cwd: string, args: readonly string[], timeout = GIT_TIMEOUT_MS): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout, maxBuffer: GIT_MAX_BUFFER });
  return stdout.trim();
}

export async function tryGitAsync(cwd: string, args: readonly string[], timeout?: number): Promise<string | null> {
  try { return await gitAsync(cwd, args, timeout); } catch { return null; }
}

// Same order as factory-jobs-store's mainBranchOf: origin/HEAD, then main, then master.
export async function mainBranchOfAsync(repo: string): Promise<string> {
  const head = await tryGitAsync(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (head) return head.replace(/^origin\//, '');
  for (const name of ['main', 'master']) if (await tryGitAsync(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])) return name;
  return 'main';
}

// fn over items, at most `limit` at once, results in input order.
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
