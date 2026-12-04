// ---------- keyword headline figures ----------
dash.calc('kw_kpi', {
  title: 'Keyword headline figures',
  description: 'Totals over the keyword table for the chosen window and filters: all spend, spend on keywords with no sales, and the number and spend of winners.',
  inputs: ['kw'],
  fn: (kw) => {
    const s = (rows) => Math.round(rows.reduce((t, r) => t + r.spend, 0));
    const nos = kw.filter((r) => r.call.startsWith('No sales')), win = kw.filter((r) => r.call.startsWith('Winner'));
    return [{ spend: s(kw), waste: s(nos), waste_n: nos.length, winners: win.length, winner_spend: s(win), winner_rev: Math.round(win.reduce((t, r) => t + r.revenue, 0)) }];
  },
});

const P = () => dash.params();
const ok = (id) => dash.data(id).status === 'ok';

// ---------- tabs ----------
const showTab = (name) => {
  document.querySelectorAll('section.tab').forEach((s) => { s.hidden = s.id !== name; });
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  dash.setLink(name);
};
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
{ const h = dash.params().tab; if (['funnel', 'products', 'keywords', 'budget'].includes(h)) showTab(h); }

// ---------- period controls ----------
const setRange = (from, to) => dash.setParams({ from, to });
document.querySelectorAll('#f_from, #f_to').forEach((i) => i.addEventListener('change', () => {
  if (!(i.value && i.validity.valid)) return;
  dash.setParams(i.id === 'f_from' ? { from: i.value } : { to: i.value });
}));
document.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
  const pr = dash.data('period'); if (pr.status !== 'ok' || !pr.data[0]) return;
  const end = pr.data[0].data_end; const k = b.dataset.preset;
  if (k === 'y') setRange(end, end);
  else if (k === '7') setRange(NH.add(end, -6), end);
  else if (k === '30') setRange(NH.add(end, -29), end);
  else if (k === 'tm') setRange(end.slice(0, 8) + '01', end);
  else if (k === 'lm') { const first = end.slice(0, 8) + '01'; const lastPrev = NH.add(first, -1); setRange(lastPrev.slice(0, 8) + '01', lastPrev); }
}));
document.querySelectorAll('#f_reset').forEach((b) => b.addEventListener('click', () => dash.setParams({ camp: '', ag: '', sku: '' })));
dash.onData(() => {
  const pr = dash.data('period'); if (pr.status !== 'ok' || !pr.data[0]) return;
  const r = pr.data[0];
  document.querySelectorAll('#f_from').forEach((i) => { if (document.activeElement !== i) i.value = r.from; });
  document.querySelectorAll('#f_to').forEach((i) => { if (document.activeElement !== i) i.value = r.to; });
  document.querySelectorAll('[data-preset]').forEach((b) => {
    const e = r.data_end, k = b.dataset.preset; let f = null, t = e;
    if (k === 'y') f = e; else if (k === '7') f = NH.add(e, -6); else if (k === '30') f = NH.add(e, -29); else if (k === 'tm') f = e.slice(0, 8) + '01';
    else { const first = e.slice(0, 8) + '01'; t = NH.add(first, -1); f = t.slice(0, 8) + '01'; }
    b.setAttribute('aria-pressed', String(r.from === f && r.to === t));
  });
  document.querySelectorAll('[data-kwwin]').forEach((b) => b.setAttribute('aria-pressed', String((P().kwwin || '30d') === b.dataset.kwwin)));
});
dash.draw('h_start', (el) => { const r = dash.data('period'); el.textContent = ok('period') ? NH.day(r.data[0].data_start) : '—'; });
dash.draw('h_end', (el) => { const r = dash.data('period'); el.textContent = ok('period') ? NH.day(r.data[0].data_end) : '—'; });
dash.draw('kw_end', (el) => { const r = dash.data('period'); el.textContent = ok('period') ? NH.day(r.data[0].data_end) : '—'; });

