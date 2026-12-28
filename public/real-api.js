// Talks to the engine through Electron. Same interface as sample-api.js.
if (window.bridge) (() => {
  const call = async (method, ...args) => {
    const r = await window.bridge.call(method, args);
    if (!r.ok) throw Object.assign(new Error(r.message), { log: r.log });
    return r.value;
  };
  let n = 0; const steps = new Map();
  window.bridge.onStep((job, text, at) => steps.get(job)?.(text, at));
  window.api = {
    run: async (id, op, opts, onStep) => { const job = ++n; steps.set(job, onStep); try { return await call('run', id, op, opts, job); } finally { steps.delete(job); } },
  };
  for (const m of ['getState', 'rescan', 'check', 'addFolder', 'openStore', 'openProject', 'openArchive', 'openRepo', 'saveSettings', 'setWork', 'setLock', 'stop', 'changeRoot']) window.api[m] = (...a) => call(m, ...a);
})();
