import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Engine } from '../src/engine.mjs';
import { snapshot } from '../src/archive.mjs';

export const git = (cwd, ...a) => execFileSync('git', ['-c', 'core.longpaths=true', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
export async function put(root, files) { for (const [p, c] of Object.entries(files)) { const f = path.join(root, p); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, c); } }
/** A temporary work folder with its own engine. GitHub is replaced by a folder. */
export async function world(t, opts = {}) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'pm-test-'))), root = path.join(base, 'Work'), settingsFile = path.join(base, 'settings.json');
  await fs.mkdir(root);
  t.after(() => fs.rm(base, { recursive: true, force: true, maxRetries: 5 }));
  await fs.writeFile(settingsFile, JSON.stringify({ root, myGits: ['github.com/me', path.join(base, 'mine').replaceAll('\\', '/')], workPaths: [path.join(root, 'company')] }));
  const github = fakeGitHub(path.join(base, 'hub')), make = async o => { const e = new Engine({ settingsFile, github, keepsUncommitted: true, ...o }); await e.open(); await e.getState(); return e; };
  return { base, root, settingsFile, github, make, engine: opts.lazy ? null : await make(opts) };
}
export function fakeGitHub(dir) {
  return { user: 'me', uploads: [], async login() { return 'me'; }, async repos() { return []; }, explain: e => e, async ensure(r) { return `me/${r.name}`; },
    async put(full, tag, file, size, title) { this.uploads.push(tag); (this.titles ??= []).push(title); await fs.mkdir(dir, { recursive: true }); await fs.copyFile(file, path.join(dir, path.basename(file))); if (this.corrupt) await fs.appendFile(path.join(dir, path.basename(file)), 'x'); },
    async get(full, tag, name, to) { await fs.copyFile(path.join(dir, name), path.join(to, name)); return path.join(to, name); },
    async remove(full, tag) { if (this.down) throw Object.assign(new Error('GitHub can’t be reached.'), { user: true }); (this.removed ??= []).push(`${full} ${tag}`); await fs.rm(path.join(dir, tag + '.tar.zst')); }, dir };
}
/** A project with everything that is easy to lose. */
export async function richRepo(w, id) {
  const dir = path.join(w.root, id), origin = path.join(w.base, 'mine', path.basename(id) + '.git');
  await fs.mkdir(dir, { recursive: true }); await fs.mkdir(origin, { recursive: true });
  git(origin, 'init', '-q', '--bare', '-b', 'main'); git(dir, 'init', '-q', '-b', 'main');
  await put(dir, { '.gitignore': 'node_modules/\n.env\nlocal.txt\n', 'package.json': '{"name":"x","version":"1.0.0"}', 'src/a.txt': 'one\r\ntwo\r\n', 'src/gone.txt': 'bye', 'src/unix.txt': 'a\nb\n', 'old/only.txt': 'x' });
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'first'); git(dir, 'tag', 'v1'); git(dir, 'remote', 'add', 'origin', origin.replaceAll('\\', '/')); git(dir, 'push', '-q', '-u', 'origin', 'main');
  git(dir, 'checkout', '-q', '-b', 'feature'); await put(dir, { 'feature.txt': 'f' }); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'never pushed'); git(dir, 'checkout', '-q', 'main');
  await put(dir, { 'src/a.txt': 'stash one' }); git(dir, 'stash', '-q'); await put(dir, { 'src/a.txt': 'stash two' }); git(dir, 'stash', '-q');
  await put(dir, { 'staged.txt': 's' }); git(dir, 'add', 'staged.txt');
  await fs.rm(path.join(dir, 'src/gone.txt')); await fs.rm(path.join(dir, 'old'), { recursive: true });
  const long = ('d'.repeat(60) + '/').repeat(4);
  await put(dir, { 'src/a.txt': 'edited\r\n', 'untracked ї 中.txt': 'u', '.env': 'KEY=1', 'local.txt': 'ignored but mine', [`${long}deep.txt`]: 'deep', 'empty.txt': '', 'node_modules/p/index.js': 'x'.repeat(5000), 'node_modules/p/test/key.pem': 'k' });
  await fs.mkdir(path.join(dir, 'empty folder'), { recursive: true });
  return { dir, origin, status: () => git(dir, 'status', '--porcelain', '--untracked-files=all').split('\n').filter(l => !l.includes('node_modules')).join('\n'), refs: () => [git(dir, 'for-each-ref'), git(dir, 'stash', 'list', '--format=%H'), git(dir, 'rev-parse', 'HEAD'), git(dir, 'log', '--all', '--format=%H')].join('\n') };
}
// git's index holds time stamps, which differ after a restore. What it lists is compared with `staged`.
export const keep = dir => snapshot(dir, new Set(['node_modules', '.git/objects', '.git/index']));
export const staged = dir => git(dir, 'ls-files', '-s');
/** Files whose time stamps git does not know. Editors can show these as changed. */
export const stale = dir => { try { return execFileSync('git', ['-c', 'core.longpaths=true', 'diff-files', '--name-only'], { cwd: dir, encoding: 'utf8' }).split('\n').filter(Boolean); } catch (e) { throw e; } };
