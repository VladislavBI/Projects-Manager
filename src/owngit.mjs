// "Empty the folder, keep its git history": .git stays in the folder and switches to an empty branch. Restoring switches back.
import fs from 'node:fs/promises';
import path from 'node:path';
import { compare, finish, list, mustMatch, pack, snapshot, unpack } from './archive.mjs';
import { exists, git, gitText, native, pool, removeTree, retry, UserError } from './util.mjs';

const KEEP = 'refs/projects-manager/keep', WAS = ['HEAD', 'index'].map(n => [n, `pm-was-${n}`]);
const PINNED = ['core.autocrlf', 'core.eol', 'core.symlinks'];
const me = { GIT_AUTHOR_NAME: 'Projects Manager', GIT_AUTHOR_EMAIL: 'projects-manager@localhost', GIT_COMMITTER_NAME: 'Projects Manager', GIT_COMMITTER_EMAIL: 'projects-manager@localhost' };
const commit = (cwd, env, tree, message, parent) => gitText(cwd, ['commit-tree', tree, ...parent ? ['-p', parent] : []], { input: message, env: { ...env, ...me } });
const outside = p => p !== '.git' && !p.startsWith('.git/');
const filesOf = t => ({ files: t.files.filter(f => outside(f.p)), dirs: t.dirs.filter(outside), links: t.links.filter(l => outside(l.p)) });
const branchOf = head => /^ref: refs\/heads\/(.+)$/.exec(head)?.[1] ?? null;

/** Writes every file git has staged or committed into `dest`, read from the git data in `gitDir`. */
async function checkout(gitDir, index, pins, dest) {
  await fs.mkdir(dest, { recursive: true });
  await git(dest, [...pins.flatMap(p => ['-c', p]), 'checkout-index', '-a', '-f', '-q'], { env: { GIT_DIR: gitDir, GIT_WORK_TREE: dest, GIT_INDEX_FILE: index } });
}

/** Saves to `out` what git does not have, then proves that git plus `out` gives back the same files. */
export async function saveOwnGit(dir, skip, tmp, out, step) {
  const tree = await snapshot(dir, new Set([...skip, '.git/objects'])), work = filesOf(tree), gitDir = path.join(dir, '.git');
  if (tree.links.some(l => !outside(l.p))) throw new UserError('Its git folder contains links, so this option can’t be used. Archive it instead.');
  if (!await exists(path.join(gitDir, 'index'))) throw new UserError('Its git has no list of files, so this option can’t be used. Archive it instead.');
  if (await gitText(dir, ['ls-files', '-u'])) throw new UserError('This project is in the middle of a merge with conflicts. Finish or cancel it first. Nothing was removed.');
  const index = path.join(tmp, 'index'), trial = path.join(tmp, 'trial'); await fs.copyFile(path.join(gitDir, 'index'), index);
  // Line endings may be set for the whole PC. They are noted, so a later change there can't alter the restored files.
  const pins = []; for (const k of PINNED) { const v = await gitText(dir, ['config', '--get', k]).catch(() => ''); if (v) pins.push(`${k}=${v}`); }

  step(1); await checkout(gitDir, index, pins, trial);
  const diff = compare(work, await snapshot(trial)), need = new Set([...diff.missing, ...diff.changed]);
  await removeTree(trial);
  await pack(out, { kind: 'branch', work, pins, remove: diff.extra }, [
    ...work.files.filter(f => need.has(f.p)).map(f => ({ name: 'files/' + f.p, src: native(dir, f.p), s: f.s, m: f.m })),
    { name: 'index', src: index, s: (await fs.stat(index)).size }]);
  step(2); await buildOwnGit(out, gitDir, path.join(tmp, 'check'), path.join(tmp, 'parts')); await removeTree(path.join(tmp, 'check'));
  return tree;
}

/** Writes the project's files into `dest` and checks each one. Returns the path of its saved index. */
export async function buildOwnGit(file, gitDir, dest, tmp) {
  const m = await unpack(file, tmp), index = path.join(tmp, 'index');
  if (m.kind !== 'branch') throw new UserError(`This project was emptied by an older version of the program, which this version can’t restore. What git did not have is in ${file}`);
  // A copy is used, so the saved index stays exactly as it was.
  await fs.copyFile(index, index + '-used');
  try { await checkout(gitDir, index + '-used', m.pins, dest); } catch (e) { if (e.user) throw e; throw new UserError('The project’s files could not be read from its git.', e.stderr); }
  for (const p of m.remove) await fs.rm(native(dest, p), { force: true });
  await pool(m.work.files, 12, async f => { const src = native(path.join(tmp, 'files'), f.p), to = native(dest, f.p); if (await exists(src)) { await fs.mkdir(path.dirname(to), { recursive: true }); await fs.copyFile(src, to); } });
  for (const l of (await list(dest)).links) await fs.unlink(native(dest, l.p)); // made again below, with the right type
  // Folders that only held removed files must not come back.
  const want = new Set(m.work.dirs); for (const d of (await list(dest)).dirs.reverse()) if (!want.has(d)) await fs.rmdir(native(dest, d)).catch(() => {});
  await finish(dest, m.work);
  mustMatch(m.work, await snapshot(dest), 'The restored copy does not match the original project.');
  return index;
}

