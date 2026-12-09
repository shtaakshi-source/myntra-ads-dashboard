// Overview, action list, automatic change tracking and keyword overlaps.
// Loaded after core.js and ui.js; uses the same dash runtime and NH helpers.

(() => {
const P = () => dash.params();
const TGT = () => Number(P().target_roas ?? 3);
const BE = () => Number(P().breakeven_roas ?? 2);
const endOf = (daily) => daily.reduce((m, r) => (r.date > m ? r.date : m), '');
const inWin = (d, a, b) => d >= a && d <= b;
const sumWin = (rows, a, b) => {
  const o = { spend: 0, clicks: 0, units: 0, revenue: 0, impressions: 0, days: 0 };
  const seen = new Set();
  for (const r of rows) if (inWin(r.date, a, b)) { o.spend += +r.spend; o.clicks += +r.clicks; o.units += +r.units; o.revenue += +r.revenue; o.impressions += +r.impressions; seen.add(r.date); }
  return o;
};
const nDays = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5) + 1;
const half = (v) => Math.floor(v * 2) / 2;

// status of a ROAS value against the target / break-even set in the Budget tab
NH.health = (roas) => (roas === null || roas === undefined || isNaN(roas) ? 'none' : roas >= TGT() ? 'good' : roas >= BE() ? 'ok' : 'bad');
NH.healthLabel = { good: 'On target', ok: 'Below target', bad: 'Below break-even', none: 'No spend' };
NH.roasCell = (tr, v) => {
  const h = NH.health(v); const td = NH.td(tr, '', 'num');
  const s = document.createElement('span'); s.className = 'rb rb-' + h; s.textContent = (h === 'good' ? '▲ ' : h === 'bad' ? '▼ ' : '') + NH.x(v);
  s.title = NH.healthLabel[h]; td.appendChild(s); return td;
};
NH.tag = (el, text, kind) => { const s = document.createElement('span'); s.className = 'tag tag-' + kind; s.textContent = text; el.appendChild(s); return s; };
NH.el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

// ---------- automatic change log (from daily settings snapshots) ----------
dash.calc('auto_impact', {
  title: 'Changes detected and their effect',
  description: 'Bid, max-CPC, daily-limit, budget and status changes found by comparing the settings Myntra reported on two update days. Before = the 7 data days up to the earlier snapshot. After = up to 7 data days starting two days after the later snapshot (the days in between may be partly before, partly after the change, so they are left out).',
  inputs: ['settings_changes', 'ag_daily'],
  fn: (changes, daily) => {
    const end = endOf(daily); const be = BE(), tgt = TGT(); const p = P();
    const out = [];
    for (const c of changes) {
      if (p.camp && c.campaign_id !== p.camp) continue;
      if (p.ag && c.adgroup_id && c.adgroup_id !== p.ag) continue;
      const rows = daily.filter((r) => (c.adgroup_id ? r.adgroup_id === c.adgroup_id : r.campaign_id === c.campaign_id));
      const b1 = NH.add(c.seen_before, -6), b2 = c.seen_before;
      const a1 = NH.add(c.seen_after, 2); const a2 = (() => { const x = NH.add(a1, 6); return x < end ? x : end; })();
      const B = sumWin(rows, b1, b2), nb = nDays(b1, b2);
      const na = a2 >= a1 ? nDays(a1, a2) : 0; const A = na ? sumWin(rows, a1, a2) : null;
      const per = (o, n) => (o && n ? { spend: o.spend / n, clicks: o.clicks / n, units: o.units / n, revenue: o.revenue / n, cpc: o.clicks ? o.spend / o.clicks : null, roas: o.spend ? o.revenue / o.spend : null } : null);
      const pb = per(B, nb), pa = per(A, na);
      let read, verdict = '', kind = 'none';
      if (!na) read = 'Waiting: first full day after is ' + NH.day(a1);
      else read = (na < 3 ? 'Too early for a verdict · ' : na < 7 || nDays(a2, end) <= 5 ? 'Early read · ' : 'Final · ') + na + ' full day' + (na > 1 ? 's' : '') + ' after';
      const budgetOnly = c.changes.every((x) => /budget|Status/i.test(x.field));
      if (pa && pb && na < 3) { verdict = ''; kind = 'none'; }
      else if (pa && pb && budgetOnly) { verdict = pa.spend > 0.5 * pb.spend ? 'Kept spending after the change' : 'Spending dropped after the change'; kind = 'none'; }
      else if (pa && pb) {
        const ds = pa.spend - pb.spend, dr = pa.revenue - pb.revenue, du = pa.units - pb.units;
        if (Math.abs(ds) < 20) { verdict = 'Spend barely moved'; kind = 'none'; }
        else if (ds < 0) {
          const lostPerSaved = -dr / -ds; // revenue given up per ₹ saved
          if (dr >= 0) { verdict = 'Saved ' + NH.inr(-ds) + '/day with no revenue lost'; kind = 'good'; }
          else if (lostPerSaved < be) { verdict = 'Saved ' + NH.inr(-ds) + '/day, gave up ' + NH.inr(-dr) + ' revenue (' + lostPerSaved.toFixed(1) + '× per ₹ saved): worth it'; kind = 'good'; }
          else { verdict = 'Cut too deep: gave up ' + lostPerSaved.toFixed(1) + '× revenue per ₹ saved, ' + NH.num(-du) + ' units/day lost'; kind = 'bad'; }
        } else {
          const m = dr / ds;
          verdict = 'Extra ' + NH.inr(ds) + '/day returned ' + (isFinite(m) ? m.toFixed(1) + '×' : '—') + (m >= tgt ? ': working' : m >= be ? ': above break-even' : ': not paying back');
          kind = m >= tgt ? 'good' : m >= be ? 'ok' : 'bad';
        }
      }
      out.push({ id: c.id, level: c.level, campaign_id: c.campaign_id, campaign: c.campaign, adgroup_id: c.adgroup_id, adgroup: c.adgroup,
        seen_before: c.seen_before, seen_after: c.seen_after, changes: c.changes, before: pb, after: pa, after_days: na, after_from: a1, read, verdict, kind });
    }
    return out.sort((a, b) => (a.seen_after < b.seen_after ? 1 : a.seen_after > b.seen_after ? -1 : (b.before?.spend || 0) - (a.before?.spend || 0)));
  },
});

// ---------- what to do next ----------
dash.calc('actions', {
  title: 'What to do next',
  description: 'Suggestions from the last 14 days of data for each live ad group. Leak: ROAS below break-even on ₹1,000+ spend (suggested bid = revenue per click ÷ break-even ROAS). Grow: ROAS at or above target and at the daily limit 3+ of the last 7 days. Budget: balance runs out within 5 days with ROAS above break-even. Stopped: spent ₹150+/day the week before and almost nothing in the last 2 days.',
  inputs: ['ag_daily', 'adgroups', 'ag_budget', 'runway', 'settings_changes'],
  fn: (daily, adgroups, agb, runway, changes) => {
    const p = P(); const tgt = TGT(), be = BE(); const end = endOf(daily); const s14 = NH.add(end, -13), s7 = NH.add(end, -6);
    const by = {}; for (const r of daily) if (r.date >= NH.add(end, -20)) (by[r.adgroup_id] || (by[r.adgroup_id] = [])).push(r);
    const recent = {}; for (const c of changes) if (c.adgroup_id && c.seen_after >= NH.add(end, -10)) { const f = c.changes.find((x) => x.field === 'Bid' || x.field === 'Daily limit'); if (f) recent[c.adgroup_id] = { ...f, when: c.seen_after }; }
    const out = [];
    for (const a of adgroups) {
      if (p.camp && a.campaign_id !== p.camp) continue; if (p.ag && a.adgroup_id !== p.ag) continue;
      const rows = by[a.adgroup_id] || [];
      const w = sumWin(rows, s14, end); const roas = w.spend ? w.revenue / w.spend : null; const rpc = w.clicks ? w.revenue / w.clicks : 0;
      const bid = a.search_bid ?? a.max_cpc; const name = { campaign: a.campaign, adgroup: a.adgroup, campaign_id: a.campaign_id, adgroup_id: a.adgroup_id };
      const rc = recent[a.adgroup_id]; const note = rc ? rc.field + ' changed ' + NH.inr(rc.old) + ' → ' + NH.inr(rc.new) + ' (seen ' + NH.day(rc.when) + '): give it a week before changing again' : '';
      const live = a.status === 'Live';
      // stopped serving
      const before = sumWin(rows, NH.add(end, -8), NH.add(end, -2)), last2 = sumWin(rows, NH.add(end, -1), end);
      if (before.spend / 7 >= 150 && last2.spend / 2 < 0.1 * (before.spend / 7)) {
        const why = a.status !== 'Live' ? 'status is ' + a.status : rc && rc.new < rc.old ? 'bid was cut to ' + NH.inr(rc.new) + ', probably below what wins auctions' : 'check status, balance and stock';
        out.push({ ...name, type: 'stopped', sev: 'warn', title: 'Stopped serving', reason: 'Spent ' + NH.inr(before.spend / 7) + '/day the week before at ' + NH.x(before.spend ? before.revenue / before.spend : null) + ' ROAS, almost nothing in the last 2 days. ' + (why[0].toUpperCase() + why.slice(1)) + '.',
          action: before.revenue / Math.max(before.spend, 1) >= be ? (/exhausted|budget/i.test(a.status) ? 'Top up its budget: it was profitable' : 'Restore it: it was profitable') : 'Fine to leave off: it was below break-even',
          impact: Math.round((before.revenue / 7) * 30), impact_label: 'revenue/month it was bringing', note: '' });
        continue;
      }
      if (!live) continue;
      if (w.spend >= 1000 && roas !== null && roas < be) {
        const sugg = half(rpc / be);
        const act = w.units === 0 ? 'No sales in 14 days: cut the bid to the minimum and remove its keywords'
          : sugg < 3 ? 'Bid would need to be ~' + NH.rs2(sugg) + ' to break even: drop to the minimum or remove its weak keywords'
          : 'Lower bid ' + (bid ? NH.inr(bid) + ' → ' : 'to ') + NH.rs2(sugg);
        out.push({ ...name, type: 'leak', sev: roas < 1 ? 'bad' : 'warn', title: roas < 1 ? 'Losing money' : 'Below break-even',
          reason: NH.inr(w.spend) + ' spent in 14 days for ' + NH.inr(w.revenue) + ' (' + NH.x(roas) + '). Earns ' + NH.rs2(rpc) + ' per click, pays ' + NH.rs2(w.clicks ? w.spend / w.clicks : null) + '.',
          action: act, impact: Math.round(((w.spend - w.revenue / be) * 30) / 14), impact_label: 'spend/month above break-even', note });
        continue;
      }
      const g = agb.find((x) => x.adgroup_id === a.adgroup_id);
      if (g && roas !== null && roas >= tgt && w.spend >= 700 && g.days_at_limit7 >= 3) {
        const nl = Math.round((a.daily_limit * 1.25) / 50) * 50;
        out.push({ ...name, type: 'grow', sev: 'good', title: 'Capped by its daily limit', reason: 'Hit its ' + NH.inr(a.daily_limit) + ' limit on ' + g.days_at_limit7 + ' of the last 7 days at ' + NH.x(roas) + ' ROAS.',
          action: 'Raise daily limit ' + NH.inr(a.daily_limit) + ' → ' + NH.inr(nl), impact: Math.round((nl - a.daily_limit) * 30 * roas), impact_label: 'extra revenue/month if ROAS holds', note });
        continue;
      }
      if (g && roas !== null && roas >= tgt * 1.2 && w.spend >= 1000 && g.limit_use !== null && g.limit_use < 50 && a.targeting !== 'Brand protection') {
        const nb = bid ? half(bid * 1.15) : null;
        out.push({ ...name, type: 'grow', sev: 'good', title: 'Room to bid up', reason: 'ROAS ' + NH.x(roas) + ' and using only ' + NH.pc0(g.limit_use) + ' of its daily limit: it is winning too few auctions.',
          action: nb ? 'Raise bid ' + NH.inr(bid) + ' → ' + NH.rs2(nb) + ' (+15%)' : 'Raise bid ~15%', impact: Math.round(((w.spend * 0.3) / 14) * 30 * Math.min(roas, tgt)), impact_label: 'extra revenue/month (est., +30% volume at target ROAS)', note });
        continue;
      }
      if (g && g.days_left !== null && g.days_left <= 5 && roas !== null && roas >= be) {
        out.push({ ...name, type: 'budget', sev: 'warn', title: 'Budget runs out in ' + g.days_left + ' days', reason: NH.inr(Math.min(g.adgroup_balance, g.campaign_balance ?? g.adgroup_balance)) + ' left at ' + NH.inr(g.avg_spend7) + '/day, ROAS ' + NH.x(roas) + '.',
          action: 'Top up ' + (g.adgroup_balance <= (g.campaign_balance ?? Infinity) ? 'the ad group' : 'the campaign'), impact: Math.round((w.revenue / 14) * 7), impact_label: 'revenue/week at stake', note });
      }
    }
    for (const c of runway) {
      if (p.camp && c.campaign_id !== p.camp) continue;
      if (c.status === 'Live' && c.days_left !== null && c.days_left <= 5 && c.roas30 !== null && c.roas30 >= be && !out.some((o) => o.type === 'budget' && o.campaign_id === c.campaign_id))
        out.push({ campaign: c.campaign, adgroup: '', campaign_id: c.campaign_id, adgroup_id: '', type: 'budget', sev: 'warn', title: 'Campaign budget runs out in ' + c.days_left + ' days',
          reason: NH.inr(c.balance) + ' left at ' + NH.inr(c.avg_spend7) + '/day, 30-day ROAS ' + NH.x(c.roas30) + '.', action: 'Top up the campaign', impact: Math.round(c.avg_spend7 * c.roas30 * 7), impact_label: 'revenue/week at stake', note: '' });
    }
    const order = { leak: 0, stopped: 1, budget: 2, grow: 3 };
    return out.sort((a, b) => b.impact - a.impact || order[a.type] - order[b.type]);
  },
});

// ---------- keywords in more than one campaign ----------
dash.calc('kw_overlap', {
  title: 'Keywords in more than one campaign',
  description: 'Keywords (spelling and spacing ignored) bought by ad groups in two or more campaigns over the chosen window. Keep = the campaign whose copy has the best ROAS (10+ clicks), otherwise the most impressions.',
  inputs: ['keywords', 'adgroups'],
  fn: (kw, adgroups) => {
    const win = P().kwwin || '30d'; const ag = {}; for (const a of adgroups) ag[a.adgroup_id] = a; const p = P();
    const by = {};
    for (const r of kw) {
      if (r.window !== win || !ag[r.adgroup_id]) continue;
      const a = ag[r.adgroup_id]; const n = r.keyword.toLowerCase().replace(/[^a-z0-9]/g, '');
      const g = by[n] || (by[n] = {}); const c = g[a.campaign_id] || (g[a.campaign_id] = { campaign_id: a.campaign_id, campaign: a.campaign, adgroups: new Set(), spellings: new Set(), impressions: 0, clicks: 0, spend: 0, units: 0, revenue: 0 });
      c.adgroups.add(a.adgroup); c.spellings.add(r.keyword); c.impressions += r.impressions; c.clicks += r.clicks; c.spend += r.spend; c.units += r.units; c.revenue += r.revenue;
    }
    const out = [];
    for (const n in by) {
      const cs = Object.values(by[n]); if (cs.length < 2) continue;
      if (p.camp && !cs.some((c) => c.campaign_id === p.camp)) continue;
      const scored = cs.filter((c) => c.clicks >= 10);
      const keep = (scored.length ? scored.sort((a, b) => b.revenue / Math.max(b.spend, 1) - a.revenue / Math.max(a.spend, 1))[0] : cs.sort((a, b) => b.impressions - a.impressions)[0]).campaign_id;
      const best = cs.find((c) => c.campaign_id === keep); const allWeak = best && best.spend > 0 && best.revenue / best.spend < BE();
      const tot = cs.reduce((t, c) => ({ spend: t.spend + c.spend, impressions: t.impressions + c.impressions }), { spend: 0, impressions: 0 });
      for (const c of cs.sort((a, b) => b.impressions - a.impressions)) out.push({ key: n + '|' + c.campaign_id, group: n, keyword: [...c.spellings].join(' / '), campaign: c.campaign, campaign_id: c.campaign_id, adgroups: [...c.adgroups].join(', '),
        impressions: c.impressions, clicks: c.clicks, spend: Math.round(c.spend), cpc: c.clicks ? c.spend / c.clicks : null, units: c.units, roas: c.spend ? c.revenue / c.spend : null,
        keep: c.campaign_id === keep, weak: allWeak, group_spend: tot.spend, group_impr: tot.impressions });
    }
    return out.sort((a, b) => b.group_spend - a.group_spend || (a.group < b.group ? -1 : a.group > b.group ? 1 : b.keep - a.keep));
  },
});

// ================= drawings =================
const ok = (id) => dash.data(id).status === 'ok';

// selection label used by several headings
const selLabel = () => {
  const p = P(); const ags = dash.data('adgroups').data || [];
  const a = ags.find((x) => x.adgroup_id === p.ag), c = ags.find((x) => x.campaign_id === p.camp);
  return a ? a.campaign + ' › ' + a.adgroup : c ? c.campaign : 'Whole account';
};
dash.draw('sel_label', (el) => { el.textContent = selLabel(); });
dash.draw('ov_period', (el) => {
  const k = dash.data('funnel_kpi'), pr = dash.data('period'); if (!ok('funnel_kpi') || !ok('period')) { el.textContent = '—'; return; }
  const r = pr.data[0], q = k.data[0];
  el.textContent = NH.day(r.from) + ' – ' + NH.day(r.to) + ' (' + r.days + ' day' + (r.days > 1 ? 's' : '') + ') vs ' + NH.day(q.prev_from) + ' – ' + NH.day(q.prev_to);
});

// hero tiles with sparkline
const spark = (box, vals, color) => {
  box.replaceChildren(); if (vals.length < 2) return;
  const W = box.clientWidth || 160, H = 34; const x = d3.scaleLinear().domain([0, vals.length - 1]).range([2, W - 4]);
  const ext = d3.extent(vals.filter((v) => v !== null)); const y = d3.scaleLinear().domain(ext[0] === ext[1] ? [ext[0] - 1, ext[1] + 1] : ext).range([H - 4, 4]);
  const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('aria-hidden', 'true');
  svg.append('path').datum(vals).attr('d', d3.line().defined((v) => v !== null).x((v, i) => x(i)).y((v) => y(v))).style('fill', 'none').style('stroke', color).style('stroke-width', 2).style('stroke-linecap', 'round');
  const li = vals.length - 1; if (vals[li] !== null) svg.append('circle').attr('cx', x(li)).attr('cy', y(vals[li])).attr('r', 3).style('fill', color);
};
const hero = (key, field, fmt, goodUp, color) => {
  dash.draw('hv_' + key, (el) => { const k = dash.data('funnel_kpi'); if (k.status !== 'loading') el.classList.remove('dash-skeleton'); el.textContent = ok('funnel_kpi') && k.data[0] ? fmt(k.data[0][field]) : '—'; });
  dash.draw('hd_' + key, (el) => {
    el.replaceChildren(); const k = dash.data('funnel_kpi'); if (!ok('funnel_kpi') || !k.data[0]) return;
    const cur = k.data[0][field], prev = k.data[0]['prev_' + field]; const ch = NH.pct(cur, prev);
    const chip = NH.el('span', 'delta ' + (ch === null || ch === 0 ? 'flat' : (ch > 0) === goodUp ? 'up-good' : 'up-bad'), ch === null ? '—' : (ch > 0 ? '▲ ' : ch < 0 ? '▼ ' : '') + Math.abs(ch) + '%');
    el.append(chip, NH.el('span', 'muted', ' vs ' + fmt(prev)));
  });
  dash.draw('hs_' + key, (box) => { const f = dash.data('funnel_days'); if (!ok('funnel_days')) { box.replaceChildren(); return; } spark(box, f.data.slice().reverse().map((r) => r[field]), color); });
};
hero('spend', 'spend', NH.inr, false, 'var(--series-2)');
hero('rev', 'revenue', NH.inr, true, 'var(--series-1)');
hero('roas', 'roas', NH.x, true, 'var(--color-fg)');
hero('units', 'units', NH.num, true, 'var(--series-3)');
hero('cpc', 'cpc', NH.rs2, false, 'var(--color-fg-muted)');
hero('cvr', 'cvr', NH.pc, true, 'var(--color-fg-muted)');
dash.draw('hb_roas', (el) => {
  el.replaceChildren(); const k = dash.data('funnel_kpi'); if (!ok('funnel_kpi') || !k.data[0]) return;
  const h = NH.health(k.data[0].roas); NH.tag(el, (h === 'good' ? '▲ ' : h === 'bad' ? '▼ ' : '') + NH.healthLabel[h], h === 'good' ? 'good' : h === 'bad' ? 'bad' : 'warn');
  el.append(NH.el('span', 'muted', ' target ' + NH.x1(TGT()) + ' · break-even ' + NH.x1(BE())));
});

// plan pace strip
const meter = (el, label, pace, sub) => {
  const w = NH.el('div', 'meter'); const top = NH.el('div', 'meter-top'); top.append(NH.el('span', 'meter-k', label), NH.el('span', 'meter-v ' + (pace === null ? 'muted' : pace > 115 || pace < 85 ? 'warn' : 'good'), pace === null ? '—' : pace + '% of plan pace'));
  const track = NH.el('div', 'track'); const fill = NH.el('div', 'fill ' + (pace === null ? '' : pace > 115 || pace < 85 ? 'fill-warn' : 'fill-good')); fill.style.width = Math.min(100, (pace || 0) / 1.5) + '%';
  const mark = NH.el('div', 'mark'); mark.style.left = (100 / 1.5) + '%'; mark.title = '100% = on plan'; track.append(fill, mark);
  w.append(top, track, NH.el('div', 'muted', sub)); el.appendChild(w);
};
dash.draw('ov_plan', (el) => {
  el.replaceChildren(); const k = dash.data('plan_kpi'), pm = dash.data('plan_month');
  if (dash.data('plan').status === 'missing') { el.append(NH.el('p', 'muted', 'No monthly plan loaded. Put it in the plans folder (see the Plan vs actual tab).')); return; }
  if (!ok('plan_kpi') || !k.data[0] || !pm.data[0]) { el.append(NH.el('p', 'muted', NH.state(k.status) || '—')); return; }
  const q = k.data[0], m = pm.data[0];
  const head = NH.el('div', 'row between'); head.append(NH.el('h3', '', m.label + ' plan · day ' + m.elapsed + ' of ' + m.days_in_month), NH.el('button', 'link', 'Open plan vs actual →')); head.lastChild.type = 'button'; head.lastChild.onclick = () => NH.go('plan');
  el.appendChild(head);
  const grid = NH.el('div', 'meters');
  meter(grid, 'Spend', q.spend_pace, NH.inr(q.act_spend) + ' so far · projected ' + NH.inr(q.proj_spend) + ' vs ' + NH.inr(q.plan_spend) + ' plan');
  meter(grid, 'Revenue', q.rev_pace, NH.inr(q.act_revenue) + ' so far · plan ' + NH.inr(q.plan_revenue) + ' (last ~5 days still filling)');
  meter(grid, 'Units', q.units_pace, NH.num(q.act_units) + ' so far · plan ' + NH.num(q.plan_units));
  el.appendChild(grid);
});

// ROAS by day with target / break-even and the still-filling band
dash.draw('ov_roas', (box) => {
  const f = dash.data('funnel_days'); box.replaceChildren();
  if (!ok('funnel_days') || !f.data.length) { box.append(NH.el('p', 'empty', NH.state(f.status) || 'No data for this selection.')); return; }
  const rows = f.data.slice().reverse().map((r) => ({ ...r, t: new Date(r.date + 'T00:00:00Z') }));
  const end = (dash.data('period').data[0] || {}).data_end;
  const W = box.clientWidth || 600, H = 300, m = { t: 14, r: 112, b: 26, l: 44 };
  const x = rows.length > 1 ? d3.scaleUtc().domain(d3.extent(rows, (r) => r.t)).range([m.l, W - m.r]) : d3.scaleUtc().domain([rows[0].t, new Date(+rows[0].t + 864e5)]).range([m.l, W - m.r]);
  const ymax = Math.max(TGT() * 1.25, d3.max(rows, (r) => r.roas || 0)); const y = d3.scaleLinear().domain([0, ymax]).nice().range([H - m.b, m.t]);
  const svg = d3.select(box).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'ROAS by day against the target and break-even ROAS');
  const fillFrom = end ? new Date(NH.add(end, -4) + 'T00:00:00Z') : null;
  if (fillFrom && fillFrom <= rows[rows.length - 1].t) {
    const x0 = Math.max(m.l, x(fillFrom) - (rows.length > 1 ? (x(rows[1].t) - x(rows[0].t)) / 2 : 0));
    svg.append('rect').attr('x', x0).attr('y', m.t).attr('width', W - m.r - x0 + 6).attr('height', H - m.t - m.b).style('fill', 'var(--color-panel)');
    svg.append('text').attr('x', x0 + 4).attr('y', m.t + 11).text('revenue still filling in');
  }
  svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat((v) => v + '×')).call((g) => { g.select('.domain').remove(); g.selectAll('line').style('stroke', 'var(--cds-chart-grid)'); });
  svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(Math.max(2, Math.min(rows.length, Math.floor(W / 80)))).tickFormat(d3.utcFormat('%-d %b')).tickSizeOuter(0)).call((g) => g.selectAll('line,path').style('stroke', 'var(--cds-chart-axis)'));
  for (const [v, lab] of [[TGT(), 'Target ' + NH.x1(TGT())], [BE(), 'Break-even ' + NH.x1(BE())]]) {
    svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(v)).attr('y2', y(v)).style('stroke', 'var(--cds-chart-reference)').style('stroke-dasharray', '4 4');
    svg.append('text').attr('x', W - m.r + 6).attr('y', y(v) + 4).text(lab);
  }
  svg.append('path').datum(rows).attr('d', d3.line().defined((r) => r.roas !== null).x((r) => x(r.t)).y((r) => y(r.roas))).style('fill', 'none').style('stroke', 'var(--series-1)').style('stroke-width', 2);
  svg.append('g').selectAll('circle').data(rows.filter((r) => r.roas !== null)).join('circle').attr('cx', (r) => x(r.t)).attr('cy', (r) => y(r.roas)).attr('r', rows.length > 45 ? 0 : 4)
    .style('fill', (r) => (r.roas >= TGT() ? 'var(--color-ok)' : r.roas < BE() ? 'var(--color-bad)' : 'var(--series-1)')).style('stroke', 'var(--color-card)').style('stroke-width', 2);
  const tip = NH.el('div', 'tip'); tip.hidden = true; box.appendChild(tip);
  const guide = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-axis)').style('opacity', 0);
  const bis = d3.bisector((r) => r.t).center;
  svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).style('fill', 'transparent')
    .on('pointermove', (ev) => {
      const [px] = d3.pointer(ev); const r = rows[bis(rows, x.invert(px))]; if (!r) return;
      guide.attr('x1', x(r.t)).attr('x2', x(r.t)).style('opacity', 1); tip.replaceChildren();
      for (const s of [NH.dayw(r.date), 'ROAS ' + NH.x(r.roas) + ' · ' + NH.healthLabel[NH.health(r.roas)], 'Spend ' + NH.inr(r.spend) + ' · revenue ' + NH.inr(r.revenue), NH.num(r.units) + ' units · CPC ' + NH.rs2(r.cpc) + ' · CVR ' + NH.pc(r.cvr)]) tip.appendChild(NH.el('div', '', s));
      tip.hidden = false; const tw = tip.offsetWidth; let left = x(r.t) + 10; if (left + tw > W) left = x(r.t) - tw - 10; tip.style.left = Math.max(0, left) + 'px'; tip.style.top = m.t + 'px';
    })
    .on('pointerleave', () => { tip.hidden = true; guide.style('opacity', 0); });
});

