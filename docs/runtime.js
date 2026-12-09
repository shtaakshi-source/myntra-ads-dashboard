// Minimal runtime for the static (GitHub Pages) version of the tracker.
// Loads docs/data/*.json, keeps the filter state in the URL, and re-runs calculations and drawings on change.
(function () {
  const FILES = ['ag_daily', 'adgroups', 'campaigns', 'product_mix', 'keywords', 'search_terms', 'budget_changes', 'plan', 'settings_changes'];
  const CALCS = {}, DRAWS = {}, ONDATA = [], DATA = {}, STATUS = {};
  let MEMO = {};
  const DEFAULTS = { tab: 'overview', bshow: 'act', from: '', to: '', camp: '', ag: '', sku: '', kwwin: '30d', pmonth: '', pgroup: 'campaign', target_roas: 3, breakeven_roas: 2 };
  const S = Object.assign({}, DEFAULTS);
  try { const saved = JSON.parse(localStorage.getItem('nh_roas') || '{}'); Object.assign(S, saved); } catch (e) { /* storage blocked */ }
  const NUMERIC = ['target_roas', 'breakeven_roas'];
  const readHash = () => {
    const q = new URLSearchParams(location.hash.slice(1));
    for (const [k, v] of q) if (k in DEFAULTS) S[k] = NUMERIC.includes(k) ? Number(v) : v;
  };
  const writeHash = () => {
    const q = new URLSearchParams();
    for (const k in DEFAULTS) if (S[k] !== '' && S[k] !== DEFAULTS[k] && !NUMERIC.includes(k)) q.set(k, S[k]);
    history.replaceState(null, '', '#' + q.toString());
  };
  readHash();

  const get = (id) => {
    if (id in CALCS) {
      if (MEMO[id]) return MEMO[id];
      const ins = CALCS[id].inputs.map(get);
      const bad = ins.find((x) => x.status !== 'ok');
      let r;
      if (bad) r = { status: bad.status, data: null };
      else { try { r = { status: 'ok', data: CALCS[id].fn(...ins.map((x) => x.data)) }; } catch (e) { console.error('calc', id, e); r = { status: 'error', data: null, message: String(e) }; } }
      return (MEMO[id] = r);
    }
    if (!(id in STATUS)) return { status: 'loading', data: [] };
    return { status: STATUS[id], data: DATA[id] || [] };
  };

  const visible = (el) => !el.closest('[hidden]');
  const runDraw = (name) => {
    const fn = DRAWS[name]; if (!fn) return;
    document.querySelectorAll(`[data-draw="${name}"]`).forEach((el) => { if (!visible(el)) return; try { fn(el); } catch (e) { console.error('draw', name, e); } });
  };
  let queued = false;
  const render = () => {
    queued = false;
    for (const f of ONDATA) { try { f(); } catch (e) { console.error(e); } }
    for (const n in DRAWS) runDraw(n);
  };
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(render); } };

  window.dash = {
    params: () => S,
    setParams: (o) => { for (const k in o) S[k] = o[k] == null ? '' : o[k]; if ('target_roas' in o || 'breakeven_roas' in o) { try { localStorage.setItem('nh_roas', JSON.stringify({ target_roas: S.target_roas, breakeven_roas: S.breakeven_roas })); } catch (e) { /* ignore */ } } writeHash(); MEMO = {}; schedule(); },
    resetParams: () => { Object.assign(S, DEFAULTS); writeHash(); MEMO = {}; schedule(); },
    calc: (id, o) => { CALCS[id] = o; },
    loader: () => {},
    draw: (name, fn) => { if (fn === undefined) { runDraw(name); return; } DRAWS[name] = typeof fn === 'function' ? fn : fn.update || fn.mount; },
    onData: (fn) => { ONDATA.push(fn); },
    data: (id) => get(id),
    setLink: (name) => { S.tab = name; writeHash(); schedule(); },
    refresh: () => {},
    colors: ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'],
  };

  let lastW = window.innerWidth;
  window.addEventListener('resize', () => { if (Math.abs(window.innerWidth - lastW) > 30) { lastW = window.innerWidth; schedule(); } });

  window.META = {};
  const load = async () => {
    try { window.META = await (await fetch('data/meta.json', { cache: 'no-cache' })).json(); } catch (e) { /* optional */ }
    if (META.target_roas && !localStorage.getItem('nh_roas')) { S.target_roas = META.target_roas; S.breakeven_roas = META.breakeven_roas; }
    document.querySelectorAll('[data-meta]').forEach((el) => { el.textContent = META[el.dataset.meta] || '—'; });
    await Promise.all(FILES.map(async (id) => {
      try {
        const r = await fetch(`data/${id}.json`, { cache: 'no-cache' });
        if (r.status === 404) { STATUS[id] = 'missing'; return; }
        if (!r.ok) throw new Error(r.status);
        DATA[id] = await r.json(); STATUS[id] = 'ok';
      } catch (e) { console.error('load', id, e); STATUS[id] = 'error'; }
      MEMO = {}; schedule();
    }));
  };
  window.addEventListener('DOMContentLoaded', () => { schedule(); load(); });
})();
