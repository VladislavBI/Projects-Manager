// One file per project: tar + zstd, holding meta.json and the project's files.
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createZstdCompress, createZstdDecompress, constants as Z } from 'node:zlib';
import path from 'node:path';
import tar from 'tar-stream';
import { exec, hashFile, isWin, native, pool, UserError } from './util.mjs';

/** Lists a tree without following links. `skip` holds relative paths to leave out. */
export async function list(root, skip = new Set()) {
  const files = [], dirs = [], links = [];
  async function walk(rel) {
    for (const e of await fs.readdir(native(root, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name, f = native(root, p);
      if (skip.has(p)) continue;
      if (e.isSymbolicLink()) links.push({ p, t: await fs.readlink(f), d: await fs.stat(f).then(s => s.isDirectory(), () => false) });
      else if (e.isDirectory()) { dirs.push(p); await walk(p); }
      else if (e.isFile()) { const s = await fs.lstat(f); files.push({ p, s: s.size, m: Math.floor(s.mtimeMs), ...(!isWin && s.mode & 0o100 ? { x: 1 } : {}) }); }
      else throw new UserError(`“${p}” is a special file that can’t be archived.`);
    }
  }
  await walk('');
  const by = (a, b) => a.p < b.p ? -1 : 1;
  return { files: files.sort(by), dirs: dirs.sort(), links: links.sort(by) };
}
/** The same list with a SHA-256 of every file. */
export async function snapshot(root, skip) {
  const t = await list(root, skip);
  await pool(t.files, 12, async f => { f.h = await hashFile(native(root, f.p)); });
  return t;
}
const cleanTarget = t => t.replace(/^\\\\\?\\/, '').replace(/[\\/]+$/, '');
/** Differences between two snapshots: paths missing from, changed in, or extra in `b`. */
export function compare(a, b) {
  const have = new Map(b.files.map(f => [f.p, f.h])), want = new Set(a.files.map(f => f.p)), d = { missing: [], changed: [], extra: [] };
  for (const f of a.files) if (!have.has(f.p)) d.missing.push(f.p); else if (have.get(f.p) !== f.h) d.changed.push(f.p);
  for (const f of b.files) if (!want.has(f.p)) d.extra.push(f.p);
  return d;
}
/** Throws unless both hold the same files, folders and links. */
export function mustMatch(a, b, message) {
  const d = compare(a, b), dirs = new Set(b.dirs), links = new Map(b.links.map(l => [l.p, cleanTarget(l.t)])), al = new Set(a.links.map(l => l.p));
  for (const p of a.dirs) if (!dirs.has(p)) d.missing.push(p + '/');
  for (const l of a.links) if (links.get(l.p) !== cleanTarget(l.t)) d.missing.push(l.p);
  for (const l of b.links) if (!al.has(l.p)) d.extra.push(l.p);
  const lines = [...d.missing.map(x => 'Missing: ' + x), ...d.changed.map(x => 'Different: ' + x), ...d.extra.map(x => 'Extra: ' + x)];
  if (lines.length) throw new UserError(message, lines.slice(0, 30).join('\n'));
}

/** `items`: [{ name, src, s, m }]. */
export async function pack(out, meta, items, level = 19) {
  const t = tar.pack(), z = createZstdCompress({ params: { [Z.ZSTD_c_compressionLevel]: level, [Z.ZSTD_c_enableLongDistanceMatching]: 1, [Z.ZSTD_c_windowLog]: 27, [Z.ZSTD_c_checksumFlag]: 1 } });
  const add = async () => {
    await new Promise((ok, no) => t.entry({ name: 'meta.json' }, Buffer.from(JSON.stringify(meta)), e => e ? no(e) : ok()));
    for (const i of items) await new Promise((ok, no) => {
      const e = t.entry({ name: i.name, size: i.s, mtime: new Date(i.m ?? 0) }, err => err ? no(err) : ok());
      if (i.s === 0) return e.end();
      createReadStream(i.src).on('error', no).pipe(e);
    });
    t.finalize();
  };
  await Promise.all([pipeline(t, z, createWriteStream(out, { flags: 'wx' })), add().catch(e => { t.destroy(e); throw e; })]);
}
/** Unpacks into `dest` and returns the meta. Refuses names that would leave `dest`. */
export async function unpack(file, dest) {
  const x = tar.extract(); let meta;
  const read = async () => {
    for await (const e of x) {
      const parts = e.header.name.split('/');
      if (e.header.name === 'meta.json') { const c = []; for await (const b of e) c.push(b); meta = JSON.parse(Buffer.concat(c).toString()); continue; }
      if (e.header.type !== 'file' || parts.some(p => !p || p === '.' || p === '..' || p.includes('\\') || (isWin && p.includes(':')))) throw new UserError('This archive contains an unsafe file name.');
      const f = path.join(dest, ...parts);
      await fs.mkdir(path.dirname(f), { recursive: true });
      const h = await fs.open(f, 'wx');
      try { for await (const b of e) await h.writeFile(b); } finally { await h.close(); }
    }
  };
  try { await Promise.all([pipeline(createReadStream(file), createZstdDecompress({ params: { [Z.ZSTD_d_windowLogMax]: 27 } }), x), read()]); }
  catch (e) { if (e.user) throw e; throw new UserError('The archive is damaged or could not be read.', e.message); }
  if (!meta) throw new UserError('This is not a Projects Manager archive.');
  return meta;
}
/** Recreates what plain files don't carry: empty folders, links, dates, permissions. */
export async function finish(root, tree) {
  for (const p of tree.dirs) await fs.mkdir(native(root, p), { recursive: true });
  for (const l of tree.links) await fs.symlink(l.t, native(root, l.p), !l.d ? 'file' : isWin && path.isAbsolute(l.t) ? 'junction' : 'dir');
  await pool(tree.files, 12, async f => {
    const p = native(root, f.p), d = new Date(f.m);
    if (f.x) await fs.chmod(p, 0o755).catch(() => {});
    await fs.utimes(p, d, d).catch(() => {});
  });
  if (isWin && tree.dirs.includes('.git')) await exec('attrib', ['+h', path.join(root, '.git')]).catch(() => {});
}