// where the money goes: campaigns ranked by spend, coloured by ROAS health
dash.draw('ov_mix', (el) => {
  el.replaceChildren(); const f = dash.data('funnel');
  if (!ok('funnel')) { el.append(NH.el('p', 'empty', NH.state(f.status))); return; }
  const p = P(); const lvl = p.camp ? 'adgroup' : 'campaign';
  const rows = f.data.filter((x) => x.level === lvl && x.spend > 0).sort((a, b) => b.spend - a.spend);
  if (!rows.length) { el.append(NH.el('p', 'empty', 'No spend in this period for this selection.')); return; }
  const tot = rows.reduce((s, r) => s + r.spend, 0); const show = rows.slice(0, 12); const rest = rows.slice(12);
  const restSpend = rows.slice(12).reduce((t, r) => t + r.spend, 0); const max = Math.max(show[0].spend, restSpend);
  const hdr = NH.el('div', 'mix-row mix-head'); hdr.append(NH.el('span', '', lvl === 'campaign' ? 'Campaign' : 'Ad group'), NH.el('span', '', 'Spend'), NH.el('span', 'num', 'Spend · share'), NH.el('span', 'num', 'ROAS'), NH.el('span', 'num', 'Units'));
  el.appendChild(hdr);
  const add = (name, r, onclick) => {
    const row = NH.el('div', 'mix-row' + (onclick ? ' click' : '')); const h = NH.health(r.roas);
    const bar = NH.el('div', 'mix-bar'); const b = NH.el('div', 'mix-fill mix-' + h); b.style.width = Math.max(1, (r.spend / max) * 100) + '%'; bar.append(b);
    const rb = NH.el('span', 'num'); const s = NH.el('span', 'rb rb-' + h, (h === 'good' ? '▲ ' : h === 'bad' ? '▼ ' : '') + NH.x(r.roas)); s.title = NH.healthLabel[h]; rb.appendChild(s);
    row.append(NH.el('span', 'mix-name', name), bar, NH.el('span', 'num mix-val', NH.inr(r.spend) + ' · ' + Math.round((r.spend / tot) * 100) + '%'), rb, NH.el('span', 'num', NH.num(r.units)));
    row.firstChild.title = name;
    if (onclick) { row.onclick = onclick; row.tabIndex = 0; row.onkeydown = (e) => { if (e.key === 'Enter') onclick(); }; }
    el.appendChild(row);
  };
  for (const r of show) add(lvl === 'campaign' ? r.campaign : r.adgroup, r, () => (lvl === 'campaign' ? dash.setParams({ camp: r.campaign_id, ag: '' }) : dash.setParams({ camp: r.campaign_id, ag: r.adgroup_id })));
  if (rest.length) { const o = rest.reduce((t, r) => ({ spend: t.spend + r.spend, revenue: t.revenue + r.revenue, units: t.units + r.units }), { spend: 0, revenue: 0, units: 0 }); o.roas = o.spend ? o.revenue / o.spend : null; add(rest.length + ' others', o, null); }
  const leak = rows.filter((r) => NH.health(r.roas) === 'bad'); const ls = leak.reduce((s, r) => s + r.spend, 0);
  el.appendChild(NH.el('p', 'muted foot', ls ? Math.round((ls / tot) * 100) + '% of spend (' + NH.inr(ls) + ') went to ' + leak.length + ' ' + (lvl === 'campaign' ? 'campaign' : 'ad group') + (leak.length > 1 ? 's' : '') + ' below break-even. Click a row to focus on it.' : 'Nothing below break-even in this period. Click a row to focus on it.'));
});