const campList = () => { const m = new Map(); for (const a of dash.data('adgroups').data || []) m.set(a.campaign_id, a.campaign); return [...m].sort((a, b) => a[1].localeCompare(b[1])); };
dash.draw('f_camp', (sel) => {
  sel.replaceChildren(new Option('All campaigns', ''), ...campList().map(([id, n]) => new Option(n, id)));
  sel.value = P().camp || '';
  sel.onchange = () => dash.setParams({ camp: sel.value, ag: '' });
});
dash.draw('f_ag', (sel) => {
  const c = P().camp; const ags = (dash.data('adgroups').data || []).filter((a) => !c || a.campaign_id === c).sort((a, b) => (a.campaign + a.adgroup).localeCompare(b.campaign + b.adgroup));
  sel.replaceChildren(new Option('All ad groups', ''), ...ags.map((a) => new Option((c ? '' : a.campaign + ' › ') + a.adgroup, a.adgroup_id)));
  sel.value = P().ag || '';
  sel.onchange = () => { const a = ags.find((x) => x.adgroup_id === sel.value); dash.setParams(a ? { ag: a.adgroup_id, camp: a.campaign_id } : { ag: '' }); };
});
dash.draw('f_sku', (sel) => {
  const m = new Map(); for (const r of dash.data('product_mix').data || []) m.set(r.product_id, r.product);
  const opts = [...m].sort((a, b) => a[1].localeCompare(b[1])).map(([id, n]) => new Option(id + ' · ' + n.replace(/^Nat Habit\s*/, '').slice(0, 48), id));
  sel.replaceChildren(new Option('All style IDs', ''), ...opts);
  sel.value = P().sku || '';
  sel.onchange = () => dash.setParams({ sku: sel.value });
});

// ---------- funnel tiles ----------
const tile = (name, field, fmt, goodUp = true) => {
  dash.draw(name, (el) => {
    const k = dash.data('funnel_kpi'); if (k.status !== 'loading') el.classList.remove('dash-skeleton');
    el.textContent = k.status === 'ok' && k.data[0] ? fmt(k.data[0][field]) : k.status === 'error' ? 'Couldn’t load' : '—';
  });
  dash.draw(name + '_d', (el) => {
    const k = dash.data('funnel_kpi'); if (k.status !== 'ok' || !k.data[0]) { el.textContent = ''; return; }
    const cur = k.data[0][field], prev = k.data[0]['prev_' + field]; const ch = NH.pct(cur, prev);
    if (ch === null) { el.className = 'd muted'; el.textContent = 'before: ' + fmt(prev); return; }
    el.className = 'd ' + (ch === 0 ? 'muted' : (ch > 0) === goodUp ? 'good' : 'bad');
    el.textContent = (ch > 0 ? '+' : '') + ch + '% · before ' + fmt(prev);
  });
};
tile('k_spend', 'spend', NH.inr); tile('k_imp', 'impressions', NH.num); tile('k_clk', 'clicks', NH.num); tile('k_ctr', 'ctr', NH.pc);
tile('k_cpc', 'cpc', NH.rs2, false); tile('k_units', 'units', NH.num); tile('k_cvr', 'cvr', NH.pc); tile('k_rev', 'revenue', NH.inr); tile('k_roas', 'roas', NH.x);
dash.draw('kp_prev', (el) => { const k = dash.data('funnel_kpi'); el.textContent = ok('funnel_kpi') ? NH.day(k.data[0].prev_from) + '–' + NH.day(k.data[0].prev_to) : '—'; });

