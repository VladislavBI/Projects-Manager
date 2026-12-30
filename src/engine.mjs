import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { exists, hashFile, isWin, native, pool, readJson, removeTree, retry, UserError, writeJson } from './util.mjs';
import { isGitHub, isInside, isMine, isSecret, parseRemote } from './rules.mjs';
import { discover, inspect } from './inspect.mjs';
import { finish, mustMatch, pack, snapshot, unpack } from './archive.mjs';
import { buildOwnGit, comeBack, describeFrom, forgetSpare, leave, mayReturn, planBranch, refreshStamps, saveOwnGit, undoLeave } from './owngit.mjs';
import { commitAll } from './commit.mjs';
import { commandsFor, describe, runCommand } from './rebuild.mjs';
import { GitHub } from './github.mjs';
import { findEditors } from './editors.mjs';

const COMMIT_FIRST = 'Commit your changes first. Nothing was removed.';
const STEPS = {
  commit: ['Committing'],
  clean: ['Checking what can be removed', 'Removing rebuildable folders'],
  git: ['Listing files to keep', 'Saving what git doesn’t have', 'Comparing every file', 'Switching to an empty branch'],
  github: ['Checking the GitHub repo', 'Listing files to keep', 'Compressing', 'Checking the archive', 'Uploading to GitHub', 'Checking the uploaded copy', 'Freeing space'],
  local: ['Listing files to keep', 'Compressing', 'Checking the archive', 'Saving to this PC', 'Freeing space'],
  delete: ['Checking the folder', 'Deleting'],
  load: ['Getting the project', 'Checking every file', 'Putting files back', 'Removing the archive from GitHub'],
};
const PLACEHOLDERS = [isWin ? 'restore.cmd' : process.platform === 'darwin' ? 'restore.command' : 'restore.sh', 'ARCHIVED.txt'];
const IN_USE = 'A program has a file open in this folder. Close it and try again. Nothing was removed.';
const today = () => new Date().toISOString().slice(0, 10);

export class Engine {
  constructor({ settingsFile, github = new GitHub(), skip = [], fault = () => {}, patience, keepsUncommitted = false, editors = findEditors }) {
    // keepsUncommitted is for tests only: it lets them check that the copy code keeps even a messy folder exactly.
    Object.assign(this, { settingsFile, github, skip, fault, patience, keepsUncommitted, findEditors: editors, scan: new Map(), jobs: new Map(), chain: Promise.resolve(), repos: [], running: 0, pending: new Set(), queue: [] });
  }

  // ---- settings and registry ----
  async open() {
    this.settings = { root: null, stores: {}, repo: null, myGits: null, workPaths: [], added: [], editor: null, ...await readJson(this.settingsFile, {}) };
    // A folder that is gone (moved, or on an unplugged drive) is asked for again, never created anew. The saved setting stays.
    if (this.settings.root && !await fs.stat(this.settings.root).then(s => s.isDirectory(), () => false)) { this.missingRoot = this.settings.root; this.settings.root = null; }
    if (this.settings.root) await this.useRoot();
  }
  get root() { return this.settings.root; }
  get store() { return this.settings.stores[this.root] ?? path.join(this.root, '_archive-store'); }
  get registryFile() { return path.join(this.store, 'registry.json'); }
  saveSettingsFile() { return writeJson(this.settingsFile, this.settings); }
  async useRoot() { await this.load(); await this.locked(() => this.recover()).catch(e => { this.warning = e.message; }); }
  async load() { this.reg = { version: 1, projects: {}, history: [], pending: [], ...await readJson(this.registryFile, {}) }; }
  save() { return writeJson(this.registryFile, this.reg); }
  /** The default repo is kept with the archives, so it stays the same whichever settings the program was started with. */
  get defaultRepo() { return this.reg.repo !== undefined ? this.reg.repo : this.settings.repo ?? null; }
  rec(id) { return this.reg.projects[id] ??= {}; }

