// Pure rules: what is a secret, what can be rebuilt, whose git is it.
export const isSecret = name => {
  const n = name.toLowerCase();
  if (n === '.env' || n.startsWith('.env.')) return !/\.(example|sample|template|dist|defaults)$/.test(n);
  return /\.(pem|pfx|p12|key)$/.test(n) || ['secrets.json', 'id_rsa', 'id_ed25519'].includes(n);
};
export const secretGlobs = ['.env', '.env.*', '*.pem', '*.pfx', '*.p12', '*.key', 'secrets.json', 'id_rsa', 'id_ed25519'].map(g => `:(glob,icase)**/${g}`);

const pyManifest = ['requirements.txt', 'pyproject.toml', 'setup.py'];
const onlyIfIgnored = new Set(['.next', '.nuxt', '.angular', '.turbo', '.vs', 'dist', 'build', 'out', 'target', 'coverage', '.gradle']);
/**
 * Is this folder a candidate for removal? `names` are the lower-case names next to it.
 * Returns null, or { kind, ignored }: `ignored` means git must confirm that it is ignored.
 */
export function rebuildable(name, names, hasPyvenv) {
  const n = name.toLowerCase(), any = re => [...names].some(x => re.test(x));
  if (n === 'node_modules') return names.has('package.json') ? { kind: 'npm' } : null;
  if (n === 'bin' || n === 'obj') return any(/\.(cs|fs|vb)proj$/) ? { kind: 'dotnet' } : null;
  if (n === '__pycache__') return { kind: 'cache' };
  if (hasPyvenv) return pyManifest.some(m => names.has(m)) ? { kind: 'venv' } : null;
  if (n === 'packages') return any(/\.sln$/) ? { kind: 'nuget', ignored: true } : null;
  return onlyIfIgnored.has(n) ? { kind: 'output', ignored: true } : null;
}
export const isManifest = name => /^(package\.json|pyproject\.toml|requirements\.txt|cargo\.toml|go\.mod|pom\.xml|build\.gradle)$/i.test(name) || /\.(slnx?|csproj|fsproj|vbproj)$/i.test(name);

/** Any git URL to { remote: 'host/owner/repo', account: 'host/owner' }, without user names or passwords. */
export function parseRemote(url) {
  let s = url.trim();
  if (/^[a-z]:[\\/]|^[\\/.]|^file:/i.test(s)) { const p = s.replace(/^file:\/+/i, '').replaceAll('\\', '/').replace(/\/+$/, ''); return { remote: p, account: p.replace(/\/[^/]*$/, '') }; }
  s = /^[a-z+]+:\/\//i.test(s) ? s.replace(/^[a-z+]+:\/\//i, '') : s.replace(/^([^/:]+):/, '$1/');
  s = s.replace(/^[^/]*@/, '').replace(/^([^/:]+):\d+\//, '$1/').replace(/^ssh\.dev\.azure\.com\/v3\//i, 'dev.azure.com/');
  try { s = decodeURI(s); } catch { /* keep as written */ }
  s = s.replace(/\/+$/, '').replace(/\.git$/i, '');
  return { remote: s, account: s.split('/').slice(0, 2).join('/') };
}
export const isGitHub = remote => /^github\.com\//i.test(remote);
export const isMine = (remote, accounts) => accounts.some(a => { const x = a.toLowerCase(), r = remote.toLowerCase(); return r === x || r.startsWith(x + '/'); });
export const isInside = (file, folder) => { const f = file.toLowerCase().replaceAll('\\', '/'), d = folder.toLowerCase().replaceAll('\\', '/').replace(/\/+$/, ''); return !!d && (f === d || f.startsWith(d + '/')); };