// ---------- funnel table ----------
const fcells = (tr, x) => {
  NH.td(tr, x.status || ''); NH.td(tr, x.daily_limit ? NH.inr(x.daily_limit) : '—', 'num'); NH.td(tr, NH.inr(x.avg_spend_day), 'num');
  const u = NH.td(tr, NH.pc0(x.limit_use), 'num'); if (x.limit_use !== null) u.classList.add(x.limit_use >= 90 ? 'bad' : x.limit_use >= 70 ? 'warn' : 'muted');
  NH.td(tr, x.days_at_limit === null ? '' : String(x.days_at_limit), 'num');
  NH.td(tr, NH.num(x.impressions), 'num'); NH.td(tr, NH.num(x.clicks), 'num'); NH.td(tr, NH.pc(x.ctr), 'num'); NH.td(tr, NH.rs2(x.cpc), 'num');
  NH.td(tr, NH.inr(x.spend), 'num'); NH.td(tr, NH.num(x.units), 'num'); NH.td(tr, NH.pc(x.cvr), 'num'); NH.td(tr, NH.inr(x.revenue), 'num');
  const r = NH.td(tr, NH.x(x.roas), 'num'); const p = P(); if (x.roas !== null) r.classList.add(x.roas >= Number(p.target_roas ?? 3) ? 'good' : x.roas < Number(p.breakeven_roas ?? 2) ? 'bad' : 'muted');
};
dash.draw('t_funnel', (tb) => {
  const f = dash.data('funnel'); if (f.status !== 'ok') { NH.msg(tb, NH.state(f.status), 15); return; }
  tb.replaceChildren(); if (!f.data.length) { NH.msg(tb, 'No spend in this period for this selection.', 15); return; }
  const camps = f.data.filter((x) => x.level === 'campaign').sort((a, b) => b.spend - a.spend);
  for (const c of camps) {
    const tr = tb.insertRow(); tr.dataset.key = c.key; tr.className = 'lvl-c click'; NH.td(tr, c.campaign); fcells(tr, c);
    tr.addEventListener('click', () => dash.setParams({ camp: c.campaign_id, ag: '' }));
    for (const a of f.data.filter((x) => x.level === 'adgroup' && x.campaign_id === c.campaign_id).sort((x, y) => y.spend - x.spend)) {
      const t2 = tb.insertRow(); t2.dataset.key = a.key; t2.className = 'lvl-a click' + (P().ag === a.adgroup_id ? ' sel' : '');
      const n = NH.td(t2, a.adgroup); n.title = a.targeting + (a.style_ids ? ' · style ' + a.style_ids : ''); fcells(t2, a);
      t2.addEventListener('click', () => dash.setParams({ camp: a.campaign_id, ag: a.adgroup_id }));
    }
  }
});
dash.draw('dd_label', (el) => {
  const p = P(); const ags = dash.data('adgroups').data || [];
  const a = ags.find((x) => x.adgroup_id === p.ag), c = ags.find((x) => x.campaign_id === p.camp);
  el.textContent = a ? a.campaign + ' › ' + a.adgroup : c ? c.campaign : 'whole account';
});
dash.draw('t_days', (tb) => {
  const f = dash.data('funnel_days'); if (f.status !== 'ok') { NH.msg(tb, NH.state(f.status), 12); return; }
  tb.replaceChildren(); if (!f.data.length) { NH.msg(tb, 'No data for this selection.', 12); return; }
  for (const x of f.data) {
    const tr = tb.insertRow(); tr.dataset.key = x.date;
    NH.td(tr, NH.dayw(x.date)); NH.td(tr, NH.num(x.impressions), 'num'); NH.td(tr, NH.num(x.clicks), 'num'); NH.td(tr, NH.pc(x.ctr), 'num'); NH.td(tr, NH.rs2(x.cpc), 'num');
    NH.td(tr, NH.inr(x.spend), 'num'); NH.td(tr, x.daily_limit ? NH.inr(x.daily_limit) : '—', 'num');
    const u = NH.td(tr, NH.pc0(x.limit_use), 'num'); if (x.limit_use !== null) u.classList.add(x.limit_use >= 90 ? 'bad' : x.limit_use >= 70 ? 'warn' : 'muted');
    NH.td(tr, NH.num(x.units), 'num'); NH.td(tr, NH.pc(x.cvr), 'num'); NH.td(tr, NH.inr(x.revenue), 'num'); NH.td(tr, NH.x(x.roas), 'num');
  }
});