// action list
const ACT_KIND = { leak: ['Fix leaks', 'bad'], stopped: ['Stopped', 'warn'], budget: ['Budget', 'warn'], grow: ['Grow winners', 'good'] };
let actFilter = 'all', actAll = false;
dash.draw('ov_actions', (el) => {
  el.replaceChildren(); const a = dash.data('actions');
  if (!ok('actions')) { el.append(NH.el('p', 'empty', NH.state(a.status))); return; }
  const counts = { all: a.data.length }; for (const x of a.data) counts[x.type] = (counts[x.type] || 0) + 1;
  const chips = NH.el('div', 'chips');
  for (const k of ['all', 'leak', 'stopped', 'budget', 'grow']) {
    if (k !== 'all' && !counts[k]) continue;
    const b = NH.el('button', 'chip', (k === 'all' ? 'All' : ACT_KIND[k][0]) + ' · ' + (counts[k] || 0)); b.type = 'button'; b.setAttribute('aria-pressed', String(actFilter === k));
    b.onclick = () => { actFilter = k; actAll = false; dash.draw('ov_actions'); }; chips.appendChild(b);
  }
  el.appendChild(chips);
  const list = a.data.filter((x) => actFilter === 'all' || x.type === actFilter);
  if (!list.length) { el.append(NH.el('p', 'empty', 'Nothing to act on for this selection.')); return; }
  const ul = NH.el('ol', 'actions');
  for (const x of actAll ? list : list.slice(0, 8)) {
    const li = NH.el('li', 'act act-' + x.sev);
    const left = NH.el('div', 'act-main');
    const top = NH.el('div', 'act-top'); NH.tag(top, ACT_KIND[x.type][0], ACT_KIND[x.type][1]);
    const nm = NH.el('button', 'act-name link', x.adgroup ? x.adgroup : x.campaign); nm.type = 'button'; nm.title = 'Focus the dashboard on it';
    nm.onclick = () => dash.setParams({ camp: x.campaign_id, ag: x.adgroup_id || '' });
    top.append(nm); if (x.adgroup) top.append(NH.el('span', 'muted', ' in ' + x.campaign));
    left.append(top, NH.el('div', 'act-do', x.action), NH.el('div', 'act-why', x.title + '. ' + x.reason));
    if (x.note) left.append(NH.el('div', 'act-note', 'ⓘ ' + x.note));
    const right = NH.el('div', 'act-impact'); right.append(NH.el('div', 'act-amt', NH.inr(x.impact)), NH.el('div', 'muted', x.impact_label));
    li.append(left, right); ul.appendChild(li);
  }
  el.appendChild(ul);
  if (list.length > 8) { const b = NH.el('button', 'link', actAll ? 'Show top 8' : 'Show all ' + list.length); b.type = 'button'; b.onclick = () => { actAll = !actAll; dash.draw('ov_actions'); }; el.appendChild(b); }
});

