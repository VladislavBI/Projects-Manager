// "Commit all changes": one commit on the current branch. Nothing is pushed.
import { git, gitText, UserError } from './util.mjs';
import { isSecret } from './rules.mjs';

/**
 * Commits everything that is not in git yet, except key files, rebuildable folders and other git folders inside.
 * `air` holds the relative paths of the rebuildable folders. Returns the paths that were left out.
 */
export async function commitAll(dir, air, message) {
  if (!message?.trim()) throw new UserError('Enter a commit message. Nothing was committed.');
  if (!await gitText(dir, ['symbolic-ref', '-q', 'HEAD']).catch(() => '')) throw new UserError('This project is not on a branch, so a commit could get lost. Switch to a branch first. Nothing was committed.');
  if (await gitText(dir, ['ls-files', '-u'])) throw new UserError('This project is in the middle of a merge with conflicts. Finish or cancel it first. Nothing was committed.');

  const parts = (await git(dir, ['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames'])).toString().split('\0').filter(Boolean);
  const stage = [], unstage = [], left = [];
  for (const line of parts) {
    const [index, worktree] = line, file = line.slice(3);
    if (air.some(a => file === `${a}/` || file.startsWith(`${a}/`))) { if (index !== '?') unstage.push(file); continue; }
    // A deleted key file is safe to commit: it takes nothing into the history.
    const key = isSecret(file.split('/').pop()) && index !== 'D' && worktree !== 'D';
    if (key || file.endsWith('/')) { left.push(file); if (index !== ' ' && index !== '?') unstage.push(file); }
    else if (worktree !== ' ') stage.push(file); // what is only staged is already in place
  }
  const paths = list => ({ input: list.join('\0') });
  // Literal paths, so a file named like a pattern means only itself.
  const only = ['--pathspec-from-file=-', '--pathspec-file-nul'];
  if (stage.length) await git(dir, ['--literal-pathspecs', 'add', '-A', ...only], paths(stage));
  if (unstage.length) await git(dir, ['--literal-pathspecs', 'reset', '-q', ...only], paths(unstage));
  if (!await git(dir, ['diff', '--cached', '--quiet']).then(() => false, e => { if (e.code === 1) return true; throw e; }))
    throw new UserError(`There is nothing to commit. Only files that are left out remain: ${left.join(', ')}.`);
  try { await git(dir, ['commit', '-q', '-F', '-'], { input: message.trim() }); }
  catch (e) { throw new UserError('Git could not make the commit. Check that your name and email are set in git.', e.stderr); }
  return left;
}
