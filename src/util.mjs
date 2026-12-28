import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const isWin = process.platform === 'win32';
export const native = (root, rel) => rel ? path.join(root, ...rel.split('/')) : root;
export const exists = p => fs.lstat(p).then(() => true, () => false);
/** An error whose message is written for the user. */
export class UserError extends Error { constructor(message, log) { super(message); this.user = true; this.log = log || undefined; } }

/** Runs a program without a shell. Resolves to stdout (Buffer). `input` may be a string or a stream, `out` an open file. */
export function exec(cmd, args, { cwd, input, env, out, timeout } = {}) {
  return new Promise((resolve, reject) => {
    const e = { ...process.env, ...env }; delete e.ELECTRON_RUN_AS_NODE;
    const child = spawn(cmd, args, { cwd, env: e, timeout, windowsHide: true, stdio: ['pipe', out ? out.fd : 'pipe', 'pipe'] });
    const so = [], se = [];
    child.stdout?.on('data', d => so.push(d)); child.stderr.on('data', d => se.push(d));
    child.on('error', err => reject(err.code === 'ENOENT' ? new UserError(`“${cmd}” is not installed or could not be found.`) : err));
    child.on('close', (code, signal) => {
      if (code === 0) return resolve(Buffer.concat(so));
      reject(Object.assign(new Error(`${cmd} ${args.find(a => /^[a-z]/.test(a) && !a.includes('=')) ?? ''} failed (${code})`), { code, timedOut: !!timeout && !!signal, stderr: Buffer.concat(se).toString().trim() }));
    });
    child.stdin.on('error', () => {}); // the program may exit before reading everything
    if (input?.pipe) input.on('error', reject).pipe(child.stdin); else child.stdin.end(input ?? '');
  });
}

// Optional locks off: looking at a project must never rewrite its index. Hooks and fsmonitor off: never run code from a scanned repo.
const gitFlags = ['-c', 'core.longpaths=true', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'safe.directory=*',
  '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=60', '-c', 'core.quotepath=false'];
export const git = (cwd, args, o = {}) => exec('git', [...gitFlags, ...args], { cwd, ...o, env: { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...o.env } });
export const gitText = async (cwd, args, o) => (await git(cwd, args, o)).toString().trim();

export async function pool(items, limit, fn) {
  const out = new Array(items.length); let i = 0, failed = false;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length && !failed) { const n = i++; try { out[n] = await fn(items[n], n); } catch (e) { failed = true; throw e; } }
  }));
  return out;
}
export async function hashFile(file) {
  const h = createHash('sha256');
  for await (const c of createReadStream(file, { highWaterMark: 1 << 20 })) h.update(c);
  return h.digest('hex');
}
/** Retries while Windows briefly holds a file (virus scanner, indexer). */
export async function retry(fn, patience = 15000) {
  const start = Date.now();
  for (let n = 0; ; n++) {
    try { const v = await fn(); if (n && process.env.PM_TRACE) console.error(`PM_TRACE held for ${Date.now() - start} ms`); return v; } catch (e) {
      if (Date.now() - start >= patience || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e;
      await new Promise(r => setTimeout(r, Math.min(500, 60 * 2 ** n)));
    }
  }
}
/** Deletes a tree. Links and junctions are removed, never followed. */
export const removeTree = p => fs.rm(p, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });

export async function writeJson(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`, h = await fs.open(tmp, 'w');
  try { await h.writeFile(JSON.stringify(data, null, 2)); await h.sync(); } finally { await h.close(); }
  await retry(() => fs.rename(tmp, file));
}
/** A missing file gives the fallback. A damaged one is an error: silently starting empty would lose track of archives. */
export async function readJson(file, fallback) {
  let text; try { text = await fs.readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
  try { return JSON.parse(text); } catch { throw new UserError(`The file ${file} is damaged and can’t be read.`); }
}