  /** Only one program may change projects at a time: the window or a restore script. */
  async locked(fn) {
    if (this.running++ === 0) this.held = this.acquire();
    try { await this.held; return await fn(); }
    finally { if (--this.running === 0 && !this.foreignLock) await fs.rm(path.join(this.store, 'lock'), { force: true }).catch(() => {}); }
  }
  async acquire() {
    await fs.mkdir(this.store, { recursive: true });
    const file = path.join(this.store, 'lock');
    for (let n = 0; ; n++) {
      try { await fs.writeFile(file, String(process.pid), { flag: 'wx' }); break; }
      catch (e) {
        if (e.code !== 'EEXIST') throw e;
        const pid = Number(await fs.readFile(file, 'utf8').catch(() => '0'));
        let alive = false; try { if (pid && pid !== process.pid) { process.kill(pid, 0); alive = true; } } catch (x) { alive = x.code === 'EPERM'; }
        if (alive || n > 3) { this.foreignLock = true; throw new UserError('Another Projects Manager window or restore script is working right now. Try again when it has finished.'); }
        await fs.rm(file, { force: true });
      }
    }
    this.foreignLock = false;
    await this.load();
  }

  /** The editor projects are opened in: the chosen one, or else the first found. */
  pickEditor(found) { return found.find(e => e.id === this.settings.editor) ?? found[0]; }
  editor() {
    const e = this.pickEditor(this.findEditors());
    if (!e) throw new UserError('No editor was found on this PC.');
    return e;
  }

