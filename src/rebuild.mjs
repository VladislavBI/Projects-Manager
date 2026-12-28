// Which install commands a project needs. Commands come only from this list, never from the page.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { exec, exists, isWin, native, UserError } from './util.mjs';

const up = rel => rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
/** `removed`: [[folder, MB, kind]], `parts`: project files found in the source. */
export async function commandsFor(dir, removed, parts) {
  const out = [], seen = new Set(), add = (cwd, cmd, args, label = [cmd, ...args].join(' ')) => { const k = cwd + '|' + label; if (!seen.has(k)) { seen.add(k); out.push({ cwd, cmd, args, label }); } };
  const has = (rel, f) => exists(path.join(native(dir, rel), f));
  for (const [rel, , kind] of removed) {
    const at = up(rel);
    if (kind === 'npm') {
      if (await has(at, 'pnpm-lock.yaml')) add(at, 'pnpm', ['install', '--frozen-lockfile']);
      else if (await has(at, 'yarn.lock')) add(at, 'yarn', ['install']);
      else if (await has(at, 'package-lock.json') || await has(at, 'npm-shrinkwrap.json')) add(at, 'npm', ['ci']);
      else add(at, 'npm', ['install', '--no-package-lock']);
    } else if (kind === 'venv') {
      const name = rel.split('/').pop(), py = path.join(native(dir, rel), ...(isWin ? ['Scripts', 'python.exe'] : ['bin', 'python']));
      add(at, isWin ? 'python' : 'python3', ['-m', 'venv', name]);
      if (await has(at, 'requirements.txt')) add(at, py, ['-m', 'pip', 'install', '-r', 'requirements.txt'], 'pip install -r requirements.txt');
      else add(at, py, ['-m', 'pip', 'install', '.'], 'pip install .');
    } else if (kind === 'dotnet') {
      const files = parts.filter(p => /\.(slnx?|csproj|fsproj|vbproj)$/i.test(p));
      let target; // the nearest solution above, otherwise the project itself
      for (let d = at; ; d = up(d)) { target = files.find(f => up(f) === d && /\.slnx?$/i.test(f)); if (target || !d) break; }
      target ??= files.find(f => up(f) === at);
      if (target) add(up(target), 'dotnet', ['restore', target.split('/').pop()]);
    }
  }
  return out;
}
export const describe = c => !c.length ? '' : c.length === 1 ? c[0].label : `${c[0].label} (and ${c.length - 1} more)`;

/** Runs one command. `job.stop()` ends it together with everything it started. */
export function runCommand(dir, c, job) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    // npm, pnpm and yarn are .cmd files on Windows, which need cmd.exe. Their arguments are fixed text from above.
    const shell = isWin && ['npm', 'pnpm', 'yarn'].includes(c.cmd);
    const child = shell ? spawn('cmd.exe', ['/d', '/s', '/c', c.label], { cwd: native(dir, c.cwd), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(c.cmd, c.args, { cwd: native(dir, c.cwd), env, windowsHide: true, detached: !isWin, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = ''; const keep = d => { log = (log + d).slice(-6000); };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    job.stop = () => { job.stopped = true; if (isWin) exec('taskkill', ['/pid', String(child.pid), '/T', '/F']).catch(() => {}); else try { process.kill(-child.pid); } catch { /* already gone */ } };
    if (job.stopped) job.stop();
    child.on('error', e => reject(new UserError(e.code === 'ENOENT' ? `“${c.cmd}” is not installed or could not be found.` : `${c.label} could not start.`, e.message)));
    child.on('close', code => {
      if (job.stopped) reject(new UserError('Stopped. Your code is unchanged, but some packages may be missing.'));
      else if (code === 0) resolve();
      else reject(new UserError(/not recognized|not found/i.test(log) && log.length < 300 ? `“${c.cmd}” is not installed or could not be found.` : `${c.label} did not finish. Your code is unchanged.`, log.trim()));
    });
  });
}