// changes detected
const chText = (c) => c.changes.filter((x) => !(x.field === 'Max CPC' && c.changes.some((y) => y.field === 'Bid'))).map((x) => x.field + ' ' + (typeof x.old === 'number' ? NH.inr(x.old) + ' → ' + NH.inr(x.new) : x.old + ' → ' + x.new)).join(' · ');
const metric = (o, k) => (!o ? '—' : k === 'spend' || k === 'revenue' ? NH.inr(o[k]) : k === 'cpc' ? NH.rs2(o[k]) : k === 'roas' ? NH.x(o[k]) : (Math.round(o[k] * 10) / 10).toString());
const drawChanges = (tb, limit) => {
  const f = dash.data('auto_impact');
  if (dash.data('settings_changes').status === 'missing') { NH.msg(tb, 'No settings history yet. It builds up from the next daily update.', 9); return; }
  if (!ok('auto_impact')) { NH.msg(tb, NH.state(f.status), 9); return; }
  tb.replaceChildren(); const rows = limit ? f.data.slice(0, limit) : f.data;
  if (!rows.length) { NH.msg(tb, 'No changes detected for this selection.', 9); return; }
  for (const x of rows) {
    const tr = tb.insertRow(); tr.dataset.key = x.id;
    NH.td(tr, NH.day(NH.add(x.seen_before, 1)) + '–' + NH.day(NH.add(x.seen_after, 1)));
    const n = NH.td(tr, '', 'wrap'); n.append(NH.el('div', 'strong', x.adgroup || x.campaign), NH.el('div', 'muted', x.adgroup ? x.campaign : 'whole campaign'));
    NH.td(tr, chText(x), 'wrap');
    for (const k of ['spend', 'units', 'roas']) { const td = NH.td(tr, '', 'num'); td.append(NH.el('div', '', metric(x.before, k) + ' → ' + metric(x.after, k))); }
    NH.td(tr, metric(x.before, 'cpc') + ' → ' + metric(x.after, 'cpc'), 'num');
    const r = NH.td(tr, '', 'wrap'); r.append(NH.el('div', 'muted', x.read)); if (x.verdict) { const v = NH.el('div', 'verdict v-' + x.kind, x.verdict); r.append(v); }
  }
};
dash.draw('t_auto_ov', (tb) => drawChanges(tb, 6));
dash.draw('t_auto', (tb) => drawChanges(tb, 0));
dash.draw('ov_changes_more', (el) => { const f = dash.data('auto_impact'); el.hidden = !(ok('auto_impact') && f.data.length > 6); el.textContent = 'See all ' + (f.data || []).length + ' changes →'; el.onclick = () => NH.go('changes'); });