  // ---- what the page sees ----
  async getState() {
    if (!this.root) return { root: null, missingRoot: this.missingRoot, projects: [], repos: [], editors: [], settings: this.settings };
    if (!this.running) await this.load();
    await (this.scanning ??= this.rescan());
    // Restored by a script while the window was open
    for (const [id, r] of Object.entries(this.reg.projects)) if (!r.entry && !this.scan.has(id) && await exists(native(this.root, id))) await this.look(id);
    return this.build();
  }
  /** Like getState, but returns as soon as the folders are listed. Projects still being read are marked pending. */
  async snapshot() {
    if (!this.root) return this.getState();
    if (!this.running) await this.load();
    this.scanning ??= this.rescan(); await this.discovered;
    return this.build();
  }
  /** Reads these projects first, because the person is looking at them. */
  prioritize(ids) {
    const q = this.queue; if (!q?.length) return;
    const front = ids.filter(id => q.includes(id));
    q.splice(0, q.length, ...front, ...q.filter(id => !front.includes(id)));
  }
  build() {
    const ids = new Set([...this.scan.keys(), ...this.pending, ...Object.keys(this.reg.projects).filter(id => this.reg.projects[id].entry)]);
    const { myGits, workPaths } = this.settings, repo = this.defaultRepo, editors = this.findEditors();
    return { root: this.root, pending: this.pending.size, user: this.github.user, githubError: this.githubError, warning: this.warning, repos: this.repos, editors: editors.map(({ id, name }) => ({ id, name })), settings: { repo, myGits: myGits ?? [], workPaths, store: this.store, editor: this.pickEditor(editors)?.id ?? null }, projects: [...ids].map(id => this.view(id)).filter(Boolean) };
  }
  view(id) {
    const r = this.reg.projects[id] ?? {}, i = r.entry?.info ?? this.scan.get(id);
    if (!i && this.pending.has(id)) return { id, path: id, pending: true, code: 0, history: 0, air: [], used: today(), git: false, dirty: 0, changes: [], unpushed: 0, stashes: 0, remote: '', account: '', secrets: [], description: '', tech: [], kept: [], orphans: [], leaked: null, linked: null, rebuild: '', work: false, foreign: false, blocked: true, packagesMissing: false, status: 'loaded' };
    if (!i) return null;
    // The main git decides ("origin"). A fork's extra link to the original author does not make it foreign.
    const owners = i.remote ? [i.remote] : i.remotes;
    const work = r.work ?? (this.settings.workPaths.some(w => isInside(native(this.root, id), w)) || owners.some(x => !isGitHub(x)));
    const foreign = owners.some(x => !isMine(x, this.settings.myGits ?? []));
    const blocked = r.lock ? r.lock === 'blocked' : foreign || (work && !owners.length);
    const e = r.entry;
    return { id, path: id, code: i.code, history: i.history ?? 0, from: e?.own ? describeFrom(e.own) : undefined, air: i.air, used: i.used, git: i.git, dirty: i.dirty, changes: i.changes, unpushed: i.unpushed, stashes: i.stashes, remote: i.remote || i.remotes[0] || '', account: i.account || i.remotes[0] || '', secrets: i.secrets, description: i.description ?? '', tech: i.tech ?? [], kept: i.kept, orphans: i.orphans ?? [], leaked: i.leaked.length ? i.leaked : null, linked: i.linked,
      gitWhy: i.gitWhy, rebuild: i.rebuild, work, foreign, blocked, packagesMissing: !e && !!r.missing?.length, status: e ? 'unloaded' : 'loaded', place: e?.place, repo: e?.repo, archive: e?.size, when: e?.when, error: i.error };
  }
  async look(id) {
    const dir = native(this.root, id); let i;
    try { i = await inspect(dir); i.rebuild = describe(await commandsFor(dir, i.air.length ? i.air : this.reg.projects[id]?.missing ?? [], i.parts)); }
    catch (e) { if (!await exists(dir)) { this.scan.delete(id); return null; } i = { code: 0, air: [], used: today(), kept: [], secrets: [], parts: [], git: false, remotes: [], remote: '', dirty: 0, unpushed: 0, stashes: 0, changes: [], leaked: [], linked: null, rebuild: '', error: `This folder can’t be read: ${e.message}` }; }
    this.scan.set(id, i); return i;
  }
  rescan() {
    this.scan.clear(); this.pending = new Set(); const gen = this.gen = (this.gen ?? 0) + 1, q = this.queue = [];
    this.discovered = this.listProjects(q);
    return this.discovered.then(() => Promise.all([this.readQueue(q, gen), this.loadGitHub()])).then(() => this.finishScan());
  }
  /** Reads the projects in the queue, six at a time. A newer scan stops this one. */
  async readQueue(q, gen) {
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (q.length && gen === this.gen) { const id = q.shift(); try { await this.look(id); } finally { this.pending.delete(id); } }
    }));
  }
  async finishScan() {
    if (this.reg.leftovers?.length && !this.githubError) await this.locked(() => this.cleanGitHub()).catch(() => {});
  }
  async listProjects(q) {
    const skip = new Set([this.store, ...this.skip].map(p => path.resolve(p).toLowerCase()));
    for (const [id, r] of Object.entries(this.reg.projects)) if (r.entry) skip.add(native(this.root, id).toLowerCase());
    const added = []; for (const id of this.settings.added) if (!this.reg.projects[id]?.entry && await exists(native(this.root, id))) added.push(id);
    const found = (await discover(this.root, skip)).filter(id => !added.some(a => id.startsWith(a + '/')));
    for (const id of new Set([...found, ...added])) { q.push(id); this.pending.add(id); }
  }
  async loadGitHub() {
    try {
      const user = await this.github.login();
      if (!this.settings.myGits) { this.settings.myGits = [`github.com/${user}`]; await this.saveSettingsFile(); }
      this.repos = await this.github.repos(); this.githubError = null;
    } catch (e) { this.githubError = this.github.explain(e).message; }
  }

  // ---- settings actions ----
  async setRoot(root) {
    if (!(await fs.stat(root)).isDirectory()) throw new UserError('Choose a folder.');
    if (path.resolve(root) === path.parse(path.resolve(root)).root) throw new UserError('Choose a folder, not a whole disk.');
    if (path.resolve(root) !== this.missingRoot) this.settings.added = [];
    this.settings.root = path.resolve(root); this.missingRoot = null; await this.saveSettingsFile();
    this.scanning = null; this.warning = null; await this.useRoot();
  }
  async addFolder(input) {
    const rel = path.relative(this.root, path.resolve(this.root, input)).split(path.sep).join('/');
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new UserError(`Choose a folder inside ${this.root}.`);
    if (isInside(native(this.root, rel), this.store) || isInside(this.store, native(this.root, rel))) throw new UserError('This folder holds the archives, so it can’t be a project.');
    if (!await fs.stat(native(this.root, rel)).then(s => s.isDirectory(), () => false)) throw new UserError('This folder does not exist.');
    const over = [...this.scan.keys(), ...Object.keys(this.reg.projects).filter(id => this.reg.projects[id].entry)].find(id => rel === id || rel.startsWith(id + '/') || (id.startsWith(rel + '/') && this.reg.projects[id]?.entry));
    if (over) throw new UserError(`This folder overlaps the project ${over}.`);
    this.settings.added.push(rel); await this.saveSettingsFile();
    for (const id of [...this.scan.keys()]) if (id.startsWith(rel + '/')) this.scan.delete(id);
    await this.look(rel);
  }
  async saveSettings(s) {
    if (s.store && path.resolve(s.store) !== path.resolve(this.store)) {
      if (!path.isAbsolute(s.store)) throw new UserError('Enter the full path of the local store folder.');
      if (this.reg.history.length || Object.values(this.reg.projects).some(r => r.entry)) throw new UserError('The local store already holds archives, so its folder can’t be changed.');
      if ([...this.scan.keys()].some(id => isInside(s.store, native(this.root, id)))) throw new UserError('The local store can’t be inside a project.');
      this.settings.stores[this.root] = path.resolve(s.store); await this.save();
    }
    if (s.editor) {
      if (!this.findEditors().some(e => e.id === s.editor)) throw new UserError('This editor was not found on this PC.');
      this.settings.editor = s.editor;
    }
    if ('workPaths' in s) this.settings.workPaths = s.workPaths;
    if ('repo' in s && (s.repo || null) !== this.defaultRepo) await this.locked(async () => { this.reg.repo = s.repo || null; await this.save(); });
    if (s.myGits) this.settings.myGits = s.myGits.map(x => parseRemote(x).remote).filter(Boolean);
    await this.saveSettingsFile();
  }
  setLock(id, lock) { return this.locked(async () => { this.rec(id).lock = lock === 'blocked' ? 'blocked' : 'open'; await this.save(); }); }
  setWork(id, work) { return this.locked(async () => { this.rec(id).work = !!work; await this.save(); }); }

  // ---- operations ----
  /** Why this operation is not possible, or null. The page shows the same rules, but only this check counts. */
  refusal(p, op) {
    if (!p) return 'This project no longer exists. Rescan the folder.';
    if (p.blocked) return 'This project is blocked. Unblock it first. Nothing was changed.';
    if (op === 'load') return p.status === 'unloaded' ? null : 'This project is already in its folder.';
    if (p.status !== 'loaded') return 'This project is archived. Restore it first.';
    if (p.error) return p.error;
    if (op === 'commit') return !p.git ? 'This project has no git.' : !p.dirty ? 'There is nothing to commit.' : null;
    if (op === 'rebuild') return p.packagesMissing ? null : 'Its packages are already installed.';
    if (op === 'clean') return p.air.length ? null : 'There are no rebuildable files left.';
    if (!['git', 'github', 'local', 'delete'].includes(op)) return 'Unknown action.';
    if (p.linked) return `Its folder can’t be ${op === 'delete' ? 'deleted' : 'emptied'} because it shares git data with ${p.linked}.`;
    if (op === 'github' && p.work) return 'This project is marked “No GitHub upload”.';
    if (op === 'git' && (!p.git || p.gitWhy)) return !p.git ? 'This project has no git.' : p.gitWhy;
    return op !== 'delete' && p.dirty && !this.keepsUncommitted ? COMMIT_FIRST : null;
  }
  run(id, op, opts = {}, onStep = () => {}) {
    const job = this.chain.then(() => this.locked(() => this.perform(id, op, opts, onStep)));
    this.chain = job.catch(() => {});
    return job;
  }
  async perform(id, op, opts, onStep) {
    const seen = this.view(id); if (seen?.blocked) throw new UserError(this.refusal(seen, op));
    if (!this.reg.projects[id]?.entry) await this.look(id); // decide on what is on disk now, not on an old scan
    const p = this.view(id), why = this.refusal(p, op);
    if (why) throw new UserError(why);
    const dir = native(this.root, id), step = i => onStep(STEPS[op][i], (i + .3) / STEPS[op].length);
    if (op === 'rebuild') return this.rebuild(id, dir, onStep);
    if (op === 'commit') {
      step(0);
      const left = await commitAll(dir, p.air.map(a => a[0]), opts.message);
      await this.look(id);
      return { left };
    }
    if (op === 'delete') return this.deleteForGood(id, dir, seen, p, opts, step);
    const tmp = path.join(this.store, 'tmp'); await removeTree(tmp); await fs.mkdir(tmp, { recursive: true });
    try {
      step(0);
      if (op === 'clean') await this.clean(id, dir, p, step);
      else if (op === 'load') await this.restore(id, dir, tmp, step);
      else await this.free(id, dir, p, op, opts, tmp, step);
    } finally { await removeTree(tmp).catch(() => {}); }
    const github = op === 'load' && !!this.reg.leftovers?.length; let left = null;
    if (github) { step(3); left = await this.cleanGitHub(id); }
    if (!this.rec(id).entry) await this.look(id);
    return { rebuild: this.view(id)?.rebuild, cleaned: github && !left, left };
  }

  async free(id, dir, p, op, opts, tmp, step) {
    const info = this.scan.get(id), skip = new Set(p.air.map(a => a[0]));
    const disk = await fs.statfs(this.store);
    if (disk.bavail * disk.bsize < (p.code * 3 + 100) * 1048576) throw new UserError('There is not enough free disk space to make and check a copy first. Nothing was removed.');
    if (op === 'github' && p.leaked) {
      if (opts.repo?.public) throw new UserError('A key file is in the git history, so this project can’t go to a public repo.');
      if (!opts.okLeak) throw new UserError('A key file is in the git history. Confirm the upload for this project on its own.');
    }
    const slug = `${id.replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 40) || 'project'}`, guid = randomUUID();
    const name = `${slug}-${new Date().toISOString().replace(/[-:]|\..*/g, '')}-${guid}`, made = path.join(tmp, name + '.tar.zst');
    const entry = { place: op, when: today(), info, file: null };
    let tree, secrets = [], full;
    if (op === 'git') {
      tree = await saveOwnGit(dir, skip, tmp, made, step); entry.own = await planBranch(dir);
      entry.file = `extras/${name}.tar.zst`;
    } else {
      if (op === 'github') {
        // The list may be old: after a refusal it is read again, so the page stops offering a repo that is gone.
        try { full = await this.github.ensure(opts.repo); } catch (e) { await this.loadGitHub(); throw e; }
        step(1);
      }
      const n = op === 'github' ? 1 : 0;
      tree = await snapshot(dir, skip);
      const hide = f => op === 'github' && !/(^|\/)\.git\//.test(f.p) && isSecret(f.p.split('/').pop());
      secrets = tree.files.filter(hide);
      const inside = { ...tree, files: tree.files.filter(f => !hide(f)) };
      step(1 + n); await pack(made, { kind: 'files', project: id, tree: inside }, inside.files.map(f => ({ name: 'files/' + f.p, src: native(dir, f.p), s: f.s, m: f.m })));
      step(2 + n); const check = path.join(tmp, 'check'); await this.open1(made, check);
      await removeTree(check);
      entry.file = op === 'local' ? `archives/${name}.tar.zst` : null;
    }
    entry.sha = await hashFile(made); entry.size = (await fs.stat(made)).size / 1048576;
    await this.fault('store');
    if (op === 'github') {
      if (secrets.length) {
        entry.secrets = { dir: `secrets/${name}`, files: secrets };
        for (const f of secrets) { const to = native(this.store, `secrets/${name}/${f.p}`); await fs.mkdir(path.dirname(to), { recursive: true }); await fs.copyFile(native(dir, f.p), to); if (await hashFile(to) !== f.h) throw new UserError('A key file could not be saved on this PC. Nothing was removed.'); }
      }
      step(4); await this.github.put(full, name, made, entry.size * 1048576, `${id} (${guid.slice(0, 8)})`);
      step(5); const back = await this.github.get(full, name, name + '.tar.zst', await fs.mkdir(path.join(tmp, 'back'), { recursive: true }).then(() => path.join(tmp, 'back')));
      if (await hashFile(back) !== entry.sha) throw new UserError('The copy on GitHub does not match. Nothing was removed.');
      Object.assign(entry, { repo: full.split('/')[1], full, tag: name, asset: name + '.tar.zst' });
    } else {
      if (op === 'local') step(3);
      const to = native(this.store, entry.file); await fs.mkdir(path.dirname(to), { recursive: true });
      await retry(() => fs.rename(made, to));
      if (await hashFile(to) !== entry.sha) throw new UserError('The saved copy could not be read back. Nothing was removed.');
    }
    step(STEPS[op].length - 1);
    await this.empty(id, dir, tree, skip, entry, op);
    if (op === 'github' && this.defaultRepo !== opts.repo.name && (opts.makeDefault || !this.repos.some(r => r.name === this.defaultRepo))) { this.reg.repo = opts.repo.name; await this.save(); }
    if (op === 'github' && !this.repos.some(r => r.name === opts.repo.name)) this.repos.push({ name: opts.repo.name, public: !!opts.repo.public });
  }
  /** Unpacks an ordinary archive into `to` and checks every file against its list. */
  async open1(file, to) {
    const m = await unpack(file, to), files = path.join(to, 'files');
    if (m.kind !== 'files') throw new UserError('This archive has an unexpected type.');
    await fs.mkdir(files, { recursive: true }); await finish(files, m.tree);
    mustMatch(m.tree, await snapshot(files), 'The archive does not match the project. Nothing was removed.');
    return files;
  }

  /** Swaps the project for a small folder. The original is only renamed until the registry has been saved. */
  async empty(id, dir, tree, skip, entry, op) {
    const aside = dir + '.pm-removing', job = { t: 'free', id, aside, done: false, own: entry.own };
    if (await exists(aside)) throw new UserError(`The folder ${aside} already exists. Move it away and try again. Nothing was removed.`);
    this.reg.pending.push(job); await this.save();
    const forget = async () => { this.reg.pending = this.reg.pending.filter(x => x !== job); await this.save(); };
    try { await this.fault('rename'); await retry(() => fs.rename(dir, aside), this.patience); } catch (e) { await forget(); throw ['EPERM', 'EBUSY', 'EACCES'].includes(e.code) ? new UserError(IN_USE) : e; }
    try {
      // Nothing can be written through the old path any more, so this comparison is final.
      const strip = op === 'git' ? new Set([...skip, '.git/objects']) : skip;
      mustMatch(tree, await snapshot(aside, strip), 'Files changed while the copy was being made. Try again. Nothing was removed.');
      await fs.mkdir(dir); await this.writePlaceholders(dir, id, entry);
      if (entry.own) { await leave(aside, dir, entry.own, PLACEHOLDERS); await this.fault('switched'); }
      await this.fault('commit');
      const r = this.rec(id); r.entry = entry; r.missing = entry.info.air; job.done = true;
      try { await this.save(); } catch (e) { delete r.entry; job.done = false; throw e; }
    } catch (e) { await this.undo(job); await forget(); throw e; }
    this.scan.delete(id);
    await this.fault('delete');
    if (entry.own) await forgetSpare(dir);
    await removeTree(aside).then(forget, () => {}); // otherwise finished at the next start
  }
  /** Deletes the project without a copy. Archives made earlier stay in the store. */
  async deleteForGood(id, dir, seen, p, opts, step) {
    step(0);
    if (opts.confirmDelete !== id.split('/').pop()) throw new UserError('Type the project name to confirm. Nothing was deleted.');
    // The user agreed to lose what the window showed, not work that appeared later.
    if (['dirty', 'unpushed', 'stashes'].some(k => p[k] > (seen?.[k] ?? 0))) throw new UserError('This project has new work since the list was loaded. Look at it, then try again. Nothing was deleted.', (p.changes ?? []).join('\n'));
    const aside = dir + '.pm-removing', job = { t: 'free', id, aside, done: false };
    if (await exists(aside)) throw new UserError(`The folder ${aside} already exists. Move it away and try again. Nothing was deleted.`);
    this.reg.pending.push(job); await this.save();
    const forget = async () => { this.reg.pending = this.reg.pending.filter(x => x !== job); await this.save(); };
    // Renaming first proves that no program is using the folder, so it is deleted whole or not at all.
    try { await this.fault('rename'); await retry(() => fs.rename(dir, aside), this.patience); } catch (e) { await forget(); throw ['EPERM', 'EBUSY', 'EACCES'].includes(e.code) ? new UserError(IN_USE) : e; }
    const old = this.reg.projects[id];
    try { await this.fault('commit'); job.done = true; delete this.reg.projects[id]; await this.save(); }
    catch (e) { job.done = false; if (old) this.reg.projects[id] = old; await this.undo(job); await forget(); throw e; }
    this.scan.delete(id); step(1);
    await this.fault('delete');
    await removeTree(aside).then(forget, () => {}); // otherwise finished at the next start
    if (this.settings.added.includes(id)) { this.settings.added = this.settings.added.filter(x => x !== id); await this.saveSettingsFile(); }
    return {};
  }
  async undo(job) {
    const dir = native(this.root, job.id);
    if (!await exists(job.aside)) return;
    if (job.own) await undoLeave(job.aside, dir, job.own);
    if (await exists(dir)) { for (const f of PLACEHOLDERS) await fs.rm(path.join(dir, f), { force: true }); await fs.rmdir(dir); }
    await retry(() => fs.rename(job.aside, dir));
  }
  async writePlaceholders(dir, id, entry) {
    const where = entry.place === 'git' ? `the git history in this folder, ${describeFrom(entry.own)}\r\nFiles that git did not have: ${native(this.store, entry.file)}` : entry.place === 'github' ? `GitHub, ${entry.full}, release ${entry.tag}` + (entry.secrets ? `\r\nKey files: ${native(this.store, entry.secrets.dir)}` : '') : native(this.store, entry.file);
    const tool = path.join(this.store, isWin ? 'restore-tool.cmd' : 'restore-tool.sh');
    await fs.writeFile(path.join(dir, 'ARCHIVED.txt'), `This project was archived by Projects Manager on ${entry.when}.\r\n\r\nTo get it back, double-click ${PLACEHOLDERS[0]} or press Restore in the program.\r\nStored in: ${where}\r\n`);
    await fs.writeFile(path.join(dir, PLACEHOLDERS[0]), isWin
      // Started without "call", so Windows never returns to this file, which is deleted by the restore.
      ? `@echo off\r\nchcp 65001 >nul\r\nset "PM_TOOL=${tool.replaceAll('%', '%%')}"\r\nif not exist "%PM_TOOL%" (echo Projects Manager was not found. Open the program once, then try again.& pause & exit /b 1)\r\n"%PM_TOOL%" "%~dp0."\r\n`
      : `#!/bin/sh\nexec "${tool.replace(/["$`\\]/g, '\\$&')}" "$(cd "$(dirname "$0")" && pwd)"\n`, { mode: 0o755 });
  }

  async clean(id, dir, p, step) {
    step(1);
    const job = { t: 'clean', id, dirs: p.air.map(a => a[0]), done: false }, r = this.rec(id);
    this.reg.pending.push(job); await this.save();
    const forget = async () => { this.reg.pending = this.reg.pending.filter(x => x !== job); await this.save(); };
    try {
      for (const a of job.dirs) { await this.fault('clean'); await retry(() => fs.rename(native(dir, a), native(dir, a) + '.pm-removing'), this.patience); }
      job.done = true; r.missing = p.air.filter(a => ['npm', 'venv', 'dotnet'].includes(a[2])); await this.save();
    } catch (e) { job.done = false; delete r.missing; await this.undoClean(job); await forget(); throw ['EPERM', 'EBUSY', 'EACCES'].includes(e.code) ? new UserError(IN_USE) : e; }
    await pool(job.dirs, 3, a => removeTree(native(dir, a) + '.pm-removing')).then(forget, () => {});
  }
  async undoClean(job) {
    const dir = native(this.root, job.id);
    for (const a of job.dirs) { const d = native(dir, a); if (await exists(d + '.pm-removing') && !await exists(d)) await retry(() => fs.rename(d + '.pm-removing', d)); }
  }

  async restore(id, dir, tmp, step) {
    const r = this.rec(id), e = r.entry, staging = dir + '.pm-restoring';
    if (e.own) await mayReturn(dir, e.own);
    await this.mayFill(dir, e.own);
    await removeTree(staging); await fs.mkdir(staging, { recursive: true });
    const job = { t: 'restore', id, staging, moving: false, own: e.own }; this.reg.pending.push(job); await this.save();
    try {
      let file;
      if (e.place === 'github') file = await this.github.get(e.full, e.tag, e.asset, tmp);
      else { file = native(this.store, e.file); if (!await exists(file)) throw new UserError(`The archive is missing: ${file}`); }
      if (await hashFile(file) !== e.sha) throw new UserError('The archive is damaged, so it was not restored.');
      step(1);
      if (e.place === 'git') await fs.copyFile(await buildOwnGit(file, path.join(dir, '.git'), path.join(staging, 'files'), path.join(tmp, 'parts')), path.join(staging, 'index'));
      else {
        const files = await this.open1(file, staging);
        for (const f of e.secrets?.files ?? []) {
          const from = native(this.store, `${e.secrets.dir}/${f.p}`), to = native(files, f.p);
          if (await hashFile(from).catch(() => '') !== f.h) throw new UserError(`A key file kept on this PC is missing or changed: ${from}`);
          await fs.mkdir(path.dirname(to), { recursive: true }); await fs.copyFile(from, to); await fs.utimes(to, new Date(f.m), new Date(f.m));
        }
      }
      step(2); await this.mayFill(dir, e.own);
    } catch (x) { this.reg.pending = this.reg.pending.filter(y => y !== job); await this.save(); await removeTree(staging).catch(() => {}); throw x; }
    job.moving = true; await this.save();
    await this.finishRestore(job);
  }
  /** Deletes GitHub archives of projects that are back in their folders. What fails stays on the list for the next scan or restore. Returns why the one of `id` failed. */
  async cleanGitHub(id) {
    let why = null;
    for (const x of [...this.reg.leftovers ?? []]) {
      try { await this.github.remove(x.full, x.tag); } catch (e) { if (x.id === id) why = this.github.explain(e).message; continue; }
      this.reg.leftovers = this.reg.leftovers.filter(y => y !== x); const h = this.reg.history.find(y => y.tag === x.tag); if (h) h.removed = today();
      await this.save();
    }
    return why;
  }
  async mayFill(dir, own) {
    const others = (await fs.readdir(dir).catch(() => [])).filter(n => !PLACEHOLDERS.includes(n) && !(own && n === '.git'));
    if (others.length) throw new UserError('The folder has new files in it. Move them away, then restore again.', others.slice(0, 20).join('\n'));
  }
  /** Can be repeated after a crash: whatever is still in staging is moved. */
  async finishRestore(job) {
    const dir = native(this.root, job.id), from = path.join(job.staging, 'files'), r = this.rec(job.id);
    await fs.mkdir(dir, { recursive: true });
    if (!job.cleared) { for (const f of PLACEHOLDERS) await retry(() => fs.rm(path.join(dir, f), { force: true })); job.cleared = true; await this.save(); }
    for (const n of await fs.readdir(from).catch(() => [])) { await this.fault('move'); await retry(() => fs.rename(path.join(from, n), path.join(dir, n))); }
    if (job.own && !job.back) { await this.fault('back'); await comeBack(dir, job.own, path.join(job.staging, 'index')); job.back = true; await this.save(); }
    if (await exists(path.join(dir, '.git'))) await refreshStamps(dir);
    // Every file has been checked and is back in the folder, so the copy on GitHub may go.
    if (r.entry?.place === 'github') (this.reg.leftovers ??= []).push({ id: job.id, full: r.entry.full, tag: r.entry.tag });
    if (r.entry) { this.reg.history.push({ id: job.id, ...r.entry, info: undefined, restored: today() }); r.missing = r.entry.info.air.filter(a => ['npm', 'venv', 'dotnet'].includes(a[2])); delete r.entry; }
    this.reg.pending = this.reg.pending.filter(x => x !== job); await this.save();
    await removeTree(job.staging).catch(() => {});
  }

  /** Finishes or undoes whatever a crash or power loss interrupted. */
  async recover() {
    for (const job of [...this.reg.pending]) {
      const drop = () => { this.reg.pending = this.reg.pending.filter(x => x !== job); };
      if (job.t === 'free') { if (job.done) { if (job.own) await forgetSpare(native(this.root, job.id)); await removeTree(job.aside); } else await this.undo(job); drop(); }
      else if (job.t === 'clean') { if (job.done) for (const a of job.dirs) await removeTree(native(native(this.root, job.id), a) + '.pm-removing'); else await this.undoClean(job); drop(); }
      else if (job.t === 'restore') { if (job.moving) await this.finishRestore(job); else { await removeTree(job.staging); drop(); } }
      await this.save();
    }
  }

  async rebuild(id, dir, onStep) {
    const r = this.rec(id), cmds = await commandsFor(dir, r.missing, this.scan.get(id).parts), job = { stopped: false };
    this.jobs.set(id, job);
    try { for (const [n, c] of cmds.entries()) { onStep(`Running ${c.label}${c.cwd ? ` in ${c.cwd}` : ''}`, (n + .3) / cmds.length); await runCommand(dir, c, job); } }
    finally { this.jobs.delete(id); await this.look(id); }
    delete r.missing; await this.save();
    return {};
  }
  /** The page of a project's archive on GitHub. Archives are release files, so the repo's file list doesn't show them. */
  archiveUrl(id) {
    const e = this.reg.projects[id]?.entry;
    if (e?.place !== 'github') throw new UserError('This project has no archive on GitHub.');
    return `https://github.com/${e.full}/releases/tag/${encodeURIComponent(e.tag)}`;
  }
  repoUrl(name) {
    if (!this.github.user || !this.repos.some(r => r.name === name)) throw new UserError('This repo is not in your GitHub account any more. Rescan the folder.');
    return `https://github.com/${this.github.user}/${name}`;
  }
  /** The folder of a listed project. Anything else is refused, so the page can't open other places. */
  async folder(id) {
    if (!this.scan.has(id) && !this.reg.projects[id]?.entry) throw new UserError('This project no longer exists. Rescan the folder.');
    const dir = native(this.root, id);
    if (!await fs.stat(dir).then(s => s.isDirectory(), () => false)) throw new UserError('This folder no longer exists. Rescan the folder.');
    return dir;
  }
  stop(id) { const j = this.jobs.get(id); if (j) { j.stopped = true; j.stop?.(); } }
}