// ---------- funnel chart ----------
dash.draw('lg_rev', (el) => { el.style.background = dash.colors[0]; });
dash.draw('lg_spend', (el) => { el.style.background = dash.colors[1]; });
dash.draw('f_chart', (box) => {
  const f = dash.data('funnel_days'); box.replaceChildren();
  if (f.status !== 'ok') { const p = document.createElement('p'); p.className = 'empty'; p.textContent = NH.state(f.status); box.appendChild(p); return; }
  const rows = f.data.slice().reverse().map((r) => ({ ...r, t: new Date(r.date + 'T00:00:00Z') }));
  if (!rows.length) return;
  const W = box.clientWidth || 600, H = 260, m = { t: 12, r: 26, b: 26, l: 64 };
  const lim = rows[0].daily_limit || 0;
  const x = rows.length > 1 ? d3.scaleUtc().domain(d3.extent(rows, (r) => r.t)).range([m.l, W - m.r]) : d3.scaleUtc().domain([rows[0].t, new Date(+rows[0].t + 864e5)]).range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain([0, Math.max(lim, d3.max(rows, (r) => Math.max(r.revenue, r.spend))) || 1]).nice().range([H - m.b, m.t]);
  const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Daily spend and attributed revenue for the selected period and selection');
  svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(Math.max(2, Math.min(rows.length, Math.floor(W / 90)))).tickFormat(d3.utcFormat('%-d %b'))).call((g) => g.selectAll('line,path').style('stroke', 'var(--cds-chart-axis)'));
  svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => '₹' + d3.format('~s')(v).replace('k', 'K'))).call((g) => g.selectAll('line,path').style('stroke', 'var(--cds-chart-axis)'));
  if (lim > 0) svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(lim)).attr('y2', y(lim)).style('stroke', 'var(--cds-chart-reference)').style('stroke-dasharray', '5 4');
  const line = (k) => d3.line().x((r) => x(r.t)).y((r) => y(r[k]));
  for (const [k, c] of [['revenue', dash.colors[0]], ['spend', dash.colors[1]]]) {
    svg.append('path').datum(rows).attr('d', line(k)).style('fill', 'none').style('stroke', c).style('stroke-width', 2);
    svg.append('g').selectAll('circle').data(rows).join('circle').attr('cx', (r) => x(r.t)).attr('cy', (r) => y(r[k])).attr('r', rows.length > 40 ? 0 : 2.5).style('fill', c);
  }
  const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; box.appendChild(tip);
  const guide = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-axis)').style('opacity', 0);
  const bis = d3.bisector((r) => r.t).center;
  svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).style('fill', 'transparent')
    .on('pointermove', (ev) => {
      const [px] = d3.pointer(ev); const r = rows[bis(rows, x.invert(px))]; if (!r) return;
      guide.attr('x1', x(r.t)).attr('x2', x(r.t)).style('opacity', 1); tip.replaceChildren();
      for (const s of [NH.dayw(r.date), 'Spend ' + NH.inr(r.spend) + (lim ? ' (' + NH.pc0(r.limit_use) + ' of limit)' : ''), 'Revenue ' + NH.inr(r.revenue) + ' · ROAS ' + NH.x(r.roas), NH.num(r.impressions) + ' impr · ' + NH.num(r.clicks) + ' clicks · ' + NH.num(r.units) + ' units']) { const d = document.createElement('div'); d.textContent = s; tip.appendChild(d); }
      tip.hidden = false; const tw = tip.offsetWidth; let left = x(r.t) + 10; if (left + tw > W) left = x(r.t) - tw - 10; tip.style.left = Math.max(0, left) + 'px'; tip.style.top = m.t + 'px';
    })
    .on('pointerleave', () => { tip.hidden = true; guide.style('opacity', 0); });
});

