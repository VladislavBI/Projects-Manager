const $ = s => document.querySelector(s);
const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const mb = v => v >= 1000 ? (v / 1024).toFixed(1) + ' GB' : v > 0 && v < 1 ? 'under 1 MB' : Math.round(v) + ' MB';
const date = d => new Date(d + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const airOf = p => p.air.reduce((s, a) => s + a[1], 0);
// One line per kind of folder: a big solution can have dozens of bin folders.
// Work that exists only on this PC, in words.
const unsaved = p => [p.dirty && plural(p.dirty, 'uncommitted file'), p.unpushed && plural(p.unpushed, 'unpushed commit'), p.stashes && plural(p.stashes, 'stash').replace(/stashs$/, 'stashes')].filter(Boolean);
const groups = p => { const g = new Map(); for (const [rel, size] of p.air) { const n = rel.split('/').pop(), x = g.get(n) ?? [0, 0]; g.set(n, [x[0] + 1, x[1] + size]); } return [...g].map(([n, [c, size]]) => `${esc(n)}${c > 1 ? ` in ${c} places` : ''} (${mb(size)})`); };
const few = a => a.length > 6 ? [...a.slice(0, 6), `and ${a.length - 6} more`] : a;
const nameOf = p => p.path.split('/').pop();
const ownChoice = p => !p.git || p.work; // the user picks these personally, nothing is preselected
const canRebuild = p => p.packagesMissing && p.status === 'loaded' && !p.blocked;
const onDisk = p => p.status === 'unloaded' ? { code: p.place === 'git' ? p.history ?? 0 : 0, air: 0 } : { code: p.code, air: airOf(p) };

let S, filter = 'all', freed = 0, order = [], sortedBy = new Map(); // order stays put while projects change size, so results don't jump away
const busy = new Map(), notes = new Map();
const filters = { all: ['All', () => true], unblocked: ['Unblocked', p => !p.pending && !p.blocked], blocked: ['Blocked', p => !p.pending && p.blocked], unloaded: ['Archived', p => p.status === 'unloaded'] };
// "Last used" is the newest change to the project's own files. Months are calendar months.
const before = months => { const d = new Date(); d.setMonth(d.getMonth() - months); return d.toISOString().slice(0, 10); };
const ageOk = (p, age) => !age || (age === 'recent' ? p.used >= new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10) : p.used < before(Number(age)));
// Git state. Only projects still in their folders can have uncommitted or unpushed work.
const gitOk = (p, g) => !g || (g === 'nogit' ? !p.git : p.status === 'loaded' && !!p.git && (g === 'with' ? p.dirty > 0 : p.unpushed > 0));
// No owner: no git at all, or a git that was never connected to an online repo.
const ownerOk = (p, owner) => !owner || (owner === 'work' ? !!p.work : owner === (!p.remote ? 'none' : p.foreign ? 'other' : 'mine'));
const airOk = (p, air) => !air || (onDisk(p).air > 0) === (air === 'with');
// Why a project can't be deleted, the same rules as the engine's. Empty when it can.
const noDelete = p => p.blocked ? 'Unblock it first. A blocked project can’t be deleted.' : p.status !== 'loaded' ? 'Restore it first. An archived project can’t be deleted.'
  : p.error || (p.linked ? `It shares git data with ${nameOf({ path: p.linked })}, so its folder can’t be deleted.` : '');
const ICON = {
  folder: 'M3 6h6l2 2h10v12H3z', archive: 'M4 10v9h16v-9M3 4h18v5H3z|M12 11v6m-3-3 3 3 3-3', restore: 'M4 10v9h16v-9M3 4h18v5H3z|M12 17v-6m-3 3 3-3 3 3',
  clean: 'm5 17 8-8 6 6-7 7H7z|m13 9 4-5 5 5-4 5m-7-1 6 6M4 4v5m-2.5-2.5h5m4-4v3m-1.5-1.5h3', refresh: 'M20 6v5h-5M4 18v-5h5M5 9a7.5 7.5 0 0 1 12-4l3 6M19 15A7.5 7.5 0 0 1 7 19l-3-6',
  warn: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z|M12 7.5v5m0 3h.01', check: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z|m8 12.5 3 3 5-6', clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z|M12 7v5l3 2',
  cancel: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z|m9 9 6 6m0-6-6 6', external: 'M14 4h6v6m0-6-9 9|M11 5H4v15h15v-7', chevron: 'M9 5l7 7-7 7',
  open: 'M3 19V6h6l2 2h8v3|M3 19h16l3-8H6z', lock: 'M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z|M8 11V8a4 4 0 0 1 8 0v3', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6m4-6v6',
  git: 'M8 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z|M8 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0z|M20 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0z|M6 7v10M18 10c0 5-8 3-12 7',
  settings: 'm10 3-.8 2.8-2.2 1.3-2.8-.7-2 3.4 2.1 2v2l-2.1 2 2 3.4 2.8-.7 2.2 1.3.8 2.2h4l.8-2.2 2.2-1.3 2.8.7 2-3.4-2.1-2v-2l2.1-2-2-3.4-2.8.7-2.2-1.3L14 3z|M15 12.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  shield: 'M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z|M9.5 11h5v4h-5z|M10.5 11V9.5a1.5 1.5 0 0 1 3 0V11',
  code: 'm8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16',
  github: 'M9 19c-4 1.3-4-2-6-2.5m12 4.5v-3.2a2.8 2.8 0 0 0-.8-2.2c2.7-.3 5.5-1.3 5.5-6a4.7 4.7 0 0 0-1.3-3.2 4.4 4.4 0 0 0-.1-3.2s-1-.3-3.4 1.3a11.7 11.7 0 0 0-6.2 0C6.3 2.8 5.3 3.1 5.3 3.1a4.4 4.4 0 0 0-.1 3.2A4.7 4.7 0 0 0 3.9 9.5c0 4.6 2.8 5.7 5.5 6a2.8 2.8 0 0 0-.8 2.2V21',
  pc: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z|M3 14h18M7 17h.1', gitempty: 'M3 6h6l2 2h10v12H3z|M7 14h10',
};
const ic = (n, c = '') => `<svg class="ic ${c}" viewBox="0 0 24 24" aria-hidden="true">${ICON[n].split('|').map(d => `<path d="${d}"/>`).join('')}</svg>`;
const wayIcon = { git: 'gitempty', github: 'archive', local: 'pc', clean: 'clean' };
const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };
let listLimit = 40, lastKey = '', poll = 0, sentKey = '', more = null;
let cur = null, view = store('pm.view') === 'list' ? 'list' : 'folder', scannedAt = Date.now();
const unfolded = new Set(), groupIds = new Map(); // unfolded tree folders, and the project ids each folder row stands for
const ago = d => { const n = Math.floor((Date.now() - new Date(d + 'T00:00')) / 864e5); return n < 1 ? 'today' : n < 2 ? 'yesterday' : n < 60 ? `${n} days ago` : n < 730 ? `${Math.floor(n / 30.44)} months ago` : `${Math.floor(n / 365.25)} years ago`; };
const sel = new Set();
// Everything started since the list was last cleared, for the progress window and the status box under the list.
let jobs = [], progressSeen = false, progressOwed = false;
let shownIds = [];
// Messages for the bar at the top. Failed projects are taken from their notes, so closing either one closes both.
const messages = []; // { text, log, ok }
const closed = new Set(); // general problems the user has closed, until the next scan
let listErrors = false;
function notify(text, x = {}) { const old = messages.findIndex(m => m.text === text); if (old >= 0) messages.splice(old, 1); const m = { text, ...x }; messages.push(m); renderNotice();
  if (m.ok) fade(() => messages.includes(m), () => $(`#notice [data-key="${CSS.escape('m:' + text)}"]`)?.closest('.line'), () => { messages.splice(messages.indexOf(m), 1); renderNotice(); }); }
