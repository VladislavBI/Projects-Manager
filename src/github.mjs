// Archives as release files in a GitHub repo, through the signed-in `gh` tool.
import path from 'node:path';
import { exec, retry, UserError } from './util.mjs';

const LIMIT = 2 ** 31 - 1;
export class GitHub {
  // Short questions get a time limit, so a dead connection is reported. Uploads and downloads may take as long as they need.
  constructor(run = args => exec('gh', args, { timeout: args[0] === 'release' && args[1] !== 'delete' ? undefined : 30000, env: { GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } })) { this.run = run; this.created = new Set(); }
  async text(...args) { return (await this.run(args)).toString().trim(); }
  async login() { return this.user ??= await this.text('api', 'user', '--jq', '.login'); }
  async repos() {
    const list = JSON.parse(await this.text('repo', 'list', '--limit', '1000', '--json', 'name,visibility,isArchived'));
    return list.filter(r => !r.isArchived).map(r => ({ name: r.name, public: r.visibility === 'PUBLIC' })).sort((a, b) => a.name.localeCompare(b.name));
  }
  /** What GitHub says about the repo, or null when it does not exist. */
  async about(full) {
    try { return JSON.parse(await this.text('repo', 'view', full, '--json', 'visibility,isArchived,isEmpty')); }
    catch (e) { if (/could not resolve|not found/i.test(e.stderr ?? '')) return null; throw this.explain(e); }
  }
  explain(e) { return e.user ? e : e.timedOut ? new UserError('GitHub did not answer. Check your internet connection and try again.') : new UserError(/could not resolve host|dial tcp|error connecting|no such host|timeout/i.test(e.stderr ?? '') ? 'GitHub can’t be reached. Check your internet connection and try again.' : /bad credentials|http 401|token.*invalid|invalid.*token|GH_TOKEN|GITHUB_TOKEN/i.test(e.stderr ?? '') ? 'Please sign in to GitHub on this PC: GitHub rejected the saved sign-in. Run “gh auth login” in a terminal. If you set GH_TOKEN or GITHUB_TOKEN in Windows, remove it or replace it with a valid token first, then restart Projects Manager.' : /auth|logged/i.test(e.stderr ?? '') ? 'GitHub is not signed in on this PC. Run “gh auth login” in a terminal.' : 'GitHub did not accept the request.', e.stderr); }
  /** Returns owner/name. Stops unless the repo is exactly as visible as the user agreed to. */
  async ensure(repo) {
    if (!/^[\w.-]{1,100}$/.test(repo?.name ?? '')) throw new UserError('Choose a GitHub repo for the archive.');
    const full = `${await this.login().catch(e => { throw this.explain(e); })}/${repo.name}`, info = await this.about(full), seen = info && info.visibility;
    if (seen === null) {
      if (!repo.create) throw new UserError(`The repo ${full} was not found on GitHub. It may have been deleted or renamed. Choose another repo. Nothing was uploaded or removed.`);
      // A README gives the repo its first commit. GitHub refuses releases in an empty repo.
      await this.text('repo', 'create', full, repo.public ? '--public' : '--private', '--add-readme', '--description', 'Archives made by Projects Manager').catch(e => { throw this.explain(e); });
      this.created.add(full);
      if (((await this.about(full))?.visibility === 'PUBLIC') !== !!repo.public) throw new UserError(`The new repo ${full} does not have the visibility you chose. Nothing was uploaded.`);
      return full;
    }
    if (repo.create && !this.created.has(full)) throw new UserError(`You already have a repo named ${repo.name}. Choose “Use an existing repo” to use it.`);
    if (seen === 'PUBLIC' && !repo.public) throw new UserError(`The repo ${full} is public, but you chose private storage. Nothing was uploaded.`);
    if (info.isArchived) throw new UserError(`The repo ${full} is read-only on GitHub (archived there). Choose another repo. Nothing was uploaded or removed.`);
    if (info.isEmpty) throw new UserError(`The repo ${full} has no files yet, and GitHub can’t store archives in an empty repo. Add a README to it on GitHub, or choose another repo. Nothing was uploaded or removed.`);
    return full;
  }
  async put(full, tag, file, size, title) {
    if (size > LIMIT) throw new UserError('This archive is over GitHub’s 2 GB limit for one file. Archive it on this PC instead.');
    for (let n = 0; ; n++) {
      try { await this.text('release', 'create', tag, file, '--repo', full, '--title', title, '--notes', 'Made by Projects Manager. Restore it from the program.', '--latest=false'); return; }
      catch (e) { if (n >= 2 || !/empty|not found/i.test(e.stderr ?? '')) throw this.explain(e); await new Promise(r => setTimeout(r, 2000)); }
    }
  }
  /** Deletes one archive: its release and tag. An archive that is already gone counts as deleted. */
  async remove(full, tag) {
    const user = await this.login().catch(e => { throw this.explain(e); });
    // Another account can't see the repo, which would look the same as "already gone".
    if (full.split('/')[0].toLowerCase() !== user.toLowerCase()) throw new UserError(`GitHub is signed in as ${user}, but the archive is in ${full}.`);
    try { await this.text('release', 'delete', tag, '--repo', full, '--yes', '--cleanup-tag'); }
    catch (e) { if (!/release not found|could not resolve to a repository|HTTP 404/i.test(e.stderr ?? '')) throw this.explain(e); }
  }
  async get(full, tag, name, dir) {
    try { await retry(() => this.text('release', 'download', tag, '--repo', full, '--pattern', name, '--dir', dir)); }
    catch (e) { throw e.user ? e : new UserError(`Could not download the archive from ${full}. Check your internet connection and that the repo still exists.`, e.stderr); }
    return path.join(dir, name);
  }
}