// keyword overlap table
dash.draw('t_overlap', (tb) => {
  const f = dash.data('kw_overlap'); if (!ok('kw_overlap')) { NH.msg(tb, NH.state(f.status), 10); return; }
  tb.replaceChildren(); if (!f.data.length) { NH.msg(tb, 'No keyword is bought in more than one campaign for this selection.', 10); return; }
  let last = '';
  for (const x of f.data) {
    const tr = tb.insertRow(); tr.dataset.key = x.key; if (x.group !== last) tr.className = 'grp-first';
    NH.td(tr, x.group !== last ? x.keyword : '', 'strong'); last = x.group;
    NH.td(tr, x.campaign); NH.td(tr, x.adgroups, 'wrap muted');
    NH.td(tr, NH.num(x.impressions), 'num'); NH.td(tr, NH.num(x.clicks), 'num'); NH.td(tr, NH.rs2(x.cpc), 'num'); NH.td(tr, NH.inr(x.spend), 'num'); NH.td(tr, NH.num(x.units), 'num');
    NH.roasCell(tr, x.roas);
    const c = NH.td(tr, ''); if (x.weak) NH.tag(c, x.keep ? 'Best copy, still below break-even' : 'Remove here', x.keep ? 'warn' : 'bad'); else NH.tag(c, x.keep ? 'Keep here' : 'Remove here', x.keep ? 'good' : 'bad');
  }
});
dash.draw('overlap_sum', (el) => {
  const f = dash.data('kw_overlap'); if (!ok('kw_overlap')) { el.textContent = ''; return; }
  const groups = new Set(f.data.map((x) => x.group)); const rm = f.data.filter((x) => !x.keep); const s = rm.reduce((t, x) => t + x.spend, 0); const r = rm.reduce((t, x) => t + (x.roas || 0) * x.spend, 0);
  el.textContent = groups.size + ' keywords are bought by more than one campaign. The copies marked "Remove here" spent ' + NH.inr(s) + ' in the window at ' + NH.x(s ? r / s : null) + ' ROAS.';
});
})();
