// Sample stand-in for the real engine. Same interface as the later HTTP client. Touches no files.
(() => {
  if (window.bridge) return; // the real program is running
  const wait = ms => new Promise(r => setTimeout(r, ms));
  let n = 0;
  // path, code MB, rebuildable [[folder, MB]], last used, extras
  const p = (path, code, air, used, x = {}) => ({ id: 'p' + ++n, path, code, air, used, description: '', tech: x.rebuild?.startsWith('dotnet') ? ['.NET'] : x.rebuild?.startsWith('pip') ? ['Python'] : ['Node.js'], git: true, work: false, dirty: 0, unpushed: 0,
    remote: '', secrets: [], rebuild: 'npm install', status: 'loaded', lock: null, // lock: null = default rule, or the user's own 'blocked' / 'open'
    ...x });
  const state = {
    sample: true, root: 'D:\\Work', user: 'VladislavBI',
    editors: [{ id: 'vscode', name: 'VS Code' }, { id: 'cursor', name: 'Cursor' }, { id: 'rider', name: 'Rider' }],
    settings: { editor: 'vscode', repo: null, store: 'D:\\Work\\_archive-store', workPaths: ['D:\\Work\\Develop'], myGits: ['github.com/VladislavBI'] },
    repos: [{ name: 'AiDevOpsAssistant', public: false }, { name: 'claude-token-monitor', public: false }, { name: 'itsimple', public: false }, { name: 'Training', public: true }],
    projects: [
      p('Develop/Opinov/EndToEndPlatform', 92, [['bin', 690], ['obj', 160], ['node_modules', 410]], '2025-04-30', { work: true, unpushed: 17, remote: 'dev.azure.com/LeasingD365', secrets: ['.env', 'frontend/.env', 'backend/LeasingE2E.API/lease-e2e-key.pem'], rebuild: 'dotnet restore' }),
      p('Develop/OnePoint.Portal', 1, [['bin', 18], ['obj', 6]], '2024-11-26', { work: true, remote: 'dev.azure.com/DevOpsSyntegra', rebuild: 'dotnet restore' }),
      p('Mini-Saas/FitLeveler/MS-FitLeveler', 15, [['node_modules', 710], ['bin', 164], ['obj', 50]], '2026-06-16', { dirty: 1, remote: 'github.com/VladislavBI' }),
      p('Back to full/Python mini course', 59, [['.venv', 339], ['node_modules', 366]], '2026-01-25', { remote: 'github.com/VladislavBI', rebuild: 'pip install -r requirements.txt' }),
      p('asas/my-next-app', 1, [['node_modules', 281], ['.next', 106]], '2026-01-27', { remote: '' }),
      p('learn/PyTestProject', 1, [['bin', 290], ['obj', 87]], '2026-03-12', { dirty: 3, rebuild: 'dotnet restore' }),
      p('Back to full/React/btf-13', 2, [['node_modules', 346]], '2023-11-04', { dirty: 9 }),
      p('Back to full/btf-25', 1, [['node_modules', 241]], '2025-01-28', { git: false }),
      p('learn/Pet.Le2e', 1, [['bin', 98], ['obj', 30]], '2025-03-02', { git: false, rebuild: 'dotnet restore' }),
      p('learn/GoalTracker', 1, [['bin', 30], ['obj', 9]], '2025-06-11', { git: false, rebuild: 'dotnet restore' }),
      p('Pet/FinAdvisor', 20, [['bin', 55], ['obj', 17]], '2024-11-26', { dirty: 348, remote: 'github.com/VladislavBI', rebuild: 'dotnet restore' }),
      p('Pet/InvestTracker', 2, [['bin', 50], ['obj', 21]], '2026-01-25', { remote: 'github.com/VladislavBI', linked: 'Pet/InvestTracker-worktree', rebuild: 'dotnet restore' }),
      p('learn/microservices/eShop-reference', 42, [['obj', 6]], '2025-04-10', { remote: 'github.com/dotnet', rebuild: 'dotnet restore' }),
      p('Mini-Saas/rss-ai', 4, [['node_modules', 38]], '2026-09-29', { description: 'Reads RSS feeds and summarises them', tech: ['Node.js', 'TypeScript', 'React'], remote: 'github.com/VladislavBI', secrets: ['.env'] }),
      p('learn/Angular library/library-app', 1, [['node_modules', 237], ['.angular', 18]], '2025-04-17', { dirty: 24, status: 'unloaded', place: 'github', repo: 'my-archive', archive: 1, when: '2026-12-20' }),
      p('Mini-Saas/claude-code-manager', 53, [['node_modules', 90]], '2026-12-27', { remote: 'github.com/VladislavBI' }),
      p('learn/FullProjectTrain', 4, [['bin', 60], ['obj', 29]], '2026-12-21', { dirty: 1, unpushed: 3, remote: 'github.com/VladislavBI', rebuild: 'dotnet restore' }),
      p('Sample/locked-by-editor', 6, [['node_modules', 120]], '2026-02-10', { fails: true }),
      p('Sample/key-in-git-history', 8, [['node_modules', 95]], '2025-08-05', { leaked: ['server/.env'], rebuildFails: true, secrets: ['server/.env'] }),
    ],
  };
  const isMine = p => state.settings.myGits.some(g => { const a = g.toLowerCase(), r = p.remote.toLowerCase(); return r === a || r.startsWith(a + '/'); });
  // Foreign: has a remote that is not in the user's list. Blocked by default, as is work code without a remote.
  const view = p => { const foreign = !!p.remote && !isMine(p); return { ...p, history: p.git ? p.code * .4 : 0, from: 'branch main', foreign, blocked: p.lock ? p.lock === 'blocked' : foreign || (p.work && !p.remote) }; };
  const find = id => state.projects.find(x => x.id === id);
  const steps = {
    clean: ['Checking that nothing tracked by git is removed', 'Removing rebuildable folders'],
    git: ['Listing files to keep', 'Saving what git doesn’t have', 'Comparing every file', 'Switching to an empty branch'],
    github: ['Listing files to keep', 'Compressing', 'Checking the archive', 'Uploading to GitHub', 'Checking the uploaded copy', 'Freeing space'],
    local: ['Listing files to keep', 'Compressing', 'Checking the archive', 'Saving to this PC', 'Freeing space'],
    loadGit: ['Reading files from its git history', 'Checking every file', 'Switching back'],
    delete: ['Checking the folder', 'Deleting'],
    commit: ['Committing'],
    rebuild: ['Running {cmd}', 'Downloading packages', 'Finishing'],
    load: ['Getting the archive', 'Checking the archive', 'Restoring files'],
  };
  // Projects are read one after another, so the list can show how a real scan fills in. Looked-at ones come first.
  let queue = [], done = new Set(), t0 = 0;
  const restart = () => { queue = state.projects.map(x => x.id); done = new Set(); t0 = Date.now(); };
  const pendingView = x => ({ id: x.id, path: x.path, pending: true, code: 0, history: 0, air: [], used: '2026-12-27', git: false, dirty: 0, changes: [], unpushed: 0, stashes: 0, remote: '', account: '', secrets: [], kept: [], orphans: [], leaked: null, linked: null, rebuild: '', work: false, foreign: false, blocked: true, packagesMissing: false, status: 'loaded' });
  window.api = {
    getState: async () => structuredClone({ ...state, projects: state.projects.map(view) }),
    snapshot: async () => {
      if (!t0) restart();
      const ready = Math.floor((Date.now() - t0) / 400); while (done.size < ready && queue.length) done.add(queue.shift());
      for (const x of state.projects) if (!queue.includes(x.id)) done.add(x.id);
      return structuredClone({ ...state, pending: queue.length, projects: state.projects.map(x => done.has(x.id) ? view(x) : pendingView(x)) });
    },
    prioritize: async ids => { queue = [...ids.filter(id => queue.includes(id)), ...queue.filter(id => !ids.includes(id))]; },
    rescan: async () => { await wait(300); restart(); },
    check: async id => { await wait(300); Object.assign(find(id), { dirty: 0, unpushed: 0 }); }, // as if the user had just committed and pushed
    addFolder: async path => { state.projects.push(p(path.replace(/^D:\\Work\\/i, '').replaceAll('\\', '/'), 3, [['node_modules', 60]], '2026-12-27', { git: false })); },
    openRepo: async () => 'In the real app this opens the repo on GitHub.',
    openArchive: async () => 'In the real app this opens the archive’s page on GitHub.',
    openRemote: async () => 'In the real app this opens the project on GitHub.',
    openProject: async () => 'In the real app this opens the project’s folder in Explorer.',
    openEditor: async () => 'In the real app this opens the project in your editor.',
    openStore: async () => 'In the real app this opens the folder in Explorer.',
    saveSettings: async s => { Object.assign(state.settings, s); },
    setWork: async (id, work) => { find(id).work = work; },
    setLock: async (id, lock) => { find(id).lock = lock; },
    // op: rebuild | git | clean | github | local | load. Rejects with a readable message.
    run: async (id, op, opts, onStep) => {
      if (['git', 'github', 'local'].includes(op) && find(id).dirty) throw new Error('Commit your changes first. Nothing was removed.');
      const x = find(id), list = steps[op === 'load' && x.place === 'git' ? 'loadGit' : op];
      if (view(x).blocked) throw new Error('This project is blocked. Unblock it first. Nothing was changed.');
      for (let i = 0; i < list.length; i++) {
        if (x.stop) { x.stop = false; throw new Error('Stopped. Your code is unchanged, but some packages may be missing.'); }
        onStep(list[i].replace('{cmd}', x.rebuild), (i + .5) / list.length); await wait(650);
        if (x.fails && ['git', 'github', 'local'].includes(op) && i === list.length - 1) { x.fails = false; throw new Error('A program has a file open in this folder. Close it and try again. Nothing was removed.'); }
      }
      if (op === 'commit') { x.dirty = 0; return { left: [] }; }
      if (op === 'delete') { state.projects.splice(state.projects.indexOf(x), 1); return {}; }
      if (op === 'rebuild') {
        if (x.rebuildFails) { x.rebuildFails = false; throw Object.assign(new Error('npm install did not finish. Your code is unchanged.'), { log: 'npm error code E404\nnpm error 404 Not Found: old-package@1.2.3\nnpm error A package this project needs is no longer available.' }); }
        x.air = x.airWas; x.packagesMissing = false; return {};
      }
      if (x.air.length && op !== 'load') x.airWas = x.air;
      if (op === 'clean') { x.packagesMissing = true; x.air = []; }
      else if (op === 'load') { x.status = 'loaded'; x.airWas ??= x.air; x.packagesMissing = x.airWas.length > 0; x.air = []; return { rebuild: x.rebuild }; }
      else {
        if (op === 'github') { if (!state.repos.some(r => r.name === opts.repo.name)) state.repos.push(opts.repo); if (opts.makeDefault || !state.settings.repo) state.settings.repo = opts.repo.name; }
        Object.assign(x, { status: 'unloaded', place: op, repo: opts.repo?.name, archive: Math.max(1, Math.round(x.code * .6)), when: '2026-12-27' });
      }
      return { rebuild: x.rebuild };
    },
    stop: async id => { find(id).stop = true; },
  };
})();