// ---------- products ----------
dash.draw('t_products', (tb) => {
  const f = dash.data('products'); if (f.status !== 'ok') { NH.msg(tb, NH.state(f.status), 14); return; }
  tb.replaceChildren(); if (!f.data.length) { NH.msg(tb, 'No spend in this period for this selection.', 14); return; }
  for (const x of f.data) {
    const tr = tb.insertRow(); tr.dataset.key = x.product_id; tr.className = 'click' + (P().sku === x.product_id ? ' sel' : '');
    NH.td(tr, x.product_id); NH.td(tr, x.product.replace(/^Nat Habit\s*/, ''), 'wrap'); NH.td(tr, String(x.adgroups), 'num');
    NH.td(tr, NH.num(x.impressions), 'num'); NH.td(tr, NH.num(x.clicks), 'num'); NH.td(tr, NH.pc(x.ctr), 'num'); NH.td(tr, NH.rs2(x.cpc), 'num');
    NH.td(tr, NH.inr(x.spend), 'num'); NH.td(tr, x.spend_share === null ? '—' : x.spend_share.toFixed(1) + '%', 'num'); NH.td(tr, NH.num(x.units), 'num'); NH.td(tr, NH.pc(x.cvr), 'num');
    NH.td(tr, NH.inr(x.revenue), 'num');
    const r = NH.td(tr, NH.x(x.roas), 'num'); if (x.roas !== null) r.classList.add(x.roas >= Number(P().target_roas ?? 3) ? 'good' : x.roas < Number(P().breakeven_roas ?? 2) ? 'bad' : 'muted');
    NH.td(tr, NH.x(x.prev_roas), 'num muted');
    tr.addEventListener('click', () => dash.setParams({ sku: x.product_id }));
  }
});
dash.draw('pd_label', (el) => { const s = P().sku; const m = (dash.data('product_mix').data || []).find((r) => r.product_id === s); el.textContent = m ? s + ' · ' + m.product.replace(/^Nat Habit\s*/, '') : 'pick a style ID above'; });
dash.draw('t_pdays', (tb) => {
  const f = dash.data('product_days'); if (f.status !== 'ok') { NH.msg(tb, NH.state(f.status), 10); return; }
  tb.replaceChildren(); if (!f.data.length) { NH.msg(tb, P().sku ? 'No spend for this style in the period.' : 'Click a style ID in the table above.', 10); return; }
  for (const x of f.data) {
    const tr = tb.insertRow(); tr.dataset.key = x.date;
    NH.td(tr, NH.dayw(x.date)); NH.td(tr, NH.num(x.impressions), 'num'); NH.td(tr, NH.num(x.clicks), 'num'); NH.td(tr, NH.pc(x.ctr), 'num'); NH.td(tr, NH.rs2(x.cpc), 'num');
    NH.td(tr, NH.inr(x.spend), 'num'); NH.td(tr, NH.num(x.units), 'num'); NH.td(tr, NH.pc(x.cvr), 'num'); NH.td(tr, NH.inr(x.revenue), 'num'); NH.td(tr, NH.x(x.roas), 'num');
  }
});