function alerts() {
  const general = [S?.warning, S?.githubError].filter(t => t && !closed.has(t)).map(t => ({ key: 's:' + t, text: t }));
  const failed = [...notes].filter(([, n]) => n.bad).map(([id, n]) => ({ key: 'p:' + id, id, text: `${nameOf(S.projects.find(p => p.id === id) ?? { path: id })}: ${n.text}`, log: n.log, retry: n.retry }));
  return [...general, ...messages.map(m => ({ key: 'm:' + m.text, ...m })), ...failed];
}
function closeAlert(key) {
  const k = key.slice(2);
  if (key[0] === 's') closed.add(k); else if (key[0] === 'p') notes.delete(k); else { const i = messages.findIndex(m => m.text === k); if (i >= 0) messages.splice(i, 1); }
}
// Good news goes away by itself after 30 seconds. While the mouse or keyboard is on it, it stays, and closes 3 seconds after they leave.
// Coming back starts those 3 seconds again. Errors stay until they are closed.
const FADE = 30000, LEAVE = 3000;
function fade(there, el, close) {
  const shown = Date.now(); let used = 0;
  const timer = setInterval(() => {
    if (!there()) return clearInterval(timer); // already closed or replaced
    if (el()?.matches(':hover, :focus-within')) used = Date.now();
    else if (Date.now() - shown >= FADE && Date.now() - used >= LEAVE) { clearInterval(timer); close(); }
  }, 200);
}
function fadeNote(id) {
  const n = notes.get(id); if (!n || n.bad) return;
  fade(() => notes.get(id) === n, () => $(`#detail [data-act="dismiss"][data-id="${CSS.escape(id)}"]`)?.closest('.note'), () => keepPlace(() => { notes.delete(id); render(); }));
}
/** Runs a change of the list without moving the rows the user is looking at. */
function keepPlace(change) { change(); } // render() keeps the scroll position of the list and of the project page
let noticeHtml = '';
function renderNotice() {
  const all = alerts(), bad = all.filter(a => !a.ok), many = bad.length > 1;
  if (!many) listErrors = false;
  const line = a => `<div class="line ${a.ok ? 'ok' : 'bad'}"><span>${esc(a.text)}</span>${a.retry ? `<button data-act="retry" data-id="${esc(a.id)}">Try again</button>` : ''}<button data-act="closeAlert" data-key="${esc(a.key)}" aria-label="Close: ${esc(a.text)}">Close</button>${a.log ? `<details><summary>Show details</summary><pre>${esc(a.log)}</pre></details>` : ''}</div>`;
  const html = (many ? `<div class="line bad"><span><b>${bad.length} errors</b>${listErrors ? '' : `. Latest: ${esc(bad.at(-1).text)}`}</span><button data-act="listErrors" aria-expanded="${listErrors}">${listErrors ? 'Hide list' : 'Show all'}</button><button data-act="closeErrors">Close all</button></div>` : '')
    + (many && !listErrors ? [] : bad).map(line).join('') + all.filter(a => a.ok).map(line).join('');
  if (html === noticeHtml) return; // unchanged, so open details and the focus stay
  noticeHtml = html; $('#notice').innerHTML = html; $('#notice').hidden = !html;
}
function resort() {
  const size = p => onDisk(p).code + onDisk(p).air;
  const by = { size: (a, b) => size(b) - size(a), old: (a, b) => a.used.localeCompare(b.used), recent: (a, b) => b.used.localeCompare(a.used), name: (a, b) => nameOf(a).localeCompare(nameOf(b)) }[$('#sort').value];
  order = [...S.projects].sort(by).map(p => p.id);
  sortedBy = new Map(S.projects.map(p => [p.id, { size: size(p), used: p.used }]));
}
// Folders are sorted too: by everything in them, or by their newest work. Values are kept from the last sort, so folders don't jump either.
function folderSort(under) {
  const total = n => under(n).reduce((s, p) => s + (sortedBy.get(p.id)?.size ?? 0), 0);
  const newest = n => under(n).reduce((m, p) => { const u = sortedBy.get(p.id)?.used ?? ''; return u > m ? u : m; }, '');
  const byName = (a, b) => a.name.localeCompare(b.name);
  const by = { size: (a, b) => total(b) - total(a), old: (a, b) => newest(a).localeCompare(newest(b)), recent: (a, b) => newest(b).localeCompare(newest(a)), name: byName }[$('#sort').value];
  return (a, b) => by(a, b) || byName(a, b);
}

const tips = {
  free: 'Choose how to free space. You can always get the project back.',
  block: 'Freezes this project. Nothing can be removed, archived or restored until you unblock it.',
  commit: 'Commits your changes to the current branch. Nothing is pushed.',
  needsCommit: 'Commit your changes first.',
  unblock: 'Allows actions on this project again. Nothing changes yet.',
  load: 'Puts the whole project back in its folder.',
  rebuild: 'Downloads and installs the packages this project needs, using its usual command.',
};
// What is known right now. getState would wait for the whole scan, and hold up work on projects that are already read.
const latest = () => (api.snapshot ?? api.getState)();
let wasPending = 0; // kept apart from S, which other actions replace between two polls
async function refresh() {
  const was = wasPending;
  S = await latest(); wasPending = S.pending;
  $('#changeRoot').hidden = !api.changeRoot;
  if (was && !S.pending) scannedAt = Date.now();
  clearTimeout(poll); if (S.pending) poll = setTimeout(guard(refresh), 700);
  if (order.length !== S.projects.length || (was && !S.pending)) resort(); render(); }

// Ids are folder paths with slashes and spaces, so they must be quoted. Focus never moves the page.
function focusRow(act, id) { const el = $(`:is(#list, #detail) [data-act="${act}"][data-id="${CSS.escape(id)}"]`); el?.focus({ preventScroll: true }); return !!el; }
const dirOf = p => p.path.split('/').slice(0, -1).join('/');
const sizeOf = p => { const d = onDisk(p); return d.code + d.air; };
const scannedText = () => S?.pending ? `Reading projects: ${S.projects.length - S.pending} of ${S.projects.length}` : (() => { const m = Math.floor((Date.now() - scannedAt) / 6e4); return m < 1 ? 'Last scanned just now' : m < 60 ? `Last scanned ${plural(m, 'minute')} ago` : `Last scanned ${plural(Math.floor(m / 60), 'hour')} ago`; })();
const subOf = p => p.status === 'unloaded' ? (p.place === 'git' ? `Emptied ${date(p.when)}` : `Archived ${date(p.when)}${p.place === 'github' ? ' to GitHub' : ''}`) : `Last used ${ago(p.used)}`;