/** Chooses the branch and reads where the project is now. Changes nothing. */
export async function planBranch(dir) {
  const head = (await fs.readFile(path.join(dir, '.git', 'HEAD'), 'utf8')).trim(), tip = await gitText(dir, ['rev-parse', 'HEAD']);
  const taken = await gitText(dir, ['for-each-ref', '--format=%(refname)', 'refs/heads']).then(t => new Set(t.split('\n')));
  let branch = 'emptied-by-projects-manager'; for (let n = 2; taken.has('refs/heads/' + branch); n++) branch = `emptied-by-projects-manager-${n}`;
  return { branch, head, tip, from: branchOf(head) };
}
export const describeFrom = own => own.from ? `branch ${own.from}` : `commit ${own.tip.slice(0, 10)}`;

/** Moves .git from the old folder to the small new one, switched to the empty branch. `undoLeave` reverts it at any point. */
export async function leave(aside, dir, own, notes) {
  const gd = path.join(aside, '.git'), to = path.join(dir, '.git'), tmpIndex = path.join(gd, 'pm-index');
  // Renamed when complete, so a crash can't leave half a spare file behind.
  for (const [n, was] of WAS) { await fs.copyFile(path.join(gd, n), path.join(gd, was + '-part')); await fs.rename(path.join(gd, was + '-part'), path.join(gd, was)); }
  // Protects staged files and a commit without a branch from git's own clean-up.
  const saved = path.join(gd, 'pm-tree'); await fs.copyFile(path.join(gd, 'index'), saved);
  const env = { GIT_DIR: gd, GIT_INDEX_FILE: saved }, tree = await gitText(aside, ['write-tree'], { env });
  await git(aside, ['update-ref', KEEP, await commit(aside, env, tree, `Kept by Projects Manager until the project is restored. It was on ${describeFrom(own)}.\n`, own.tip)], { env });
  const e2 = { GIT_DIR: gd, GIT_WORK_TREE: dir, GIT_INDEX_FILE: tmpIndex };
  await git(dir, ['-c', 'core.safecrlf=false', 'update-index', '--add', '--', ...notes], { env: e2 });
  const empty = await commit(dir, e2, await gitText(dir, ['write-tree'], { env: e2 }), `Folder emptied by Projects Manager\n\nThe project is on ${describeFrom(own)}. To get it back, run ${notes[0]} or press Restore in the program.\n`);
  await git(dir, ['update-ref', `refs/heads/${own.branch}`, empty], { env: e2 });
  await fs.rm(saved, { force: true });
  await fs.copyFile(tmpIndex, path.join(gd, 'index')); await fs.rm(tmpIndex);
  await fs.writeFile(path.join(gd, 'HEAD'), `ref: refs/heads/${own.branch}\n`);
  await retry(() => fs.rename(gd, to));
}
/** Removes the branch, the protecting reference and the spare files. Can be repeated. */
async function tidy(gd, own) {
  const cwd = path.dirname(gd);
  for (const ref of [`refs/heads/${own.branch}`, KEEP]) await git(cwd, ['update-ref', '-d', ref]);
  for (const n of ['pm-index', 'pm-tree', ...WAS.flatMap(w => [w[1], w[1] + '-part'])]) await fs.rm(path.join(gd, n), { force: true });
  for (const d of ['refs/projects-manager', 'logs/refs/projects-manager']) await fs.rmdir(path.join(gd, d)).catch(() => {});
}
export const forgetSpare = dir => Promise.all(WAS.map(([, was]) => fs.rm(path.join(dir, '.git', was), { force: true })));
export async function undoLeave(aside, dir, own) {
  const moved = path.join(dir, '.git'), back = path.join(aside, '.git');
  if (await exists(moved)) await retry(() => fs.rename(moved, back));
  // Without both spare files nothing had been switched yet.
  if ((await Promise.all(WAS.map(([, was]) => exists(path.join(back, was))))).every(Boolean) && (await fs.readFile(path.join(back, 'HEAD'), 'utf8')).includes(own.branch))
    for (const [n, was] of [...WAS].reverse()) await fs.copyFile(path.join(back, was), path.join(back, n));
  else if (await exists(path.join(back, WAS[1][1]))) await fs.copyFile(path.join(back, WAS[1][1]), path.join(back, 'index')).catch(() => {});
  await tidy(back, own);
}

/** The folder must still be as this program left it. */
export async function mayReturn(dir, own) {
  if (!await exists(path.join(dir, '.git'))) throw new UserError('The .git folder of this project is missing, so its files can’t be restored from there.');
  const now = branchOf((await fs.readFile(path.join(dir, '.git', 'HEAD'), 'utf8')).trim());
  if (now !== own.branch) throw new UserError(`This folder was switched to another branch${now ? ` (${now})` : ''}. Switch it back to ${own.branch}, then restore again.`);
}
/** Switches back to the previous branch once all files are in place. Can be repeated after a crash. */
export async function comeBack(dir, own, index) {
  const gd = path.join(dir, '.git');
  if (own.from && !await gitText(dir, ['rev-parse', '--verify', `refs/heads/${own.from}`]).catch(() => '')) await git(dir, ['update-ref', `refs/heads/${own.from}`, own.tip]);
  await retry(() => fs.copyFile(index, path.join(gd, 'index')));
  await retry(() => fs.writeFile(path.join(gd, 'HEAD'), own.head + '\n'));
  await tidy(gd, own);
}
/** Git notes a time stamp for each file. Without this, editors show every restored file as changed. */
export const refreshStamps = dir => git(dir, ['update-index', '-q', '--refresh']).catch(() => {}); // fails when there are real changes, which is fine