// ---------- keywords ----------
document.querySelectorAll('[data-kwwin]').forEach((b) => b.addEventListener('click', () => dash.setParams({ kwwin: b.dataset.kwwin })));
document.querySelectorAll('#kw_call, #kw_q').forEach((el) => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => { NH.limits.show = 60; dash.draw('t_kw'); dash.draw('kw_count'); }));
const kwFilter = (rows) => {
  const c = (document.querySelector('#kw_call') || {}).value || '', q = ((document.querySelector('#kw_q') || {}).value || '').toLowerCase().trim();
  return rows.filter((r) => (!c || r.call.startsWith(c)) && (!q || r.keyword.toLowerCase().includes(q)));
};
const kwk = (name, fn) => dash.draw(name, (el) => { const k = dash.data('kw_kpi'); if (k.status !== 'loading') el.classList.remove('dash-skeleton'); el.textContent = k.status === 'ok' && k.data[0] ? fn(k.data[0]) : k.status === 'error' ? 'Couldn’t load' : '—'; });
kwk('kw_spend', (k) => NH.inr(k.spend)); kwk('kw_waste', (k) => NH.inr(k.waste)); kwk('kw_waste_n', (k) => k.waste_n + ' keywords, 15+ clicks or ₹200+ spend');
kwk('kw_win', (k) => String(k.winners)); kwk('kw_win_s', (k) => NH.inr(k.winner_spend) + ' spend → ' + NH.inr(k.winner_rev) + ' revenue');
const callCls = (c) => (/^Winner|^Converts/.test(c) ? 'pill good' : /^No sales|^Below|^Spends/.test(c) ? 'pill bad' : /^OK|^Already/.test(c) ? 'muted' : 'muted');
dash.draw('t_kw', (tb) => {
  const f = dash.data('kw'); if (f.status !== 'ok') { NH.msg(tb, f.status === 'missing' ? 'Keyword data not loaded yet.' : NH.state(f.status), 14); return; }
  const rows = kwFilter(f.data); tb.replaceChildren(); if (!rows.length) { NH.msg(tb, 'No keywords match.', 14); return; }
  for (const x of rows.slice(0, NH.limits.show)) {
    const tr = tb.insertRow(); tr.dataset.key = x.key;
    NH.td(tr, x.keyword, 'wrap'); NH.td(tr, x.match); const a = NH.td(tr, x.adgroup); a.title = x.campaign; NH.td(tr, x.style_ids);
    NH.td(tr, NH.num(x.impressions), 'num'); NH.td(tr, NH.num(x.clicks), 'num'); NH.td(tr, NH.pc(x.ctr), 'num'); NH.td(tr, NH.rs2(x.cpc), 'num');
    NH.td(tr, NH.inr(x.spend), 'num'); NH.td(tr, NH.num(x.units), 'num'); NH.td(tr, NH.pc(x.cvr), 'num'); NH.td(tr, NH.inr(x.revenue), 'num'); NH.td(tr, NH.x(x.roas), 'num');
    NH.pill(NH.td(tr, ''), x.call, callCls(x.call));
  }
});
dash.draw('kw_count', (el) => {
  const f = dash.data('kw'); el.replaceChildren(); if (f.status !== 'ok') return;
  const n = kwFilter(f.data).length; const t = document.createElement('span'); t.textContent = 'Showing ' + Math.min(n, NH.limits.show) + ' of ' + n + ', highest spend first. '; el.appendChild(t);
  if (n > NH.limits.show) { const b = document.createElement('button'); b.type = 'button'; b.className = 'link'; b.textContent = 'Show all'; b.addEventListener('click', () => { NH.limits.show = 1e9; dash.draw('t_kw'); dash.draw('kw_count'); }); el.appendChild(b); }
});
dash.draw('t_st', (tb) => {
  const f = dash.data('st'); if (f.status !== 'ok') { NH.msg(tb, f.status === 'missing' ? 'Search term data not loaded yet.' : NH.state(f.status), 10); return; }
  tb.replaceChildren(); if (!f.data.length) { NH.msg(tb, 'No search terms for this selection.', 10); return; }
  const lim = NH.limits.st || 60;
  for (const x of f.data.slice(0, lim)) {
    const tr = tb.insertRow(); tr.dataset.key = x.key;
    NH.td(tr, x.term, 'wrap'); NH.td(tr, x.adgroup); NH.td(tr, x.campaign);
    NH.td(tr, NH.num(x.impressions), 'num'); NH.td(tr, NH.num(x.clicks), 'num'); NH.td(tr, NH.inr(x.spend), 'num'); NH.td(tr, NH.num(x.units), 'num'); NH.td(tr, NH.inr(x.revenue), 'num'); NH.td(tr, NH.x(x.roas), 'num');
    NH.pill(NH.td(tr, ''), x.call, callCls(x.call));
  }
});
dash.draw('st_count', (el) => {
  const f = dash.data('st'); el.replaceChildren(); if (f.status !== 'ok') return; const lim = NH.limits.st || 60;
  const t = document.createElement('span'); t.textContent = 'Showing ' + Math.min(f.data.length, lim) + ' of ' + f.data.length + ', highest spend first. '; el.appendChild(t);
  if (f.data.length > lim) { const b = document.createElement('button'); b.type = 'button'; b.className = 'link'; b.textContent = 'Show all'; b.addEventListener('click', () => { NH.limits.st = 1e9; dash.draw('t_st'); dash.draw('st_count'); }); el.appendChild(b); }
});

