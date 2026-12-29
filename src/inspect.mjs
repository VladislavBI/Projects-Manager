// Read-only look at the work folder and at single projects.
import fs from 'node:fs/promises';
import path from 'node:path';
import { exists, git, gitText, hashFile, native, pool } from './util.mjs';
import { about } from './about.mjs';
import { isManifest, isSecret, parseRemote, rebuildable, secretGlobs } from './rules.mjs';

const skipNames = new Set(['node_modules', 'bin', 'obj', 'venv', '__pycache__', '$recycle.bin', 'system volume information']);
export const asideName = /\.pm-(removing|restoring)$/;
const MB = 1048576;

/** Relative paths of all projects. `skip` holds absolute lower-case paths to leave out. */
export async function discover(root, skip = new Set(), maxDepth = 7) {
  const found = [];
  async function look(rel, depth) {
    const dir = native(root, rel);
    if (skip.has(dir.toLowerCase())) return;
    let list; try { list = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    if (rel && list.some(e => e.name === '.git')) { found.push(rel); return; }
    // A folder without git that holds git projects is only a container, even if a stray project file lies in it.
    if (rel && list.some(e => e.isFile() && isManifest(e.name)) && !await holdsRepo(dir, 3)) { found.push(rel); return; }
    if (depth < maxDepth) await Promise.all(list.filter(e => e.isDirectory() && !e.name.startsWith('.') && !asideName.test(e.name) && !skipNames.has(e.name.toLowerCase()))
      .map(e => look(rel ? `${rel}/${e.name}` : e.name, depth + 1)));
  }
  await look('', 0);
  return found.sort();
}

async function holdsRepo(dir, depth) {
  let list; try { list = await fs.readdir(dir, { withFileTypes: true }); } catch { return false; }
  const subs = list.filter(e => e.isDirectory() && !e.name.startsWith('.') && !skipNames.has(e.name.toLowerCase())).map(e => path.join(dir, e.name));
  if ((await Promise.all(subs.map(s => exists(path.join(s, '.git'))))).some(Boolean)) return true;
  return depth > 1 && (await Promise.all(subs.map(s => holdsRepo(s, depth - 1)))).some(Boolean);
}

async function measure(dir, onFile) {
  let list; try { list = await fs.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  const sizes = await Promise.all(list.map(e => {
    const f = path.join(dir, e.name);
    if (e.isSymbolicLink()) return 0;
    if (e.isDirectory()) return measure(f, onFile);
    onFile?.(f, e.name);
    return fs.lstat(f).then(s => s.size, () => 0);
  }));
  return sizes.reduce((a, b) => a + b, 0);
}
const repoOf = (rel, repos) => repos.filter(r => r === '' || rel.startsWith(r + '/')).sort((a, b) => b.length - a.length)[0] ?? null;

/** Everything the UI and the engine need to know about one project. */
export async function inspect(dir) {
  await fs.readdir(dir); // an unreadable project is an error, not an empty one
  const secrets = [], repos = [], parts = [], air = [], kept = [], orphans = [];
  let code = 0, history = 0, used = 0, submodules = false;
  async function walk(rel, forced) {
    const here = native(dir, rel);
    let list; try { list = await fs.readdir(here, { withFileTypes: true }); } catch { return []; }
    const names = new Set(list.map(e => e.name.toLowerCase())), cands = [];
    if (names.has('.git')) repos.push(rel);
    if (names.has('.gitmodules')) submodules = true;
    await Promise.all(list.map(async e => {
      const r = rel ? `${rel}/${e.name}` : e.name, f = path.join(here, e.name);
      if (e.isSymbolicLink()) return;
      if (e.isDirectory()) {
        if (e.name === '.git') { const n = await measure(f); code += n; if (!rel) history = n; return; }
        if (e.name.toLowerCase() === 'node_modules' && r !== forced && !names.has('package.json')) {
          // Nothing says how to install it again, so it is kept whole. The packages inside are not projects of their own.
          const n = await measure(f, (x, name) => { if (isSecret(name)) secrets.push(path.relative(dir, x).split(path.sep).join('/')); });
          code += n; orphans.push([r, n / MB]); return;
        }
        const c = r !== forced && rebuildable(e.name, names, await exists(path.join(f, 'pyvenv.cfg')));
        if (c) cands.push({ rel: r, ...c }); else cands.push(...await walk(r));
        return;
      }
      const s = await fs.lstat(f).catch(() => null); if (!s) return;
      code += s.size; used = Math.max(used, s.mtimeMs);
      if (isSecret(e.name)) secrets.push(r);
      if (isManifest(e.name)) parts.push(r);
    }));
    return cands;
  }
  // A refused candidate is ordinary source: look inside it, where nested ones may still qualify.
  let cands = await walk('');
  while (cands.length) {
    const refused = new Set();
    for (const repo of new Set(cands.map(c => repoOf(c.rel, repos)))) {
      const mine = cands.filter(c => repoOf(c.rel, repos) === repo), sub = c => repo ? c.rel.slice(repo.length + 1) : c.rel;
      if (repo === null) { for (const c of mine) if (c.ignored) refused.add(c); continue; }
      const cwd = native(dir, repo);
      const tracked = (await git(cwd, ['ls-files', '-z']).catch(() => null))?.toString().split('\0');
      const ignored = new Set((await git(cwd, ['check-ignore', '-z', '--stdin'], { input: mine.map(c => sub(c) + '/').join('\0') }).catch(() => Buffer.alloc(0))).toString().split('\0').map(x => x.replace(/\/$/, '')));
      for (const c of mine) if (!tracked || tracked.some(t => t.startsWith(sub(c) + '/')) || (c.ignored && !ignored.has(sub(c)))) refused.add(c);
    }
    const ok = cands.filter(c => !refused.has(c)); cands = [];
    for (const c of ok) {
      c.inside = [];
      // Installed packages ship test keys of their own, so only build output is searched.
      c.size = await measure(native(dir, c.rel), ['npm', 'venv', 'cache', 'nuget'].includes(c.kind) ? null : (f, n) => isSecret(n) && c.inside.push(f));
      air.push(c);
    }
    for (const c of refused) cands.push(...await walk(c.rel, c.rel));
  }
  // A key that exists only inside a rebuildable folder would be lost, so that folder is kept.
  const known = new Set(air.some(c => c.inside.length) ? await pool(secrets, 8, s => hashFile(native(dir, s)).catch(() => '')) : []);
  for (const c of [...air]) for (const f of c.inside) if (!known.has(await hashFile(f).catch(() => 'unreadable'))) { air.splice(air.indexOf(c), 1); code += c.size; kept.push(c.rel); break; }

  const info = { code: code / MB, history: history / MB, air: air.map(c => [c.rel, c.size / MB, c.kind]).sort((a, b) => b[1] - a[1]), used: new Date(used || Date.now()).toISOString().slice(0, 10), kept, orphans,
    secrets: secrets.sort(), parts: parts.sort(), git: repos.includes(''), remotes: [], remote: '', account: '', dirty: 0, changes: [], unpushed: 0, stashes: 0, linked: null, leaked: [], gitWhy: null };
  for (const repo of repos) await inspectGit(native(dir, repo), dir, info, repo);
  if (info.git && !info.gitWhy) info.gitWhy = repos.length > 1 ? 'It has other git folders inside.' : submodules ? 'It uses git submodules.' : null;
  Object.assign(info, await about(dir, info.parts));
  return info;
}

async function inspectGit(cwd, project, info, sub) {
  const g = (...a) => gitText(cwd, a).catch(() => ''), top = !sub, dot = path.join(cwd, '.git');
  const [remotes, names, trees, status, unpushed, stashes, head, partial, dotDir, lfs, shared] = await Promise.all([
    g('remote', '-v'), g('log', '--all', '--name-only', '--format=', '--', ...secretGlobs), g('worktree', 'list', '--porcelain'),
    ...top ? [git(cwd, ['status', '--porcelain', '-z']).then(b => b.toString(), () => ''), g('rev-list', '--count', '--branches', '--not', '--remotes'), g('stash', 'list', '--format=%H'), g('rev-parse', '--verify', 'HEAD'), g('config', '--get', 'extensions.partialclone'),
      fs.lstat(dot).then(x => x.isDirectory()), exists(path.join(dot, 'lfs')), exists(path.join(dot, 'objects', 'info', 'alternates'))] : []]);
  for (const l of remotes.split('\n')) {
    const m = /^(\S+)\t(.+) \(fetch\)/.exec(l); if (!m) continue;
    const r = parseRemote(m[2]); info.remotes.push(r.remote);
    if (top && (m[1] === 'origin' || !info.remote)) Object.assign(info, r);
  }
  info.leaked.push(...new Set(names.split('\n').filter(f => f && isSecret(f.split('/').pop())).map(f => sub ? `${sub}/${f}` : f)));
  // Worktrees store absolute paths to each other, so a set that reaches outside this folder can't be moved.
  const inside = p => { const r = path.relative(project, p); return !r.startsWith('..') && !path.isAbsolute(r); };
  for (const l of trees.split('\n')) if (l.startsWith('worktree ')) { const w = path.resolve(l.slice(9)); if (!inside(w) && await exists(w)) info.linked ??= w; }
  if (!top) return;
  const changed = [], parts = status.split('\0').filter(Boolean), air = new Set(info.air.map(a => a[0] + '/'));
  for (let n = 0; n < parts.length; n++) { const p = parts[n].slice(3); if (/^[RC]/.test(parts[n])) n++; if (!air.has(p)) changed.push(p); } // a rename is followed by its old name
  info.dirty = changed.length; info.changes = changed.slice(0, 20);
  info.unpushed = Number(unpushed) || 0; info.stashes = stashes ? stashes.split('\n').length : 0;
  if (!dotDir) info.gitWhy = 'It uses the git data of another folder.';
  else if (!head) info.gitWhy = 'It has no commits yet.';
  else if (lfs || shared || partial) info.gitWhy = 'Its git setup is special (large file storage or shared data).';
}