// An unchanged part is left alone: rebuilding it every poll would swallow a click that is half done.
const paint = (sel, html) => { const el = $(sel); if (el.painted !== html) { el.painted = html; el.innerHTML = html; } };
function render() {
  renderNotice();
  const t = S.projects.map(onDisk).reduce((a, b) => ({ code: a.code + b.code, air: a.air + b.air }), { code: 0, air: 0 });
  const sum = t.code + t.air;
  $('#sample').hidden = !S.sample;
  $('#sample').textContent = 'Preview with sample data. Buttons only simulate what will happen, and no files are touched.';
  $('#root').textContent = S.root ?? '';
  $('#scanned').textContent = scannedText();
  document.body.classList.toggle('empty-start', !S.root);
  if (!S.root) { $('#missingRoot').hidden = !S.missingRoot; $('#missingRoot').textContent = S.missingRoot ? `The folder ${S.missingRoot} can’t be found. If it is on another drive, connect it and restart the program, or choose the folder again.` : ''; return; }
  $('#headline').textContent = `${mb(t.air)} of ${mb(sum)}${S.pending ? ' so far' : ''}`;
  $('#totalbar').innerHTML = `<i class="air" style="width:${sum ? t.air / (sum + freed) * 100 : 0}%"></i>`;
  $('#totalbar').setAttribute('aria-label', `${mb(t.code)} code, ${mb(t.air)} rebuildable`);
  $('#lgCode').innerHTML = `<b>${mb(t.code)}</b> code and git history`;
  const held = S.projects.filter(p => p.blocked).reduce((s, p) => s + onDisk(p).air, 0);
  $('#lgHeld').innerHTML = held ? `<b>${mb(held)}</b> in blocked projects` : '';
  $('#lgFreed').innerHTML = freed ? `<b>${mb(freed)}</b> freed just now` : '';
  const age = $('#age').value, owner = $('#owner').value, git = $('#git').value, air = $('#air').value, base = S.projects.filter(p => p.pending ? !(age || owner || git || air) : ageOk(p, age) && ownerOk(p, owner) && gitOk(p, git) && airOk(p, air));
  // Each option says how many projects it would show.
  const counters = { age: v => S.projects.filter(p => !p.pending && ageOk(p, v)).length, owner: v => S.projects.filter(p => !p.pending && ownerOk(p, v)).length, git: v => S.projects.filter(p => !p.pending && gitOk(p, v)).length, air: v => S.projects.filter(p => !p.pending && airOk(p, v)).length };
  for (const id in counters) for (const o of $('#' + id).options) if (o.value) o.textContent = `${o.dataset.t ??= o.textContent} (${counters[id](o.value)})`;
  const nf = [age, owner, git, air].filter(Boolean).length;
  $('#ftitle').textContent = nf ? `Filters · ${nf}` : 'Filters';
  const old = S.projects.filter(p => p.status === 'loaded' && ageOk(p, '6'));
  $('#stale').hidden = !old.length || age === '6';
  $('#stale').innerHTML = `${ic('clock')}<span><b>${plural(old.length, 'project')}</b> still in ${old.length === 1 ? 'its folder' : 'their folders'}, but not used for over 6 months. Space taken: <b>${mb(old.reduce((s, p) => s + p.code + airOf(p), 0))}</b></span><button data-act="showStale">Show them</button>`;
  $('#filters').innerHTML = Object.entries(filters).map(([k, [label, f]]) => `<button data-filter="${k}" aria-pressed="${k === filter}">${label} ${base.filter(f).length}</button>`).join('');
  const q = $('#search').value.toLowerCase();
  const shown = base.filter(filters[filter][1]).filter(p => p.path.toLowerCase().includes(q)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  $('#reset').hidden = !(q || nf || filter !== 'all');
  shownIds = shown.map(p => p.id);
  const key0 = [filter, q, age, owner, git, air, $('#sort').value, view].join('|'); if (key0 !== lastKey) { listLimit = 40; lastKey = key0; }
  if (!cur || !S.projects.some(p => p.id === cur)) cur = shownIds[0] ?? S.projects[0]?.id ?? null;
  const a = document.activeElement, key = a?.dataset?.act && a.dataset.id ? [a.dataset.act, a.dataset.id] : null, ls = $('#list').scrollTop;
  paint('#list', listHtml(shown, q) || `<div class="empty">${q || nf ? 'No project matches these filters.' : filter === 'unblocked' ? 'Every project is blocked.' : filter === 'unloaded' ? 'Nothing is archived yet.' : filter === 'blocked' ? 'No project is blocked.' : 'No projects found.'}</div>`);
  $('#list').scrollTop = ls;
  for (const g of document.querySelectorAll('#list [data-act="selGroup"]')) { const ids = groupIds.get(g.dataset.key), on = ids.filter(id => sel.has(id)).length; g.checked = on === ids.length; g.indeterminate = on > 0 && on < ids.length; }
  $('#pickcount').textContent = `${plural(shown.length, 'project')}`;
  paint('#detail', detailHtml(S.projects.find(p => p.id === cur)));
  renderSelection(); renderBulk(); renderProgressIfOpen(); watchMore(); wantRead();
  if (key) focusRow(key[0], key[1]);
}
const renderProgressIfOpen = () => { if ($('#prog').open) renderProgress(); };
/** What the ticked projects take, and how much of it could be freed. */
function renderSelection() {
  const k = picked(), ps = k.all.filter(p => p.status === 'loaded'), box = $('#selsum');
  box.hidden = !ps.length; if (!ps.length) return;
  const disk = ps.reduce((s, p) => s + p.code + airOf(p), 0), air = ps.reduce((s, p) => s + airOf(p), 0);
  // The most each project can give back with a way that keeps it restorable.
  const most = ps.filter(p => !p.blocked).reduce((s, p) => s + Math.max(0, ...choices(p).filter(c => !c.why).map(c => c.frees)), 0);
  const blocked = ps.filter(p => p.blocked).length, waiting = S.projects.filter(p => p.pending && sel.has(p.id)).length;
  box.innerHTML = `<h2>${ic('check')}${plural(k.all.length, 'project')} selected</h2>
    <div class="bar thick" role="img" aria-label="${mb(air)} of ${mb(disk)} can be rebuilt"><i class="code" style="width:${disk ? (disk - air) / disk * 100 : 100}%"></i><i class="air" style="width:${disk ? air / disk * 100 : 0}%"></i></div>
    <div class="sfig"><div><b>${mb(disk)}</b><span>on disk now</span></div><div><b>${mb(air)}</b><span>can be rebuilt, your code stays</span></div><div><b>${mb(most)}</b><span>at most, if you archive them or empty their folders</span></div></div>
    ${blocked ? `<p class="dim" style="margin:0">${plural(blocked, 'blocked project')} ${blocked === 1 ? 'is' : 'are'} counted in the first two figures, but not in the last one.</p>` : ''}`;
}
/** The list shows 40 projects at a time and adds more when the end comes into view. */
function watchMore() {
  more?.disconnect(); more = null; const m = $('#more'); if (!m) return;
  more = new IntersectionObserver(es => { if (es[0].isIntersecting) { listLimit += 40; render(); } }, { root: $('#list') }); more.observe(m);
}
/** Clicking a folder reads everything inside it first, even the projects not on screen. */
function readFirst(ids = []) {
  const pend = ids.filter(id => pendingId(id)); if (!pend.length || !api.prioritize) return;
  sentKey = ''; Promise.resolve(api.prioritize(pend)).catch(() => {});
}
/** While projects are still being read, the ones on screen are read first. */
function wantRead() {
  if (!S?.pending || !api.prioritize) return;
  const box = $('#list').getBoundingClientRect(), pend = new Set(S.projects.filter(p => p.pending).map(p => p.id));
  const ids = [cur, ...[...document.querySelectorAll('#list [data-pending]')].filter(r => { const b = r.getBoundingClientRect(); return b.bottom > box.top && b.top < box.bottom; }).map(r => r.dataset.pending)].filter(id => pend.has(id));
  const k = ids.join('|'); if (!k || k === sentKey) return; sentKey = k; Promise.resolve(api.prioritize(ids)).catch(() => {});
}
$('#list').addEventListener('scroll', () => { clearTimeout(wantRead.t); wantRead.t = setTimeout(wantRead, 150); });

function projectRow(p, pad, withDir) {
  const gone = p.status === 'unloaded', b = busy.get(p.id), id = esc(p.id);
  return `<div class="prow ${gone || p.blocked ? 'gone' : ''} ${cur === p.id ? 'cur' : ''}" style="padding-left:${pad}px" ${p.pending ? `data-pending="${id}"` : ''}>
    <input type="checkbox" data-act="sel" data-id="${id}" aria-label="Select ${esc(nameOf(p))}" ${sel.has(p.id) ? 'checked' : ''} ${b || p.pending ? 'disabled' : ''}>
    <button class="pbtn" data-act="show" data-id="${id}" aria-current="${cur === p.id}">${ic(gone ? 'archive' : 'folder', 'pico')}
      <span class="ptxt"><span class="pname"><b>${esc(nameOf(p))}</b>${!gone && p.dirty ? `<svg class="ic pwarn" viewBox="0 0 24 24" role="img" aria-label="Uncommitted changes">${ICON.warn.split('|').map(d => `<path d="${d}"/>`).join('')}</svg>` : ''}${p.blocked ? `<svg class="ic plock" viewBox="0 0 24 24" role="img" aria-label="Blocked">${ICON.lock.split('|').map(d => `<path d="${d}"/>`).join('')}</svg>` : ''}</span>
      <span class="pmeta">${p.pending ? 'Reading…' : b ? esc(b.step) : `${withDir && dirOf(p) ? esc(dirOf(p)) + ' · ' : ''}${esc(subOf(p))}`}</span></span>
      <span class="psize">${p.pending ? '…' : gone ? (p.place === 'git' ? `${mb(p.history ?? 0)} git` : `${mb(p.archive)} archive`) : mb(sizeOf(p))}</span></button></div>`;
}
/** The list on the left: one flat list, or folders inside folders. A folder that holds only one folder is joined with it: clients/acme/. */
function listHtml(shown, q) {
  groupIds.clear();
  if (view === 'list') return shown.slice(0, listLimit).map(p => projectRow(p, 10, true)).join('') + (shown.length > listLimit ? `<div class="empty" id="more">Showing ${listLimit} of ${shown.length}. More appear as you scroll.</div>` : '');
  const root = { kids: new Map(), projs: [] };
  for (const p of shown) { let n = root; for (const part of dirOf(p).split('/').filter(Boolean)) { if (!n.kids.has(part)) n.kids.set(part, { name: part, kids: new Map(), projs: [] }); n = n.kids.get(part); } n.projs.push(p); }
  const under = n => [...n.projs, ...[...n.kids.values()].flatMap(under)];
  // A folder's own projects come first, then its subfolders, each group in the chosen order.
  const bySort = folderSort(under), folders = n => [...n.kids.values()].sort(bySort);
  let html = root.projs.map(p => projectRow(p, 10)).join('');
  const walk = (n, depth, base) => {
    let label = n.name, path = base ? `${base}/${n.name}` : n.name;
    while (!n.projs.length && n.kids.size === 1) { n = [...n.kids.values()][0]; label += '/' + n.name; path += '/' + n.name; }
    const all = under(n), open = q || unfolded.has(path), pad = 10 + depth * 18, wait = all.filter(p => p.pending).length;
    groupIds.set(path, all.map(p => p.id));
    html += `<div class="ghead" style="padding-left:${pad}px"><input type="checkbox" data-act="selGroup" data-key="${esc(path)}" aria-label="Select all in ${esc(label)}" ${wait ? `disabled title="Still reading ${plural(wait, 'project')} in this folder"` : ''}>
      <button class="gbtn" data-act="fold" data-key="${esc(path)}" aria-expanded="${!!open}">${ic('chevron', 'chev')}${ic('folder', 'pico')}<b>${esc(label)}/</b><span class="gn">${plural(all.length, 'project')}${wait ? ` · reading ${wait}` : ''}</span></button>
      <span class="psize" ${wait ? `title="Still reading ${plural(wait, 'project')} in this folder"` : ''}>${wait ? '…' : mb(all.reduce((s, p) => s + sizeOf(p), 0))}</span></div>`;
    if (open) { html += n.projs.map(p => projectRow(p, pad + 22)).join(''); for (const k of folders(n)) walk(k, depth + 1, path); }
  };
  for (const k of folders(root)) walk(k, 0, '');
  return html;
}

function detailHtml(p) {
  if (!p) return `<div class="card empty">Select a project to see what takes its space.</div>`;
  if (p.pending) return `<div class="dhead">${ic('folder', 'bigic')}<div><h2 class="dname">${esc(nameOf(p))}</h2><div class="dpath">${esc(S.root)}\\${esc(p.path.replaceAll('/', '\\'))}</div></div></div><div class="card"><div class="srow"><b>Reading this project…</b></div><p class="dim" style="margin:0">Its size, git state and rebuildable files appear in a moment. It is read first, because you are looking at it.</p></div>`;
  const b = busy.get(p.id), n = notes.get(p.id), gone = p.status === 'unloaded', air = airOf(p), size = p.code + air;
  const btn = (act, label, cls = '', icon = '', more = '') => `<button class="${cls}" data-act="${act}" data-id="${esc(p.id)}"${tips[act] ? ` data-tip="${tips[act]}" aria-description="${tips[act]}"` : ''} ${more}>${icon ? ic(icon) : ''}${label}</button>`;
  const chip = (cls, icon, text) => `<span class="chip t ${cls}">${ic(icon, '')}${text}</span>`;
  const warnings = gone ? [] : unsaved(p);
  const chips = [
    `<span class="chip">${ic('clock')}${esc(gone ? subOf(p) : `Last used ${ago(p.used)}`)}</span>`,
    ...warnings.map(w => chip('ask', 'warn', esc(w))),
    p.work && !gone && chip('work', 'shield', 'No GitHub upload'), !p.git && chip('plain', 'git', 'No git'), p.foreign && chip('plain', 'git', 'Not your git'), p.blocked && chip('plain', 'lock', 'Blocked'),
    p.error && chip('ask', 'warn', esc(p.error)),
  ].filter(Boolean).join('');
  const head = `<div class="dhead">${ic('folder', 'bigic')}<div><h2 class="dname">${esc(nameOf(p))}</h2><div class="dpath">${esc(S.root)}\\${esc(p.path.replaceAll('/', '\\'))}</div></div></div><div class="chips">${chips}</div>`;
  const about = p.description || p.tech?.length ? `<dl class="card about">${p.description ? `<dt>Description:</dt><dd>${esc(p.description)}</dd>` : ''}${p.tech?.length ? `<dt>Technologies:</dt><dd class="chips">${p.tech.map(t => `<span class="chip">${esc(t)}</span>`).join('')}</dd>` : ''}</dl>` : '';
  const cs = gone ? [] : choices(p), canFree = !p.blocked && cs.some(c => !c.why), freed = cs.find(c => c.best)?.frees ?? air;
  // With uncommitted files the button stays, turned off, and says why.
  const archiveOp = cs.find(c => ['github', 'local'].includes(c.op) && (!c.why || c.why === tips.needsCommit))?.op;
  const acts = b ? (b.waiting ? btn('cancel', 'Cancel') : b.op === 'rebuild' ? btn('stop', 'Stop') : '')
    : gone ? (p.blocked ? '<span class="chip">Unblock it to restore it.</span>' : btn('load', 'Restore', 'main big', 'restore'))
    : p.blocked ? `<span class="chip">${ic('lock')}Blocked. Unblock it before you change it.</span>`
    : [p.git && p.dirty && !p.error ? btn('commit', 'Commit all changes', 'big', 'git') : '',
      canRebuild(p) && !n?.cmd ? btn('rebuild', 'Rebuild packages', 'big', 'refresh') : '',
      canFree ? btn('free', `Review and free up ${mb(freed)}`, 'main big', 'clean') : '',
      canFree && archiveOp ? btn('archive', 'Archive project', 'big', 'archive', p.dirty ? `disabled data-tip="${tips.needsCommit}" aria-description="${tips.needsCommit}"` : '') : '',
      canFree && archiveOp && p.dirty ? `<span class="chip t ask">${ic('warn')}Commit your changes before archiving</span>` : ''].join('');
  const progress = b && !b.waiting ? `<div class="meta">${esc(b.step)}…</div><div class="prog"><i style="width:${b.at * 100}%"></i></div>` : b ? `<div class="meta">${esc(b.step)}</div>` : '';
  const note = n ? `<div class="note ${n.bad ? 'bad' : ''}"><span>${esc(n.text)} ${n.cmd ? `<code>${esc(n.cmd)}</code>` : ''}</span>${n.cmd && canRebuild(p) && !b ? btn('rebuild', 'Rebuild packages', 'main') : ''}${n.cmd ? btn('copy', 'Copy command') : ''}${n.retry ? btn('retry', 'Try again') : ''}${btn('dismiss', 'Dismiss')}${n.log ? `<details><summary>Show what the command said</summary><pre>${esc(n.log)}</pre></details>` : ''}</div>` : '';
  const ul = a => `<ul>${a.map(x => `<li>${x}</li>`).join('')}</ul>`;
  const card = gone
    ? `<div class="card"><div class="srow"><b>${p.place === 'git' ? `${mb(p.history ?? 0)} git history` : `${mb(p.archive)} archive`}</b><span>${esc(subOf(p))}</span></div><p class="dim" style="margin:0">${p.place === 'git' ? `It comes back from ${esc(p.from ?? 'its git history')}, with no download.` : p.place === 'github' ? `Stored on GitHub, in ${esc(p.repo)}.` : 'Stored on this PC.'} ${p.blocked ? 'Unblock it to restore it.' : 'You can also double-click restore.cmd in its folder.'}</p></div>`
    : `<div class="card"><div class="srow"><b>${mb(size)} on disk</b><span>${mb(air)} can be rebuilt</span></div>
      <div class="bar thick" role="img" aria-label="${mb(p.code)} code, ${mb(air)} rebuildable"><i class="code" style="width:max(4px,${size ? p.code / size * 100 : 100}%)"></i><i class="air" style="width:${size ? air / size * 100 : 0}%"></i></div>
      <div class="leg2"><span><i class="k code"></i><b>${mb(p.code)}</b> code and git history</span><span><i class="k air"></i><b>${mb(air)}</b> can be rebuilt</span></div></div>`;
  const cols = gone ? '' : `<div class="card cols">
    <div><h3>${ic('check')}Can be rebuilt</h3>${p.air.length ? ul(groups(p)) : 'Nothing left to remove'}${p.orphans?.length ? `<p class="dim">Not counted: ${p.orphans.map(([f, m]) => `${esc(f)} (${mb(m)})`).join(', ')}. There is no package.json next to it, so it could not be installed again.</p>` : ''}</div>
    <div><h3>${ic('git')}Git</h3>${p.git ? `<div>${esc(unsaved(p).join(', ') || 'Everything is saved in git')}</div><div class="dim">${esc(p.remote || 'No online copy')}</div>${p.foreign ? `<p>${btn('mine', 'Add to my git accounts')}</p>` : ''}` : 'Not a git project'}</div>
    <div><h3>${ic('settings')}Settings and key files</h3>${p.secrets.length ? ul(few(p.secrets).map(esc)) : 'None found'}</div></div>`;
  const row = (icon, title, text, button) => `<div class="arow"><div>${ic(icon, 'lead')}<div><b>${title}</b><div class="dim">${text}</div></div></div>${button}</div>`;
  const editor = !gone && S.editors?.find(e => e.id === S.settings.editor)?.name, why = noDelete(p);
  const rows = [
    editor ? row('code', `Open the project in ${esc(editor)}`, 'You can pick another editor in Settings.', btn('openEditor', `Open in ${esc(editor)}`, '', 'code')) : '',
    row('open', 'Open the folder in Explorer', 'Look at the files before you free any space.', btn('openProject', 'Show in Explorer', '', 'external')),
    /^github\.com\//i.test(p.remote) && !gone ? row('github', 'View the repository on GitHub', esc(p.remote), btn('openRemote', 'View on GitHub', '', 'external')) : '',
    gone && p.place === 'github' ? row('github', 'View the archive on GitHub', `In ${esc(p.repo)}, under Releases`, btn('openArchive', 'View on GitHub', '', 'external')) : '',
    !b ? row('shield', p.blocked ? 'This project is blocked' : 'Block this project', 'A blocked project can’t be changed, archived or restored.', btn(p.blocked ? 'unblock' : 'block', p.blocked ? 'Unblock' : 'Block', '', 'lock')) : '',
    !gone && !b ? row('github', 'Upload to my GitHub', (p.work ? 'Turned off: this project is never uploaded. ' : 'Allowed when you archive to GitHub. ') + (p.linked ? `Its folder can’t be emptied, because it shares its git data with ${esc(p.linked)}.` : ''), btn('work', p.work ? 'Allow upload to my GitHub' : 'Never upload to my GitHub')) : '',
    !b ? row('trash', 'Delete this project', esc(why || 'Removes the folder from this PC for good. You confirm by typing its name.'), btn('delete', 'Delete', 'del', 'trash', why ? 'aria-disabled="true"' : '')) : '',
  ].join('');
  return `${head}${about}${card}<div class="actions">${acts}</div>${progress}${note}${cols}<div class="rows">${rows}</div>`;
}

function dialog(html, onSubmit, setup) {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog">${html}</form>`;
  const f = d.querySelector('form');
  f.onsubmit = e => { e.preventDefault(); d.close(); guard(onSubmit)(f); };
  f.querySelector('[data-close]').onclick = () => d.close();
  setup?.(f); d.showModal();
}
const foot = (label, icon = 'check') => `<div class="foot"><button type="button" data-close>${ic('cancel')}Cancel</button><button class="main" type="submit">${ic(icon)}<span>${label}</span></button></div>`;

function repoFields() {
  const saved = S.settings.repo, usable = S.repos.some(r => r.name === saved) && saved,
    // An archive repo made earlier is offered again, instead of suggesting to create a second one with the same name.
    has = usable || (!saved && S.repos.find(r => r.name === 'projects-archive' && !r.public)?.name), opts = S.repos.map(r => `<option value="${esc(r.name)}" ${r.name === has ? 'selected' : ''}>${esc(r.name)} (${r.public ? 'public' : 'private'})</option>`).join('');
  return `<fieldset><legend>GitHub repo for the archive${S.user ? `, in the account ${esc(S.user)}` : ''}</legend>
    ${saved && !usable ? `<p class="warn ask">Your default repo, ${esc(saved)}, is not available on GitHub any more. Choose another one.</p>` : ''}
    ${has ? `<p data-default>The archive goes to <b>${esc(has)}</b> (${S.repos.find(r => r.name === has).public ? 'public' : 'private'})${usable ? ', your default repo' : ''}.<br><button type="button" class="link" data-openrepo>Open this repo on GitHub</button> <button type="button" class="link" data-other>Choose another repo</button> <span class="dim" data-repomsg></span></p>` : ''}
    <div data-choose ${has ? 'hidden' : ''}>
    <label class="check"><input type="radio" name="mode" value="new" ${has ? '' : 'checked'}><span>Create a new repo</span></label>
    <div data-new><label class="field">Repo name<input type="text" name="newName" value="projects-archive" autocomplete="off" spellcheck="false"></label>
      <label class="check"><input type="radio" name="vis" value="private" checked><span>Private, only you can see it</span></label>
      <label class="check"><input type="radio" name="vis" value="public"><span>Public, anyone can see it</span></label></div>
    <label class="check"><input type="radio" name="mode" value="pick" ${has ? 'checked' : ''} ${S.repos.length ? '' : 'disabled'}><span>Use an existing repo</span></label>
    <div data-pick><label class="field">Repo<select name="pick">${opts}</select></label></div>
    ${usable ? '<label class="check"><input type="checkbox" name="makeDefault"><span>Make this my default repo</span></label>' : '<p class="dim">This becomes your default repo. You can change it in Settings.</p>'}</div>
    <p class="dim">On GitHub, archives are under Releases on the repo’s page, not in its list of files.</p>
    <div data-err class="warn bad" hidden><span></span> <button type="button" data-userepo hidden>Use it</button></div>
    <div data-public class="warn bad" hidden><b>Anyone will be able to download this archive.</b> That includes all code and the full git history.
      <label class="check"><input type="checkbox" name="okPublic"><span>I want to store this publicly</span></label></div></fieldset>`;
}
function readRepo(f) {
  if (f.mode.value === 'pick') return S.repos.find(r => r.name === f.pick.value);
  return { name: f.newName.value.trim(), public: f.vis.value === 'public', create: true };
}
function wireRepo(f, extra = () => true) {
  const upd = () => {
    const r = readRepo(f), isNew = f.mode.value === 'new';
    f.querySelector('[data-new]').hidden = !isNew; f.querySelector('[data-pick]').hidden = isNew;
    f.querySelector('[data-public]').hidden = !r.public;
    const same = isNew && S.repos.find(x => x.name.toLowerCase() === r.name.toLowerCase());
    const err = isNew && (!/^[\w.-]{1,100}$/.test(r.name) ? 'Use only letters, numbers, dots, dashes and underscores.' : same ? `You already have a ${same.public ? 'public' : 'private'} repo named ${same.name}.` : '');
    const e = f.querySelector('[data-err]'); e.hidden = !err; e.querySelector('span').textContent = err || ''; e.querySelector('button').hidden = !same;
    f.querySelector('[type=submit]').disabled = !!err || (r.public && !f.okPublic.checked) || !extra(r);
  };
  f.querySelector('[data-userepo]').onclick = () => { const n = f.newName.value.trim().toLowerCase(); f.pick.value = S.repos.find(x => x.name.toLowerCase() === n).name; f.mode.value = 'pick'; f.dispatchEvent(new Event('input')); f.pick.focus(); };
  if (f.querySelector('[data-default]')) f.querySelector('[data-other]').onclick = () => { f.querySelector('[data-default]').hidden = true; f.querySelector('[data-choose]').hidden = false; f.pick.focus(); };
  if (f.querySelector('[data-default]')) f.querySelector('[data-openrepo]').onclick = async () => { const m = f.querySelector('[data-repomsg]'); m.textContent = ''; try { m.textContent = await api.openRepo(f.pick.value) || ''; } catch (e) { m.textContent = e.message; } };
  f.addEventListener('input', upd); upd();
}

// The ways to free space. `why` explains an unavailable one, `best` marks the suggestion.
function choices(p) {
  const all = p.code + airOf(p), linked = p.linked && `It shares git data with ${nameOf({ path: p.linked })}.`;
  // Cleaning keeps the files, so only the other ways wait for a commit.
  const dirty = p.dirty && tips.needsCommit;
  const list = [
    { op: 'git', label: 'Empty the folder, keep its git history', text: 'Switches the project to an empty branch. Restore switches it back, with no download.', frees: all - (p.history ?? 0),
      why: linked || (!p.git ? 'This project has no git.' : p.gitWhy) || dirty },
    { op: 'github', label: 'Archive to GitHub', text: 'Packs everything into one file in an archive repo you choose.', frees: all,
      why: linked || (p.work && 'It is marked “No GitHub upload”.') || dirty },
    { op: 'local', label: 'Archive on this PC', text: 'Packs everything into one small file on this disk.', frees: airOf(p) + p.code * .4, about: true, why: linked || dirty },
    { op: 'clean', label: 'Remove rebuildable files only', text: 'Your code stays in the folder, ready to open.', frees: airOf(p), why: !p.air.length && 'There are none left.' },
  ];
  const best = list.find(c => !c.why);
  if (best) best.best = true;
  return list;
}

function effects(p, op) {
  if (op === 'delete') {
    const lost = [...unsaved(p), ...few(p.secrets).map(esc)];
    return `<div class="warn bad"><b>${p.remote ? 'This can’t be undone.' : 'This can’t be undone, and there is no online copy.'}</b><ul>
      <li>The whole folder is deleted, ${mb(p.code + airOf(p))}. It does not go to the Recycle Bin</li>
      ${lost.length ? `<li>Lost for good, because it is only here: ${lost.join(', ')}</li>` : ''}
      ${p.remote ? `<li>The online copy in ${esc(p.remote)} is not touched</li>` : ''}</ul></div>`;
  }
  const li = [], store = esc(S.settings.store), air = groups(p).join(', ');
  if (op === 'git') {
    const extra = few(p.secrets).map(esc);
    li.push(`Stays in the folder: its git history${p.history ? `, ${mb(p.history)}` : ''}, on a new empty branch with a note that names your current branch`);
    if (extra.length) li.push(`Saved in <code>${store}\\extras</code>, because git doesn’t have it: ${extra.join(', ')}. Restore puts it back`);
    li.push('Nothing is committed to your own branches or pushed');
  }
  if (op === 'github') {
    li.push(`Uploaded: ${mb(p.code)} of code and git history`);
    if (p.secrets.length) li.push(`Kept only on this PC: ${few(p.secrets).map(esc).join(', ')}, in <code>${store}\\secrets</code>`);
  }
  if (op === 'local') li.push(`Saved in <code>${store}\\archives</code>. This copy exists only on this disk`);
  if (air) li.push(`Deleted: ${air}. ${p.rebuild ? `To rebuild, run <code>${esc(p.rebuild)}</code>` : 'They come back the next time you build'}`);
  return `<h3>What happens</h3><ul>${li.map(x => `<li>${x}</li>`).join('')}</ul>`
    + (op === 'clean' ? '' : '<p class="dim">Nothing is deleted until the saved copy has been checked.</p>');
}

function freeDialog(p, chosen) {
  const list = choices(p), leaked = p.leaked;
  dialog(`<h2 id="dlgTitle">${ic('clean')}Free up space: ${esc(nameOf(p))}</h2>
    <div class="ways" role="radiogroup" aria-label="How to free space">${list.map(c => `<label class="way ${c.why ? 'off' : ''}" ${c.why === tips.needsCommit ? `title="${tips.needsCommit}"` : ''}>
      <input type="radio" name="op" value="${c.op}" ${c.why ? 'disabled' : ''} ${(chosen ? c.op === chosen : c.best && !ownChoice(p)) && !c.why ? 'checked' : ''}>${ic(wayIcon[c.op])}
      <span><b>${c.label}</b>${c.best ? ' <span class="tag best">Suggested</span>' : ''}<br><span class="dim">${esc(c.why ? 'Not available. ' + c.why : c.text)}</span></span>
      ${c.why ? '' : `<span class="size">${c.about ? 'about ' : ''}${mb(c.frees)}</span>`}</label>`).join('')}</div>
    <div data-gh>${repoFields()}
    ${leaked ? `<div class="warn ask"><b>A key file is already in the git history:</b> ${few(leaked).map(esc).join(', ')}. It would be uploaded with the history, so a public repo can’t be used.
      <label class="check"><input type="checkbox" name="okLeak"><span>Upload it anyway to a private repo</span></label></div>` : ''}</div>
    ${p.dirty ? `<div class="warn ask"><b>Not in git yet: ${plural(p.dirty, 'uncommitted file')}.</b> Commit them to empty or archive this project. Removing rebuildable files works without a commit.
      ${p.changes?.length ? `<details><summary>Show uncommitted files</summary><ul>${p.changes.map(c => `<li>${esc(c)}</li>`).join('')}${p.dirty > p.changes.length ? `<li>and ${p.dirty - p.changes.length} more</li>` : ''}</ul></details>` : ''}
      ${p.git ? '<button type="button" data-commit>Commit all changes</button>' : ''} <button type="button" data-check>Check again</button></div>` : ''}
    <div data-effects></div>${foot('Free up space', 'clean')}`,
    f => run(p.id, f.op.value, f.op.value === 'github' ? { repo: readRepo(f), makeDefault: f.makeDefault?.checked, okLeak: f.okLeak?.checked } : {}),
    f => {
      const submit = f.querySelector('[type=submit]');
      wireRepo(f, r => !leaked || (!r.public && f.okLeak.checked));
      const upd = () => {
        const c = list.find(x => x.op === f.op.value);
        f.querySelector('[data-gh]').hidden = c?.op !== 'github';
        f.querySelector('[data-effects]').innerHTML = c ? effects(p, c.op) : '';
        const label = submit.querySelector('span'); label.textContent = c ? `Free ${c.about ? 'about ' : ''}${mb(c.frees)}` : 'Choose an option';
        if (c?.op !== 'github') submit.disabled = !c;
      };
      const commit = f.querySelector('[data-commit]');
      if (commit) commit.onclick = () => { $('#dlg').close(); commitDialog(p); };
      const again = f.querySelector('[data-check]');
      if (again) again.onclick = guard(async () => { again.disabled = true; again.textContent = 'Checking…'; try { await api.check(p.id); await refresh(); } finally { $('#dlg').close(); } freeDialog(S.projects.find(x => x.id === p.id)); });
      f.addEventListener('input', upd); upd(); // runs after wireRepo's listener, which only knows the GitHub rules
    });
}

function deleteDialog(p) {
  dialog(`<h2 id="dlgTitle">${ic('trash')}Delete ${esc(nameOf(p))}</h2>${effects(p, 'delete')}
    <p class="dim">Only want the space back? Cancel and free up space instead, which keeps a way to restore the project.</p>
    <label class="field">To confirm, type the project name: <b>${esc(nameOf(p))}</b><input type="text" name="confirmDelete" autocomplete="off" spellcheck="false"></label>${foot(`Delete for good, free ${mb(p.code + airOf(p))}`, 'trash')}`,
    f => run(p.id, 'delete', { confirmDelete: f.confirmDelete.value.trim() }),
    f => {
      const submit = f.querySelector('[type=submit]'), upd = () => { submit.disabled = f.confirmDelete.value.trim() !== nameOf(p); };
      submit.classList.add('danger'); f.addEventListener('input', upd); upd();
    });
}

// Same choices for several projects. Lists exactly what happens to each one before anything starts.
function manyDialog(ps) {
  const names = { git: 'empty the folder, keep its git history', github: 'archive to GitHub', local: 'archive on this PC', clean: 'remove rebuildable files' };
  const plan = way => ps.map(p => {
    const c = way === 'best' ? choices(p).find(x => x.best) : choices(p).find(x => x.op === way);
    const why = way === 'best' && ownChoice(p) ? (p.work ? 'It is never uploaded to your GitHub, so choose for it yourself.' : 'It has no git, so choose for it yourself.')
      // With uncommitted files or shared git data, and nothing to remove, there is no way at all.
      : !c ? (p.dirty ? tips.needsCommit : 'No way to free space keeps it restorable.')
      : c.op === 'github' && p.leaked ? 'It has a key file in its git history. Archive it on its own.' : c.why;
    return { p, c, why };
  });
  const ways = [['best', 'Suggested option for each project', 'Keeps the git history where possible, otherwise makes an archive.'], ['git', 'Empty the folders, keep their git history', 'Switches the projects to an empty branch. Restore switches them back.'],
    ['github', 'Archive to GitHub', 'One archive file per project, in a repo you choose.'], ['local', 'Archive on this PC', 'One small file per project on this disk.'], ['clean', 'Remove rebuildable files only', 'Your code stays in the folders, ready to open.']]
    .map(([op, label, text]) => { const all = plan(op), go = all.filter(x => !x.why); return { op, label, text, go, skip: all.filter(x => x.why), frees: go.reduce((a, x) => a + x.c.frees, 0) }; });
  dialog(`<h2 id="dlgTitle">${ic('clean')}Free up space in ${plural(ps.length, 'project')}</h2>
    <div class="ways" role="radiogroup" aria-label="How to free space">${ways.map(w => `<label class="way ${w.go.length ? '' : 'off'}" ${!w.go.length && w.skip.some(x => x.why === tips.needsCommit) ? `title="${tips.needsCommit}"` : ''}><input type="radio" name="op" value="${w.op}" ${w.go.length ? '' : 'disabled'}>${ic({ best: 'clean', git: 'gitempty', github: 'archive', local: 'pc', clean: 'clean' }[w.op])}
      <span><b>${w.label}</b><br><span class="dim">${w.go.length ? w.text : 'Not available for any of these projects.'}${w.go.length && w.skip.length ? ` Works for ${w.go.length} of ${ps.length}.` : ''}</span></span>
      ${w.go.length ? `<span class="size">${mb(w.frees)}</span>` : ''}</label>`).join('')}</div>
    <div data-gh>${repoFields()}</div>
    <div data-effects></div>${foot('', 'clean')}`,
    f => { const w = ways.find(x => x.op === f.op.value), repo = readRepo(f); runMany(w.go.map(x => [x.p.id, x.c.op, x.c.op === 'github' ? { repo, makeDefault: f.makeDefault?.checked } : {}])); },
    f => {
      const submit = f.querySelector('[type=submit]');
      const nothing = ways.some(w => w.go.length) ? '' : `<h3>Nothing can be freed here</h3><ul>${ps.map(p => `<li><b>${esc(nameOf(p))}</b>: ${p.dirty ? `${tips.needsCommit} There are no rebuildable files to remove.` : 'No way to free space works for it together with others. Open its page.'}</li>`).join('')}</ul>`;
      wireRepo(f);
      const upd = () => {
        const w = ways.find(x => x.op === f.op.value), has = op => w?.go.some(x => x.c.op === op), gh = has('github');
        f.querySelector('[data-gh]').hidden = !gh;
        f.querySelector('[data-effects]').innerHTML = !w ? nothing : `<h3>What happens</h3><ul>${w.go.map(x => `<li><b>${esc(nameOf(x.p))}</b>: ${names[x.c.op]}, ${mb(x.c.frees)}</li>`).join('')}</ul>`
          + (w.skip.length ? `<h3>Skipped</h3><ul>${w.skip.map(x => `<li><b>${esc(nameOf(x.p))}</b>: ${esc(x.why)}</li>`).join('')}</ul>` : '')
          + (has('git') ? '<p>Anything git doesn’t have, such as ignored files and key files, is saved in the local store.</p>' : '')
          + (gh ? '<p>Key files are not uploaded to GitHub. They stay on this PC.</p>' : '')
          + '<p class="dim">Projects are processed one at a time. If one fails, it is left unchanged and the others continue.</p>';
        submit.querySelector('span').textContent = w ? `Free ${mb(w.frees)} in ${plural(w.go.length, 'project')}` : 'Choose an option';
        if (!gh) submit.disabled = !w;
      };
      f.addEventListener('input', upd); upd();
    });
}

const canCommit = p => p.status === 'loaded' && !p.blocked && !p.error && p.git && p.dirty > 0;
/** `many` walks through several projects one by one: { at, total, skip(), done(message) }. Closing the dialog stops the walk. */
function commitDialog(p, many) {
  const list = p.changes ?? [];
  dialog(`<h2 id="dlgTitle">${ic('git')}Commit all changes: ${esc(nameOf(p))}</h2>
    ${many ? `<p class="dim">Project ${many.at + 1} of ${many.total}. Cancel stops here; commits already made stay.</p>` : ''}
    <details open><summary>${plural(p.dirty, 'uncommitted file')}</summary><ul>${list.map(c => `<li>${esc(c)}</li>`).join('')}${p.dirty > list.length ? `<li>and ${p.dirty - list.length} more</li>` : ''}</ul></details>
    <label class="field">Commit message<input type="text" name="message" required autocomplete="off" value="Save work in progress"></label>
    <p class="dim">Committed to the current branch. Nothing is pushed, and git hooks don’t run. Key and .env files that git doesn’t ignore are left out, as are rebuildable folders and other git folders inside.</p>${many ? '<button type="button" data-skip>Skip this project</button>' : ''}${foot('Commit', 'git')}`,
    f => many ? many.done(f.message.value) : run(p.id, 'commit', { message: f.message.value }),
    f => { if (many) f.querySelector('[data-skip]').onclick = () => { $('#dlg').close(); many.skip(); }; });
}
/** Asks about each project in turn and commits it as soon as it is confirmed. */
function commitMany(ps, at = 0) {
  const p = ps[at]; if (!p) return;
  commitDialog(p, { at, total: ps.length,
    skip: () => commitMany(ps, at + 1),
    // The next dialog opens first, so the progress window waits until the walk is over.
    done: message => { commitMany(ps, at + 1); runMany([[p.id, 'commit', { message }]]); } });
}

const lines = el => el.value.split('\n').map(x => x.trim()).filter(Boolean);
const gitAccount = x => x.replace(/^\w+:\/\//, '').replace(/^[^@/]*@/, '').replace(/\/+$/, '');
function settingsDialog() {
  const s = S.settings;
  dialog(`<h2 id="dlgTitle">${ic('settings')}Settings</h2>
    ${S.editors?.length ? `<label class="field">Open projects in<select name="editor">${S.editors.map(e => `<option value="${e.id}" ${e.id === s.editor ? 'selected' : ''}>${esc(e.name)}${e.id === 'vscode' ? ' (suggested)' : ''}</option>`).join('')}</select></label>
    <p class="dim">Editors found on this PC.</p>` : '<p class="dim">No editor, such as VS Code, was found on this PC.</p>'}
    <label class="field">Default GitHub repo for archives<select name="repo"><option value="">Ask next time I archive</option>${S.repos.filter(r => !r.public || r.name === s.repo).map(r => `<option ${r.name === s.repo ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
    <p class="dim">Repos from your GitHub account${S.user ? `, ${esc(S.user)}` : ''}. Public repos can be chosen only when you free up space, where the warning is shown.</p>
    <label class="field">Local store folder<input type="text" name="store" required value="${esc(s.store)}"></label>
    <p class="dim">Holds key files and archives kept on this PC. They exist only on this disk, so back this folder up.</p>
    <button type="button" data-open>${ic('open')}Open folder</button> <span data-msg class="dim" role="status"></span>
    <label class="field">My git accounts, one per line<textarea name="mine" rows="3" spellcheck="false" placeholder="github.com/your-name">${esc(s.myGits.join('\n'))}</textarea></label>
    <p class="dim">Any host works, for example <code>dev.azure.com/my-company</code>. Projects from other gits start blocked until you unblock them.</p>
    <label class="field">Folders never uploaded to my GitHub, one per line<textarea name="work" rows="3">${esc(s.workPaths.join('\n'))}</textarea></label>
    <p class="dim">For company or client code. Projects here with no online git also start blocked.</p>${foot('Save settings')}`,
    async f => { await api.saveSettings({ editor: f.editor?.value, repo: f.repo.value || null, store: f.store.value.trim(), workPaths: lines(f.work), myGits: lines(f.mine).map(gitAccount) }); await refresh(); say('Settings saved'); },
    f => { f.querySelector('[data-open]').onclick = async () => { f.querySelector('[data-msg]').textContent = await api.openStore() || ''; }; });
}
function addDialog() {
  dialog(`<h2 id="dlgTitle">${ic('folder')}Add a folder</h2><p>Use this for a project the scan did not find.</p>
    <label class="field">Folder path<input type="text" name="path" required placeholder="D:\\Work\\test\\vite uni"></label>${foot('Add folder')}`,
    async f => { await api.addFolder(f.path.value.trim()); await refresh(); say('Folder added'); });
}

const say = t => { $('#live').textContent = t; };
// One project at a time: archiving is heavy on the disk. A waiting job can still be cancelled.
const opNames = { clean: 'Remove rebuildable files', git: 'Empty folder, keep git history', github: 'Archive to GitHub', local: 'Archive on this PC', delete: 'Delete', load: 'Restore', rebuild: 'Rebuild packages', commit: 'Commit' };
const active = j => j.status === 'waiting' || j.status === 'running';
let queue = Promise.resolve();
function run(id, op, opts) {
  // A finished list that was already looked at makes room for the new work.
  if (progressSeen && !jobs.some(active)) jobs = [];
  progressSeen = false;
  const job = { id, op, name: nameOf(S.projects.find(p => p.id === id) ?? { path: id }), status: 'waiting', waiting: true, step: 'Waiting for its turn', at: 0 };
  jobs = [...jobs.filter(j => j.id !== id || active(j)), job];
  notes.delete(id); busy.set(id, job); render(); showProgress();
  return queue = queue.then(() => busy.get(id) === job ? work(job, opts) : null);
}
async function work(job, opts) {
  const { id, op } = job;
  const p = S.projects.find(x => x.id === id), before = onDisk(p);
  let result = { ok: false, freed: 0 };
  Object.assign(job, { status: 'running', waiting: false, step: 'Starting' }); render();
  try {
    const r = await api.run(id, op, opts, (step, at) => { Object.assign(job, { step, at }); render(); });
    S = await latest();
    const left = S.projects.find(x => x.id === id), after = left ? onDisk(left) : { code: 0, air: 0 }, diff = before.code + before.air - after.code - after.air;
    if (op !== 'commit') freed = Math.max(0, freed + diff);
    result = { ok: true, freed: op === 'commit' ? 0 : diff };
    if (op === 'commit') notes.set(id, { text: r.left.length ? `Committed. Left out, so the project still counts as uncommitted: ${few(r.left).join(', ')}. Add them to .gitignore or commit them yourself.` : 'Committed. Nothing was pushed.' });
    else if (op === 'delete') { notes.delete(id); notify(`${job.name} was deleted, ${mb(diff)} freed.`, { ok: true }); }
    else if (op === 'load') notes.set(id, left.packagesMissing && r.rebuild ? { text: 'Restored. Its packages are not installed yet. Command:', cmd: r.rebuild } : { text: 'Restored. The project is back in its folder.' });
    else if (op === 'rebuild') notes.set(id, { text: `Packages rebuilt, using ${mb(-diff)}. The project is ready to work on.` });
    else if (op === 'clean') notes.set(id, { text: `Rebuildable files removed, ${mb(diff)} freed.${r.rebuild ? ' To get them back:' : ''}`, cmd: r.rebuild });
    else notes.set(id, { text: op === 'github' ? `Uploaded to ${left.repo} on GitHub and checked, ${mb(diff)} freed.` : `${op === 'git' ? 'Folder emptied' : 'Archived'}, ${mb(diff)} freed.` });
    if (op === 'load' && r.cleaned) notes.get(id).text = notes.get(id).text.replace('Restored.', 'Restored, and its archive was removed from GitHub.');
    if (op === 'load' && r.left) notify(`${job.name} is restored, but its archive could not be removed from GitHub: ${r.left} It is tried again at the next scan.`);
    const n = notes.get(id);
    Object.assign(job, { status: 'done', freed: result.freed, step: n ? `${n.text}${n.cmd ? ' ' + n.cmd : ''}` : `Deleted, ${mb(diff)} freed.` });
  } catch (e) {
    if (op === 'github') S = await latest().catch(() => S);
    notes.set(id, { bad: true, text: e.message, log: e.log, retry: [op, opts] });
    Object.assign(job, { status: 'failed', step: e.message, log: e.log });
  }
  busy.delete(id); render(); fadeNote(id); if (notes.has(id)) say(`${job.name}: ${notes.get(id).text}`);
  return result;
}
async function runMany(list) {
  sel.clear();
  await Promise.all(list.map(([id, op, opts]) => run(id, op, opts)));
  if (!jobs.some(active)) say(summary().text);
}
function cancel(id) {
  const job = busy.get(id); if (!job?.waiting) return;
  Object.assign(job, { status: 'cancelled', waiting: false, step: 'Cancelled before it started' }); busy.delete(id);
}
/** Where all the jobs stand together. Cancelled ones don't count. */
function summary() {
  const counted = jobs.filter(j => j.status !== 'cancelled'), done = counted.filter(j => !active(j)).length, failed = counted.filter(j => j.status === 'failed').length;
  const running = jobs.find(j => j.status === 'running'), freed = counted.reduce((s, j) => s + (j.freed ?? 0), 0);
  const share = counted.length ? (done + (running?.at ?? 0)) / counted.length : 1;
  const text = jobs.some(active) ? `Working, ${done} of ${counted.length} finished`
    : !counted.length ? 'Cancelled' : [`${plural(counted.length - failed, 'project')} done`, failed && `${failed} failed`, freed > 0 && `${mb(freed)} freed`].filter(Boolean).join(', ');
  return { text, share, running, failed };
}
const bar = (share, label) => `<div class="prog" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(share * 100)}"><i style="width:${share * 100}%"></i></div>`;
const nowText = j => `${esc(j.name)}: ${esc(opNames[j.op])}`;

/** The progress window waits while another dialog is open, such as the next commit of a walk. */
function showProgress() {
  progressOwed = $('#dlg').open; if (progressOwed || !jobs.length) return;
  renderProgress(); if (!$('#prog').open) $('#prog').showModal();
}
function renderProgress() {
  if (!jobs.length) { $('#prog').close(); return; }
  const s = summary(), j = s.running;
  paint('#progHead', `<p class="pnow">${j ? nowText(j) : esc(s.text)}</p><p class="dim">${j ? `${esc(j.step)}…` : jobs.some(active) ? 'Starting…' : 'Finished. This window stays until you close it.'}</p>${bar(s.share, 'All projects')}${jobs.some(active) ? `<p class="dim">${esc(s.text)}</p>` : ''}`);
  const badge = { waiting: 'Waiting', running: 'Running', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
  paint('#progList', jobs.map(j => `<li class="job ${j.status}"><div class="jtop"><span><b>${esc(j.name)}</b> <span class="dim">${esc(opNames[j.op])}</span></span><span class="jstate">${badge[j.status]}</span></div>
    <div class="jmore"><span class="dim">${esc(j.step)}</span>${j.status === 'waiting' ? `<button data-act="cancel" data-id="${esc(j.id)}" aria-label="Cancel ${esc(j.name)}">Cancel</button>` : j.status === 'running' && j.op === 'rebuild' ? `<button data-act="stop" data-id="${esc(j.id)}">Stop</button>` : ''}${j.status === 'failed' && notes.get(j.id)?.retry ? `<button data-act="retry" data-id="${esc(j.id)}">Try again</button>` : ''}</div>
    ${j.status === 'running' ? bar(j.at, `Progress of ${esc(j.name)}`) : ''}${j.log ? `<details><summary>Show details</summary><pre>${esc(j.log)}</pre></details>` : ''}</li>`).join(''));
  paint('#progFoot', `${j && j.op !== 'rebuild' ? '<span class="dim">A started operation can’t be cancelled, so your files stay safe.</span>' : ''}${jobs.some(j => j.status === 'waiting') ? '<button data-act="cancelAll">Cancel waiting</button>' : ''}<button class="main" data-act="closeProgress">Close</button>`);
}
/** The box under the list: opens the progress window again. */
function trackerHtml() {
  if (!jobs.length) return '';
  const s = summary(), working = jobs.some(active);
  return `<div class="bstat"><button class="track" data-act="openProgress" aria-label="Show progress: ${s.text}"><b>${s.text}</b>${s.running ? `<span class="dim">${nowText(s.running)}</span>` : ''}${bar(s.share, 'All projects')}<span class="link">Show progress</span></button>${working ? '' : '<button data-act="endBatch">Dismiss</button>'}</div>`;
}

// What the current selection allows
function picked() {
  const ps = S.projects.filter(p => sel.has(p.id) && !busy.has(p.id) && !p.pending);
  return { all: ps, free: ps.filter(p => p.status === 'loaded' && !p.blocked && choices(p).some(c => !c.why)), commit: ps.filter(canCommit), block: ps.filter(p => !p.blocked), unblock: ps.filter(p => p.blocked), rebuild: ps.filter(canRebuild), load: ps.filter(p => p.status === 'unloaded' && !p.blocked) };
}
function renderBulk() {
  const k = picked(), n = k.all.length, b = (act, label, list, cls = '') => list.length ? `<button class="${cls}" data-act="${act}">${label}${list.length < n ? ` (${list.length})` : ''}</button>` : '';
  const air = k.all.reduce((s, p) => s + airOf(p), 0);
  $('#bulk').innerHTML = `<div class="seg" role="group" aria-label="How to show projects">${[['folder', 'By folder'], ['list', 'List']].map(([v, l]) => `<button data-act="view" data-v="${v}" aria-pressed="${view === v}">${l}</button>`).join('')}</div>`
    + trackerHtml()
    + `<div><b>${n ? `${n} selected${k.all.some(p => !shownIds.includes(p.id)) ? `, ${k.all.filter(p => !shownIds.includes(p.id)).length} not shown` : ''}` : 'Nothing selected'}</b> <span class="dim">${n ? (air ? `· ${mb(air)} can be rebuilt` : '') : '· Tick projects to act on several at once.'}</span></div>`
    + (n ? `<div class="pacts">${b('manyFree', 'Free up space', k.free, 'main')}${b('manyCommit', 'Commit changes', k.commit)}${b('manyLoad', 'Restore', k.load, 'main')}${b('manyRebuild', 'Rebuild packages', k.rebuild)}${b('manyBlock', 'Block', k.block)}${b('manyUnblock', 'Unblock', k.unblock)}<button data-act="clearSel">Clear</button></div>`
      : '<div class="pacts"><button class="main" disabled>Free up space</button><button disabled>Block</button><button disabled>Clear</button></div>');
  const on = shownIds.filter(id => sel.has(id)).length;
  $('#pickall').checked = on > 0 && on === shownIds.length; $('#pickall').indeterminate = on > 0 && on < shownIds.length;
}

// While projects are being read, a spinner replaces everything below the folder line.
async function loading(fn, first) {
  const c = document.body.classList; c.add('loading'); c.toggle('first', !!first);
  for (const b of document.querySelectorAll('.tools button')) b.disabled = true;
  try { await fn(); scannedAt = Date.now(); } finally { c.remove('loading', 'first'); for (const b of document.querySelectorAll('.tools button')) b.disabled = false; }
}
/** The folder may have changed since the scan, so a project is read again when it is opened or worked on. */
async function readAgain(id) {
  const p = S.projects.find(x => x.id === id); if (S.sample || busy.size || p?.status !== 'loaded') return;
  await api.check(id); S = await latest(); render();
}
const pendingId = id => S.projects.find(p => p.id === id)?.pending;
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { notify(e.message, { log: e.log }); say(`Error: ${e.message}`); } };
document.addEventListener('click', guard(async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.filter) { filter = b.dataset.filter; render(); $(`[data-filter=${filter}]`).focus(); return; }
  const act = b.dataset.act;
  if (act === 'closeAlert' || act === 'closeErrors' || act === 'listErrors') {
    if (act === 'closeAlert') closeAlert(b.dataset.key);
    if (act === 'closeErrors') for (const a of alerts()) if (!a.ok) closeAlert(a.key);
    if (act === 'listErrors') listErrors = !listErrors;
    S ? render() : renderNotice(); $(act === 'listErrors' ? '#notice [data-act=listErrors]' : '#notice button')?.focus({ preventScroll: true }); return;
  }
  const p = S.projects.find(x => x.id === b.dataset.id);
  if (act === 'show') { cur = p.id; render(); $('.pane').scrollTop = 0; await readAgain(p.id); }
  if (act === 'view') { view = b.dataset.v; store('pm.view', view); render(); $(`#bulk [data-v="${view}"]`)?.focus({ preventScroll: true }); }
  if (act === 'fold') { unfolded.has(b.dataset.key) ? unfolded.delete(b.dataset.key) : unfolded.add(b.dataset.key); readFirst(groupIds.get(b.dataset.key)); render(); $(`#list [data-act="fold"][data-key="${CSS.escape(b.dataset.key)}"]`)?.focus({ preventScroll: true }); }
  if (act === 'toggleFilters') { const h = $('#fgrid').hidden = !$('#fgrid').hidden; b.textContent = h ? 'Show' : 'Hide'; b.setAttribute('aria-expanded', String(!h)); }
  if (act === 'openRemote') { const m = await api.openRemote(p.id); if (m) notes.set(p.id, { text: m }), render(); }
  if (act === 'archive') { b.disabled = true; try { await readAgain(p.id); } finally { $('#detail').painted = null; render(); } const now = S.projects.find(x => x.id === p.id), cs = now && choices(now), op = ['github', 'local'].find(o => !cs?.find(c => c.op === o).why); if (now && op) freeDialog(now, op); }
  if (act === 'free') { b.disabled = true; b.textContent = 'Checking…'; try { await readAgain(p.id); } finally { $('#detail').painted = null; render(); } const now = S.projects.find(x => x.id === p.id); if (now) freeDialog(now); }
  if (act === 'commit') { b.disabled = true; try { await readAgain(p.id); } finally { $('#detail').painted = null; render(); } const now = S.projects.find(x => x.id === p.id); if (now?.dirty) commitDialog(now); }
  if (act === 'load') run(p.id, 'load', {});
  if (act === 'delete' && b.getAttribute('aria-disabled') !== 'true') { try { await readAgain(p.id); } finally { $('#detail').painted = null; render(); } const now = S.projects.find(x => x.id === p.id); if (now && !noDelete(now)) deleteDialog(now); }
  if (act === 'openEditor') { const m = await api.openEditor(p.id); if (m) notes.set(p.id, { text: m }), render(); }
  if (act === 'block' || act === 'unblock') {
    const at = shownIds.indexOf(p.id), y = scrollY;
    await api.setLock(p.id, act === 'block' ? 'blocked' : 'open'); await refresh(); scrollTo(0, y);
    // On the Blocked and Unblocked tabs the row leaves the list, so the next one takes the focus.
    const next = shownIds[Math.min(at, shownIds.length - 1)];
    if (!focusRow(act === 'block' ? 'unblock' : 'block', p.id) && next) focusRow('show', next);
    say(`${nameOf(p)} ${act}ed`);
  }
  if (act === 'mine') { await api.saveSettings({ myGits: [...S.settings.myGits, p.account || p.remote] }); await refresh(); say(`${p.account || p.remote} added to my git accounts`); }
  if (act === 'work') { await api.setWork(p.id, !p.work); await refresh(); }
  if (act === 'dismiss') { notes.delete(p.id); render(); }
  if (act === 'retry') { const [op, o] = notes.get(p.id).retry; run(p.id, op, o); }
  if (act === 'copy') { try { await navigator.clipboard.writeText(notes.get(p.id).cmd); b.textContent = 'Copied'; } catch { b.textContent = 'Select and copy it'; } }
  if (act === 'showStale') { $('#age').value = '6'; $('#git').value = $('#air').value = ''; filter = 'all'; $('#search').value = ''; $('#owner').value = ''; $('#sort').value = 'old'; $('#fgrid').hidden = false; resort(); render(); $('#age').focus(); }
  if (act === 'resetFilters') { $('#age').value = $('#owner').value = $('#search').value = ''; $('#git').value = $('#air').value = ''; filter = 'all'; render(); $('#search').focus(); }
  if (act === 'rebuild') run(p.id, 'rebuild', {});
  if (act === 'stop') { b.disabled = true; await api.stop(p.id); }
  if (act === 'manyRebuild') runMany(picked().rebuild.map(x => [x.id, 'rebuild', {}]));
  if (act === 'cancel') { cancel(b.dataset.id); render(); }
  if (act === 'cancelAll') { for (const id of [...busy.keys()]) cancel(id); render(); }
  if (act === 'openProgress') showProgress();
  if (act === 'closeProgress') $('#prog').close();
  if (act === 'endBatch') { jobs = []; render(); }
  if (act === 'clearSel') { sel.clear(); render(); }
  if (act === 'manyFree') manyDialog(picked().free);
  if (act === 'manyCommit') commitMany(picked().commit);
  if (act === 'manyLoad') runMany(picked().load.map(x => [x.id, 'load', {}]));
  if (act === 'manyBlock' || act === 'manyUnblock') {
    const list = picked()[act === 'manyBlock' ? 'block' : 'unblock'];
    for (const x of list) await api.setLock(x.id, act === 'manyBlock' ? 'blocked' : 'open');
    await refresh(); say(`${plural(list.length, 'project')} ${act === 'manyBlock' ? 'blocked' : 'unblocked'}`);
    // The ticks stay. The pressed button is usually gone now, so the opposite one takes the focus.
    ($(`#bulk [data-act=${act}]`) ?? $(`#bulk [data-act=${act === 'manyBlock' ? 'manyUnblock' : 'manyBlock'}]`))?.focus({ preventScroll: true });
  }
  if (act === 'openArchive') { const m = await api.openArchive(p.id); if (m) notes.set(p.id, { text: m }), render(); }
  if (act === 'openProject') { const m = await api.openProject(p.id); if (m) notes.set(p.id, { text: m }), render(); }
  if (act === 'changeRoot') { if (await api.changeRoot()) { order = []; sel.clear(); notes.clear(); jobs = []; freed = 0; await loading(refresh, true); } }
  if (act === 'zoomIn' || act === 'zoomOut' || act === 'zoomReset') showZoom(await api.zoom(act === 'zoomIn' ? 'in' : act === 'zoomOut' ? 'out' : 'reset'));
  if (act === 'settings') settingsDialog();
  if (act === 'add') addDialog();
  if (act === 'rescan') { await loading(async () => { closed.clear(); await api.rescan(); order = []; await refresh(); }); b.focus(); }
}));
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.act === 'sel') { t.checked ? sel.add(t.dataset.id) : sel.delete(t.dataset.id); render(); }
  if (t.dataset.act === 'selGroup') { for (const id of groupIds.get(t.dataset.key) ?? []) t.checked && !busy.has(id) && !pendingId(id) ? sel.add(id) : sel.delete(id); render(); }
  if (t.id === 'pickall') { for (const id of shownIds) t.checked && !busy.has(id) && !pendingId(id) ? sel.add(id) : sel.delete(id); render(); }
});
// Closing the window never stops the work.
$('#prog').addEventListener('close', () => { progressSeen = true; });
$('#dlg').addEventListener('close', () => { if (progressOwed && !$('#dlg').open) showProgress(); });
$('#search').oninput = render; $('#sort').onchange = () => { resort(); render(); };
$('#age').onchange = $('#owner').onchange = $('#git').onchange = $('#air').onchange = render;
setInterval(() => { if (S?.root) $('#scanned').textContent = scannedText(); }, 30000);
const showZoom = z => { $('#zoom').hidden = false; $('#zoomLabel').textContent = Math.round(z * 100) + '%'; };
if (api.zoom) { window.addEventListener('zoom', e => showZoom(e.detail)); guard(async () => showZoom(await api.zoom('get')))(); }
guard(() => loading(refresh, true))();