// ---------- budget ----------
dash.onData(() => { document.querySelectorAll('#p_target').forEach((i) => { if (document.activeElement !== i) i.value = P().target_roas; }); document.querySelectorAll('#p_breakeven').forEach((i) => { if (document.activeElement !== i) i.value = P().breakeven_roas; }); });
document.querySelectorAll('#p_target').forEach((i) => { i.value = P().target_roas ?? 3; i.addEventListener('change', () => { const v = Number(i.value); if (v > 0) dash.setParams({ target_roas: v }); }); });
document.querySelectorAll('#p_breakeven').forEach((i) => { i.value = P().breakeven_roas ?? 2; i.addEventListener('change', () => { const v = Number(i.value); if (v > 0) dash.setParams({ breakeven_roas: v }); }); });
const bk = (name, f) => dash.draw(name, (el) => { const k = dash.data('kpi'); if (k.status !== 'loading') el.classList.remove('dash-skeleton'); el.textContent = k.status === 'ok' && k.data[0] ? f(k.data[0]) : '—'; });
bk('b_risk', (k) => String(k.at_risk)); bk('b_agrisk', (k) => String(k.ag_at_risk)); bk('b_capped', (k) => String(k.capped)); bk('b_lost', (k) => NH.inr(k.lost));
dash.draw('snap_date', (el) => { const a = dash.data('adgroups'); el.textContent = ok('adgroups') && a.data[0] ? NH.day(a.data[0].as_of) : '—'; });
const actCls = (a) => (/^Top up now|^Out of budget: top up$|raise limit/.test(a) ? 'pill bad' : /this week|Under-spending/.test(a) ? 'pill warn' : a === 'OK' ? 'muted' : 'pill');
dash.draw('t_agb', (tb) => {
  const f = dash.data('ag_budget'); if (f.status !== 'ok') { NH.msg(tb, NH.state(f.status), 11); return; }
  const o = (x) => (x.status === 'Budget Exhausted' ? -2 : /raise limit/.test(x.action) ? -1 : x.days_left === null ? 1e5 : x.days_left);
  tb.replaceChildren();
  for (const x of f.data.slice().sort((a, b) => o(a) - o(b))) {
    const tr = tb.insertRow(); tr.dataset.key = x.adgroup_id;
    NH.td(tr, x.adgroup); NH.td(tr, x.campaign); NH.td(tr, NH.inr(x.daily_limit), 'num'); NH.td(tr, NH.inr(x.avg_spend7), 'num');
    const u = NH.td(tr, NH.pc0(x.limit_use), 'num'); if (x.limit_use !== null) u.classList.add(x.limit_use >= 90 ? 'bad' : x.limit_use >= 70 ? 'warn' : 'muted');
    NH.td(tr, String(x.days_at_limit7), 'num'); NH.td(tr, NH.inr(x.adgroup_balance), 'num'); NH.td(tr, NH.inr(x.campaign_balance), 'num');
    const d = NH.td(tr, x.days_left === null ? '—' : x.days_left.toFixed(1), 'num'); if (x.days_left !== null) d.classList.add(x.days_left <= 3 ? 'bad' : x.days_left <= 7 ? 'warn' : 'muted');
    NH.td(tr, NH.x1(x.roas30), 'num'); NH.pill(NH.td(tr, ''), x.action, actCls(x.action));
  }
});
dash.draw('t_runway', (tb) => {
  const f = dash.data('runway'); if (f.status !== 'ok') { NH.msg(tb, NH.state(f.status), 7); return; }
  const o = (x) => (x.status === 'Budget Met' ? -1 : x.status !== 'Live' ? 1e6 : x.days_left === null ? 1e5 : x.days_left);
  tb.replaceChildren();
  for (const x of f.data.slice().sort((a, b) => o(a) - o(b))) {
    const tr = tb.insertRow(); tr.dataset.key = x.campaign_id;
    NH.td(tr, x.campaign); NH.td(tr, x.status); NH.td(tr, NH.inr(x.balance), 'num'); NH.td(tr, NH.inr(x.avg_spend7), 'num');
    const d = NH.td(tr, x.days_left === null ? '—' : x.days_left.toFixed(1), 'num'); if (x.status === 'Live' && x.days_left !== null) d.classList.add(x.days_left <= 3 ? 'bad' : x.days_left <= 7 ? 'warn' : 'muted');
    NH.td(tr, NH.x1(x.roas30), 'num'); NH.pill(NH.td(tr, ''), x.action, actCls(x.action));
  }
});
dash.draw('log_camp', (sel) => {
  const keep = sel.value; sel.replaceChildren(new Option('Choose a campaign', ''), ...campList().map(([id, n]) => new Option(n, id))); sel.value = keep || '';
  sel.onchange = () => dash.draw('log_ag');
});
dash.draw('log_ag', (sel) => {
  const c = (document.querySelector('#logform select[name=campaign_id]') || {}).value || ''; const keep = sel.value;
  const ags = (dash.data('adgroups').data || []).filter((a) => a.campaign_id === c);
  sel.replaceChildren(new Option('Whole campaign', ''), ...ags.map((a) => new Option(a.adgroup + ' (limit ₹' + a.daily_limit + ')', a.adgroup_id)));
  sel.value = ags.some((a) => a.adgroup_id === keep) ? keep : '';
});
document.querySelectorAll('#logform').forEach((f) => {
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  f.querySelectorAll('input[name=date]').forEach((i) => { i.value = today; });
  f.querySelectorAll('select[name=by]').forEach((sel) => { const t = (window.META && META.team) || []; if (t.length) sel.replaceChildren(...t.concat(['Other']).map((n) => new Option(n))); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); const fd = new FormData(f); const cid = fd.get('campaign_id'), date = fd.get('date');
    if (!cid || !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return;
    const q = (v) => { v = String(v || '').replace(/[\r\n]+/g, ' '); return /[",]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const line = [date, cid, fd.get('adgroup_id') || '', fd.get('change_type'), fd.get('old_value'), fd.get('new_value'), fd.get('by'), (fd.get('note') || '').slice(0, 200)].map(q).join(',');
    let copied = true; try { await navigator.clipboard.writeText(line); } catch { copied = false; }
    document.querySelectorAll('#csvline').forEach((p) => { p.hidden = false; p.textContent = line; });
    document.querySelectorAll('#saved').forEach((p) => { p.hidden = false; p.textContent = (copied ? 'Copied. ' : 'Copy the line above. ') + 'Paste it as a new last line in changes.csv on GitHub and commit; it shows here after the next daily update.'; });
    const repo = (window.META && META.github_repo) || '';
    if (/^[\w.-]+\/[\w.-]+$/.test(repo) && !repo.startsWith('YOUR-')) window.open('https://github.com/' + repo + '/edit/main/changes.csv', '_blank', 'noopener');
  });
});
dash.draw('t_impact', (tb) => {
  const r = dash.data('impact'); if (r.status !== 'ok') { NH.msg(tb, NH.state(r.status), 12); return; }
  tb.replaceChildren(); if (!r.data.length) { NH.msg(tb, 'No changes logged yet. Log your next budget change above and its result appears here.', 12); return; }
  for (const x of r.data) {
    const tr = tb.insertRow(); tr.dataset.key = x.id;
    NH.td(tr, NH.day(x.date)); const c = NH.td(tr, x.campaign); c.title = x.note || ''; NH.td(tr, x.adgroup || '—'); NH.td(tr, x.change + (x.by ? ' · ' + x.by : ''));
    NH.td(tr, NH.inr(x.spend_before), 'num'); NH.td(tr, NH.inr(x.spend_after), 'num'); NH.td(tr, NH.inr(x.rev_before), 'num'); NH.td(tr, NH.inr(x.rev_after), 'num'); NH.td(tr, NH.x1(x.marginal_roas), 'num');
    NH.td(tr, x.read, x.read === 'Final' ? '' : 'muted');
    NH.pill(NH.td(tr, ''), x.verdict, /^Scale|Good cut/.test(x.verdict) ? 'pill good' : /^Revert|cost revenue/.test(x.verdict) ? 'pill bad' : /^Hold|wasn't/.test(x.verdict) ? 'pill warn' : 'muted');
    NH.td(tr, x.by ? '' : '');
  }
});
dash.draw('t_stops', (tb) => {
  const r = dash.data('stops'); if (r.status !== 'ok') { NH.msg(tb, NH.state(r.status), 9); return; }
  tb.replaceChildren();
  for (const x of r.data) {
    const tr = tb.insertRow(); tr.dataset.key = x.key;
    NH.td(tr, x.campaign); NH.td(tr, NH.day(x.from)); NH.td(tr, NH.day(x.to)); NH.td(tr, String(x.days), 'num');
    NH.td(tr, NH.inr(x.rev_day_before), 'num'); NH.td(tr, NH.inr(x.est_lost), 'num'); NH.td(tr, NH.inr(x.rev_day_after), 'num'); NH.td(tr, NH.x1(x.roas_before), 'num'); NH.td(tr, NH.x1(x.roas_after), 'num');
  }
});
