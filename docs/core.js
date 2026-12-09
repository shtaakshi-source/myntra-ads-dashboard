// ---------- loaders: JSON files written by build_v2.py ----------
['ag_daily', 'adgroups', 'campaigns', 'product_mix', 'keywords', 'search_terms'].forEach((id) =>
  dash.loader(id, { description: 'Reads the rows and notes from the JSON file', fn: ({ answer }) => ({ data: answer.rows, columns: Object.keys(answer.rows[0] || {}), meta: answer.meta }) }));

// ---------- the selected period ----------
dash.calc('period', {
  title: 'Selected period',
  description: 'The From/To dates picked at the top (default: the last 7 days of data), and the equally long period just before it.',
  inputs: ['ag_daily'],
  fn: (daily) => {
    const add = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const days = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5) + 1;
    let first = '9999', end = '';
    for (const r of daily) { if (r.date > end) end = r.date; if (r.date < first) first = r.date; }
    const p = dash.params();
    let to = /^\d{4}-\d{2}-\d{2}$/.test(p.to || '') ? p.to : end;
    let from = /^\d{4}-\d{2}-\d{2}$/.test(p.from || '') ? p.from : add(to, -6);
    if (to > end) to = end; if (from < first) from = first; if (from > to) from = to;
    const n = days(from, to);
    return [{ from, to, days: n, prev_from: add(from, -n), prev_to: add(from, -1), data_start: first, data_end: end }];
  },
});

// ---------- funnel: campaign + ad group totals for the period ----------
dash.calc('funnel', {
  title: 'Funnel by campaign and ad group',
  description: 'Impressions → clicks → units → revenue for the selected period, per campaign and per ad group, with daily-limit use. Filtered by the campaign / ad group picked at the top.',
  inputs: ['ag_daily', 'adgroups', 'period'],
  fn: (daily, adgroups, period) => {
    const pr = period[0]; const p = dash.params();
    const ag = {}; for (const a of adgroups) ag[a.adgroup_id] = a;
    const blank = () => ({ impressions: 0, clicks: 0, spend: 0, units: 0, revenue: 0, days_at_limit: 0, days_live: 0 });
    const byAg = {}, byC = {};
    for (const r of daily) {
      if (r.date < pr.from || r.date > pr.to) continue;
      if (p.camp && r.campaign_id !== p.camp) continue;
      if (p.ag && r.adgroup_id !== p.ag) continue;
      const a = byAg[r.adgroup_id] || (byAg[r.adgroup_id] = blank());
      a.impressions += +r.impressions; a.clicks += +r.clicks; a.spend += +r.spend; a.units += +r.units; a.revenue += +r.revenue;
      const lim = ag[r.adgroup_id] ? +ag[r.adgroup_id].daily_limit : 0;
      if (+r.spend > 0) a.days_live++;
      if (lim > 0 && +r.spend >= 0.9 * lim) a.days_at_limit++;
    }
    const fin = (o, extra) => {
      const roas = o.spend > 0 ? Math.round((o.revenue / o.spend) * 100) / 100 : null;
      return Object.assign(extra, {
        impressions: o.impressions, clicks: o.clicks, ctr: o.impressions > 0 ? Math.round((o.clicks / o.impressions) * 10000) / 100 : null,
        cpc: o.clicks > 0 ? Math.round((o.spend / o.clicks) * 100) / 100 : null, spend: Math.round(o.spend),
        units: o.units, cvr: o.clicks > 0 ? Math.round((o.units / o.clicks) * 10000) / 100 : null, revenue: Math.round(o.revenue), roas,
      });
    };
    const out = [];
    for (const id in byAg) {
      const a = byAg[id], meta = ag[id] || {}; const cid = meta.campaign_id || '';
      const c = byC[cid] || (byC[cid] = blank()); for (const k of ['impressions', 'clicks', 'spend', 'units', 'revenue']) c[k] += a[k];
      const lim = +meta.daily_limit || 0; const avg = a.spend / pr.days;
      out.push(fin(a, { key: id, level: 'adgroup', campaign_id: cid, campaign: meta.campaign || cid, adgroup_id: id, adgroup: meta.adgroup || id,
        status: meta.status || '', targeting: meta.targeting || '', daily_limit: lim, avg_spend_day: Math.round(avg),
        limit_use: lim > 0 ? Math.round((avg / lim) * 100) : null, days_at_limit: a.days_at_limit, style_ids: meta.style_ids || '' }));
    }
    for (const cid in byC) {
      const lim = adgroups.filter((a) => a.campaign_id === cid && a.status === 'Live').reduce((s, a) => s + +a.daily_limit, 0);
      const avg = byC[cid].spend / pr.days; const any = adgroups.find((a) => a.campaign_id === cid) || {};
      out.push(fin(byC[cid], { key: cid, level: 'campaign', campaign_id: cid, campaign: any.campaign || cid, adgroup_id: '', adgroup: '',
        status: '', targeting: '', daily_limit: lim, avg_spend_day: Math.round(avg), limit_use: lim > 0 ? Math.round((avg / lim) * 100) : null, days_at_limit: null, style_ids: '' }));
    }
    return out;
  },
});

// ---------- funnel: totals for the period vs the period before ----------
dash.calc('funnel_kpi', {
  title: 'Funnel totals',
  description: 'Totals for the selected period and selection, and the same for the equally long period before it.',
  inputs: ['ag_daily', 'period'],
  fn: (daily, period) => {
    const pr = period[0]; const p = dash.params();
    const t = { impressions: 0, clicks: 0, spend: 0, units: 0, revenue: 0 }, q = { impressions: 0, clicks: 0, spend: 0, units: 0, revenue: 0 };
    for (const r of daily) {
      if (p.camp && r.campaign_id !== p.camp) continue;
      if (p.ag && r.adgroup_id !== p.ag) continue;
      const o = r.date >= pr.from && r.date <= pr.to ? t : r.date >= pr.prev_from && r.date <= pr.prev_to ? q : null;
      if (!o) continue;
      o.impressions += +r.impressions; o.clicks += +r.clicks; o.spend += +r.spend; o.units += +r.units; o.revenue += +r.revenue;
    }
    const r2 = (x) => Math.round(x * 100) / 100;
    const f = (o, pre) => ({
      [pre + 'impressions']: o.impressions, [pre + 'clicks']: o.clicks, [pre + 'spend']: Math.round(o.spend), [pre + 'units']: o.units, [pre + 'revenue']: Math.round(o.revenue),
      [pre + 'ctr']: o.impressions ? r2((o.clicks / o.impressions) * 100) : null, [pre + 'cpc']: o.clicks ? r2(o.spend / o.clicks) : null,
      [pre + 'cvr']: o.clicks ? r2((o.units / o.clicks) * 100) : null, [pre + 'roas']: o.spend ? r2(o.revenue / o.spend) : null,
    });
    return [Object.assign({ from: pr.from, to: pr.to, prev_from: pr.prev_from, prev_to: pr.prev_to }, f(t, ''), f(q, 'prev_'))];
  },
});

// ---------- funnel: day by day for the selection ----------
dash.calc('funnel_days', {
  title: 'Funnel day by day',
  description: 'One row per day of the selected period for the selected campaign / ad group (or the whole account). Daily limit = sum of the live ad groups’ daily limits today.',
  inputs: ['ag_daily', 'adgroups', 'period'],
  fn: (daily, adgroups, period) => {
    const pr = period[0]; const p = dash.params();
    const lim = adgroups.filter((a) => (!p.camp || a.campaign_id === p.camp) && (!p.ag || a.adgroup_id === p.ag) && (p.ag || a.status === 'Live')).reduce((s, a) => s + +a.daily_limit, 0);
    const by = {};
    for (const r of daily) {
      if (r.date < pr.from || r.date > pr.to) continue;
      if (p.camp && r.campaign_id !== p.camp) continue;
      if (p.ag && r.adgroup_id !== p.ag) continue;
      const o = by[r.date] || (by[r.date] = { date: r.date, impressions: 0, clicks: 0, spend: 0, units: 0, revenue: 0 });
      o.impressions += +r.impressions; o.clicks += +r.clicks; o.spend += +r.spend; o.units += +r.units; o.revenue += +r.revenue;
    }
    const r2 = (x) => Math.round(x * 100) / 100;
    return Object.values(by).sort((a, b) => (a.date < b.date ? 1 : -1)).map((o) => ({
      date: o.date, impressions: o.impressions, clicks: o.clicks, ctr: o.impressions ? r2((o.clicks / o.impressions) * 100) : null,
      cpc: o.clicks ? r2(o.spend / o.clicks) : null, spend: Math.round(o.spend), daily_limit: lim, limit_use: lim ? Math.round((o.spend / lim) * 100) : null,
      units: o.units, cvr: o.clicks ? r2((o.units / o.clicks) * 100) : null, revenue: Math.round(o.revenue), roas: o.spend ? r2(o.revenue / o.spend) : null,
    }));
  },
});

// ---------- products (style IDs) ----------
dash.calc('products', {
  title: 'Funnel by style ID',
  description: 'Each ad group’s daily numbers split across its style IDs by that style’s share of the ad group’s impressions, clicks, spend, units and revenue (Consolidated Product Report, 3 Sep–2 Dec). Exact for ad groups with one style.',
  inputs: ['ag_daily', 'product_mix', 'period'],
  fn: (daily, mix, period) => {
    const pr = period[0]; const p = dash.params();
    const byAg = {}; for (const m of mix) (byAg[m.adgroup_id] || (byAg[m.adgroup_id] = [])).push(m);
    const by = {}, prev = {};
    for (const r of daily) {
      if (p.camp && r.campaign_id !== p.camp) continue;
      if (p.ag && r.adgroup_id !== p.ag) continue;
      const tgt = r.date >= pr.from && r.date <= pr.to ? by : r.date >= pr.prev_from && r.date <= pr.prev_to ? prev : null;
      if (!tgt) continue;
      for (const m of byAg[r.adgroup_id] || []) {
        const o = tgt[m.product_id] || (tgt[m.product_id] = { product_id: m.product_id, product: m.product, ags: new Set(), impressions: 0, clicks: 0, spend: 0, units: 0, revenue: 0 });
        o.ags.add(r.adgroup_id);
        o.impressions += r.impressions * m.share_impressions; o.clicks += r.clicks * m.share_clicks; o.spend += r.spend * m.share_spend;
        o.units += r.units * m.share_units; o.revenue += r.revenue * m.share_revenue;
      }
    }
    const r2 = (x) => Math.round(x * 100) / 100;
    const total = Object.values(by).reduce((s, o) => s + o.spend, 0);
    return Object.values(by).map((o) => {
      const q = prev[o.product_id];
      return {
        product_id: o.product_id, product: o.product, adgroups: o.ags.size, impressions: Math.round(o.impressions), clicks: Math.round(o.clicks),
        ctr: o.impressions ? r2((o.clicks / o.impressions) * 100) : null, cpc: o.clicks ? r2(o.spend / o.clicks) : null, spend: Math.round(o.spend),
        spend_share: total ? Math.round((o.spend / total) * 1000) / 10 : null, units: Math.round(o.units), cvr: o.clicks ? r2((o.units / o.clicks) * 100) : null,
        revenue: Math.round(o.revenue), roas: o.spend ? r2(o.revenue / o.spend) : null, prev_roas: q && q.spend ? r2(q.revenue / q.spend) : null,
      };
    }).sort((a, b) => b.spend - a.spend);
  },
});

dash.calc('product_days', {
  title: 'Style ID day by day',
  description: 'Daily funnel for the style ID picked in the Products tab, split from its ad groups as in "Funnel by style ID".',
  inputs: ['ag_daily', 'product_mix', 'period'],
  fn: (daily, mix, period) => {
    const pr = period[0]; const p = dash.params(); if (!p.sku) return [];
    const sh = {}; for (const m of mix) if (m.product_id === p.sku) sh[m.adgroup_id] = m;
    const by = {};
    for (const r of daily) {
      const m = sh[r.adgroup_id]; if (!m || r.date < pr.from || r.date > pr.to) continue;
      const o = by[r.date] || (by[r.date] = { date: r.date, impressions: 0, clicks: 0, spend: 0, units: 0, revenue: 0 });
      o.impressions += r.impressions * m.share_impressions; o.clicks += r.clicks * m.share_clicks; o.spend += r.spend * m.share_spend; o.units += r.units * m.share_units; o.revenue += r.revenue * m.share_revenue;
    }
    const r2 = (x) => Math.round(x * 100) / 100;
    return Object.values(by).sort((a, b) => (a.date < b.date ? 1 : -1)).map((o) => ({
      date: o.date, impressions: Math.round(o.impressions), clicks: Math.round(o.clicks), ctr: o.impressions ? r2((o.clicks / o.impressions) * 100) : null,
      cpc: o.clicks ? r2(o.spend / o.clicks) : null, spend: Math.round(o.spend), units: Math.round(o.units), cvr: o.clicks ? r2((o.units / o.clicks) * 100) : null,
      revenue: Math.round(o.revenue), roas: o.spend ? r2(o.revenue / o.spend) : null,
    }));
  },
});

// ---------- keywords & search terms ----------
dash.calc('kw', {
  title: 'Keyword performance',
  description: 'Keyword × ad group totals for the chosen window (30 or 90 days, from the Keyword Report), with a call on each. Filtered by campaign, ad group and style ID.',
  inputs: ['keywords', 'adgroups'],
  fn: (kws, adgroups) => {
    const p = dash.params(); const win = p.kwwin || '30d'; const target = Number(p.target_roas ?? 3), be = Number(p.breakeven_roas ?? 2);
    const ag = {}; for (const a of adgroups) ag[a.adgroup_id] = a;
    const r2 = (x) => Math.round(x * 100) / 100;
    return kws.filter((k) => k.window === win).filter((k) => {
      const a = ag[k.adgroup_id] || {};
      if (p.camp && a.campaign_id !== p.camp) return false;
      if (p.ag && k.adgroup_id !== p.ag) return false;
      if (p.sku && !(a.style_ids || '').split(', ').includes(p.sku)) return false;
      return true;
    }).map((k) => {
      const a = ag[k.adgroup_id] || {};
      const roas = k.spend > 0 ? r2(k.revenue / k.spend) : null, ctr = k.impressions ? r2((k.clicks / k.impressions) * 100) : null;
      let call;
      if (k.clicks < 15 && k.spend < 200) call = 'Too little data';
      else if (k.units === 0) call = 'No sales: pause or cut bid';
      else if (roas >= target) call = 'Winner: raise bid';
      else if (roas >= be) call = 'OK: keep';
      else call = 'Below break-even: cut bid';
      return {
        key: k.adgroup_id + '|' + k.keyword + '|' + k.match, keyword: k.keyword, match: k.match, adgroup_id: k.adgroup_id, adgroup: a.adgroup || k.adgroup_id,
        campaign: a.campaign || '', style_ids: a.style_ids || '', impressions: k.impressions, clicks: k.clicks, ctr, cpc: k.clicks ? r2(k.spend / k.clicks) : null,
        spend: Math.round(k.spend), units: k.units, cvr: k.clicks ? r2((k.units / k.clicks) * 100) : null, revenue: Math.round(k.revenue), roas, call,
      };
    }).sort((a, b) => b.spend - a.spend);
  },
});

dash.calc('st', {
  title: 'Search terms',
  description: 'What shoppers actually typed (Search Term Report, campaign level) for the chosen window, with a suggestion: add a converting term as its own keyword, or block one that spends without selling.',
  inputs: ['search_terms', 'keywords', 'adgroups'],
  fn: (terms, kws, adgroups) => {
    const p = dash.params(); const win = p.kwwin || '30d'; const target = Number(p.target_roas ?? 3);
    const ag = {}; for (const a of adgroups) ag[a.adgroup_id] = a;
    const have = new Set(kws.map((k) => k.adgroup_id + '|' + String(k.keyword).toLowerCase()));
    const r2 = (x) => Math.round(x * 100) / 100;
    return terms.filter((k) => k.window === win).filter((k) => {
      const a = ag[k.adgroup_id] || {};
      if (p.camp && a.campaign_id !== p.camp) return false;
      if (p.ag && k.adgroup_id !== p.ag) return false;
      if (p.sku && !(a.style_ids || '').split(', ').includes(p.sku)) return false;
      return true;
    }).map((k) => {
      const a = ag[k.adgroup_id] || {}; const roas = k.spend > 0 ? r2(k.revenue / k.spend) : null;
      const isKw = have.has(k.adgroup_id + '|' + String(k.keyword).toLowerCase());
      let call;
      if (k.clicks >= 15 && k.units === 0) call = 'Spends, no sales: add as negative';
      else if (!isKw && k.units >= 2 && roas >= target) call = 'Converts: add as exact keyword';
      else if (k.clicks < 15) call = 'Too little data';
      else call = isKw ? 'Already a keyword' : 'Watch';
      return { key: k.adgroup_id + '|' + k.keyword, term: k.keyword, adgroup_id: k.adgroup_id, adgroup: a.adgroup || k.adgroup_id, campaign: a.campaign || '',
        impressions: k.impressions, clicks: k.clicks, spend: Math.round(k.spend), units: k.units, revenue: Math.round(k.revenue), roas, call };
    }).sort((a, b) => b.spend - a.spend);
  },
});

// ---------- budget ----------
dash.calc('cdaily', {
  title: 'Daily spend & revenue by campaign',
  description: 'Ad-group days summed to campaign per day.',
  inputs: ['ag_daily', 'adgroups'],
  fn: (daily, adgroups) => {
    const nm = {}; for (const a of adgroups) nm[a.campaign_id] = a.campaign;
    const by = {};
    for (const r of daily) {
      const k = r.date + '|' + r.campaign_id;
      const o = by[k] || (by[k] = { date: r.date, campaign_id: r.campaign_id, campaign: nm[r.campaign_id] || r.campaign_id, spend: 0, revenue: 0, units: 0, clicks: 0, impressions: 0 });
      o.spend += +r.spend; o.revenue += +r.revenue; o.units += +r.units; o.clicks += +r.clicks; o.impressions += +r.impressions;
    }
    return Object.values(by).map((o) => ({ ...o, spend: Math.round(o.spend * 100) / 100, revenue: Math.round(o.revenue * 100) / 100 }));
  },
});

dash.calc('ag_budget', {
  title: 'Ad-group daily limits and balances',
  description: 'Per live ad group: daily limit, average spend per day and days at ≥90% of the limit over the last 7 days of data, ad-group balance and days it lasts, 30-day ROAS, and a suggestion.',
  inputs: ['ag_daily', 'adgroups', 'campaigns'],
  fn: (daily, adgroups, campaigns) => {
    const p = dash.params(); const target = Number(p.target_roas ?? 3), be = Number(p.breakeven_roas ?? 2);
    const add = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const end = daily.reduce((m, r) => (r.date > m ? r.date : m), '');
    const s7 = add(end, -6), s30 = add(end, -29);
    const cb = {}; for (const c of campaigns) cb[c.campaign_id] = c;
    const a7 = {}, a30 = {};
    for (const r of daily) {
      if (r.date >= s7) { const o = a7[r.adgroup_id] || (a7[r.adgroup_id] = { spend: 0, hits: 0 }); o.spend += +r.spend; }
      if (r.date >= s30) { const o = a30[r.adgroup_id] || (a30[r.adgroup_id] = { spend: 0, revenue: 0 }); o.spend += +r.spend; o.revenue += +r.revenue; }
    }
    const lim = {}; for (const a of adgroups) lim[a.adgroup_id] = +a.daily_limit;
    for (const r of daily) if (r.date >= s7 && lim[r.adgroup_id] > 0 && +r.spend >= 0.9 * lim[r.adgroup_id]) a7[r.adgroup_id].hits++;
    return adgroups.filter((a) => a.status === 'Live' || a.status === 'Budget Exhausted').map((a) => {
      const o7 = a7[a.adgroup_id] || { spend: 0, hits: 0 }, o30 = a30[a.adgroup_id] || { spend: 0, revenue: 0 };
      const avg = Math.round(o7.spend / 7); const roas = o30.spend > 0 ? Math.round((o30.revenue / o30.spend) * 10) / 10 : null;
      const bal = Math.round(+a.adgroup_balance); const cbal = cb[a.campaign_id] ? Math.round(+cb[a.campaign_id].balance) : null;
      const left = Math.min(bal, cbal ?? bal);
      const days = avg > 0 ? Math.round((left / avg) * 10) / 10 : null;
      const use = a.daily_limit > 0 ? Math.round((avg / a.daily_limit) * 100) : null;
      let action;
      if (a.status === 'Budget Exhausted' || left <= 0) action = roas !== null && roas >= be ? 'Out of budget: top up' : 'Out of budget';
      else if (avg === 0) action = 'Not spending: check bids / stock';
      else if (days !== null && days <= 3) action = roas !== null && roas < be ? 'Runs out ≤3 days; ROAS below break-even' : 'Top up now';
      else if (o7.hits >= 4 && roas !== null && roas >= target) action = 'Hits daily limit & ROAS strong: raise limit';
      else if (o7.hits >= 4 && roas !== null && roas < be) action = 'Hits daily limit but ROAS weak: fix bids first';
      else if (days !== null && days <= 7) action = roas !== null && roas < be ? 'Runs out this week; ROAS below break-even: let it run out' : 'Top up this week';
      else if (a.targeting !== 'Brand protection' && avg >= 50 && use !== null && use < 30 && roas !== null && roas >= target) action = 'Under-spending: try higher bids';
      else action = 'OK';
      return { adgroup_id: a.adgroup_id, adgroup: a.adgroup, campaign: a.campaign, campaign_id: a.campaign_id, status: a.status, daily_limit: +a.daily_limit,
        avg_spend7: avg, limit_use: use, days_at_limit7: o7.hits, adgroup_balance: bal, campaign_balance: cbal, days_left: days, roas30: roas, action };
    });
  },
});

dash.calc('runway', {
  title: 'Budget runway by campaign',
  description: 'Balance left ÷ average daily spend over the last 7 days of data; ROAS over the last 30 days.',
  inputs: ['cdaily', 'campaigns'],
  fn: (daily, campaigns) => {
    const p = dash.params(); const breakeven = Number(p.breakeven_roas ?? 2);
    const add = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const end = daily.reduce((m, r) => (r.date > m ? r.date : m), '');
    const s7 = add(end, -6), s30 = add(end, -29); const agg = {};
    for (const r of daily) {
      const a = agg[r.campaign_id] || (agg[r.campaign_id] = { sp7: 0, sp30: 0, rv30: 0 });
      if (r.date >= s7) a.sp7 += +r.spend;
      if (r.date >= s30) { a.sp30 += +r.spend; a.rv30 += +r.revenue; }
    }
    return campaigns.map((c) => {
      const a = agg[c.campaign_id] || { sp7: 0, sp30: 0, rv30: 0 };
      const avg = Math.round(a.sp7 / 7), bal = Math.round(+c.balance);
      const days = avg > 0 ? Math.round((bal / avg) * 10) / 10 : null, roas = a.sp30 > 0 ? Math.round((a.rv30 / a.sp30) * 10) / 10 : null;
      let action;
      if (c.status === 'Budget Met') action = roas !== null && roas >= breakeven ? 'Out of budget: top up' : 'Out of budget: top up only if worth it';
      else if (c.status !== 'Live') action = c.status;
      else if (avg === 0) action = 'Not spending: check bids / stock';
      else if (days <= 3) action = roas !== null && roas < breakeven ? 'Runs out ≤3 days, but ROAS below break-even' : 'Top up now';
      else if (days <= 7) action = roas !== null && roas < breakeven ? 'Runs out this week; ROAS below break-even' : 'Top up this week';
      else action = 'OK';
      return { campaign_id: c.campaign_id, campaign: c.campaign, status: c.status, balance: bal, avg_spend7: avg, days_left: days, roas30: roas, action };
    });
  },
});

dash.calc('stops', {
  title: 'Stops of 3+ days',
  description: 'Runs of 3 or more consecutive zero-spend days after a campaign had been spending and selling, with 7 days before and after.',
  inputs: ['cdaily'],
  fn: (daily) => {
    const by = {}; for (const r of daily) (by[r.campaign_id] || (by[r.campaign_id] = [])).push(r);
    const out = [];
    for (const id in by) {
      const rows = by[id].sort((a, b) => (a.date < b.date ? -1 : 1)); let i = 0;
      while (i < rows.length) {
        if (+rows[i].spend < 1 && i > 0) {
          let j = i; while (j < rows.length && +rows[j].spend < 1) j++;
          const len = j - i, pre = rows.slice(Math.max(0, i - 7), i), post = rows.slice(j, j + 7);
          const s = (a, f) => a.reduce((t, r) => t + +r[f], 0);
          const preSp = s(pre, 'spend'), preRv = s(pre, 'revenue'), postSp = s(post, 'spend'), postRv = s(post, 'revenue');
          if (len >= 3 && preSp > 0 && preRv > 0) {
            const rvDay = preRv / pre.length;
            out.push({ key: id + '_' + rows[i].date, campaign_id: id, campaign: rows[i].campaign, from: rows[i].date, to: j < rows.length ? rows[j - 1].date : 'still stopped', days: len,
              rev_day_before: Math.round(rvDay), est_lost: Math.round(rvDay * len), rev_day_after: post.length ? Math.round(postRv / post.length) : null,
              roas_before: Math.round((preRv / preSp) * 10) / 10, roas_after: postSp > 0 ? Math.round((postRv / postSp) * 10) / 10 : null });
          }
          i = j;
        } else i++;
      }
    }
    return out.sort((a, b) => b.est_lost - a.est_lost);
  },
});

dash.calc('impact', {
  title: 'Impact of logged changes',
  description: '7 days before the change date vs the 7 days from it, for the changed campaign (or ad group, if one was logged). Return on extra spend = extra revenue ÷ extra spend.',
  inputs: ['ag_daily', 'budget_changes'],
  fn: (daily, changes) => {
    const p = dash.params(); const target = Number(p.target_roas ?? 3), breakeven = Number(p.breakeven_roas ?? 2); const LAG = 7;
    const add = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const end = daily.reduce((m, r) => (r.date > m ? r.date : m), '');
    return changes.filter((c) => c.date && c.campaign_id).map((c) => {
      const b0 = add(c.date, -7), b1 = add(c.date, -1), a1 = add(c.date, 6);
      let sb = 0, rb = 0, sa = 0, ra = 0; const seen = new Set();
      for (const r of daily) {
        if (r.campaign_id !== c.campaign_id) continue;
        if (c.adgroup_id && r.adgroup_id !== c.adgroup_id) continue;
        if (r.date >= b0 && r.date <= b1) { sb += +r.spend; rb += +r.revenue; }
        if (r.date >= c.date && r.date <= a1) { sa += +r.spend; ra += +r.revenue; seen.add(r.date); }
      }
      const ds = sa - sb, dr = ra - rb; let read, verdict, mroas = null;
      if (a1 > end) read = 'Waiting (' + seen.size + '/7 days)'; else if (a1 > add(end, -LAG)) read = 'Early read'; else read = 'Final';
      if (a1 > end) verdict = '—';
      else if (sb > 0 && Math.abs(ds) < 0.1 * sb) verdict = "Budget wasn't the limit";
      else if (ds > 0) { mroas = Math.round((dr / ds) * 10) / 10; verdict = mroas >= target ? 'Scale' : mroas >= breakeven ? 'Hold' : 'Revert'; }
      else if (ds < 0) { mroas = Math.round((dr / ds) * 10) / 10; verdict = mroas < breakeven ? 'Good cut' : 'Cut cost revenue: reconsider'; }
      else verdict = 'No spend either side';
      const chg = c.change_type + (c.old_value || c.new_value ? ' ₹' + (c.old_value || '?') + ' → ₹' + (c.new_value || '?') : '');
      return { id: c.id, date: c.date, campaign_id: c.campaign_id, campaign: c.campaign, adgroup: c.adgroup || '', change: chg, by: c.by || '', note: c.note || '',
        spend_before: Math.round(sb), spend_after: Math.round(sa), rev_before: Math.round(rb), rev_after: Math.round(ra),
        roas_before: sb > 0 ? Math.round((rb / sb) * 10) / 10 : null, roas_after: sa > 0 ? Math.round((ra / sa) * 10) / 10 : null, marginal_roas: mroas, read, verdict };
    }).sort((x, y) => (x.date < y.date ? 1 : -1));
  },
});

dash.calc('kpi', {
  title: 'Budget headline figures',
  description: 'Live campaigns and ad groups with ≤3 days of budget left; ad groups hitting their daily limit on 4+ of the last 7 days; revenue missed during stops that later restarted.',
  inputs: ['runway', 'ag_budget', 'stops'],
  fn: (runway, agb, stops) => [{
    at_risk: (runway || []).filter((r) => r.status === 'Live' && r.days_left !== null && r.days_left <= 3).length,
    ag_at_risk: (agb || []).filter((r) => r.status === 'Live' && r.days_left !== null && r.days_left <= 3).length,
    capped: (agb || []).filter((r) => r.days_at_limit7 >= 4).length,
    lost: Math.round((stops || []).filter((r) => r.to !== 'still stopped').reduce((s, r) => s + r.est_lost, 0)),
  }],
});

// ---------- plan vs actual (monthly plan from plans/YYYY-MM.xlsx) ----------
dash.calc('plan_month', {
  title: 'Plan month',
  description: 'The plan month picked in the Plan vs actual tab (default: the plan month that contains the latest data day), its length and how many of its days have data.',
  inputs: ['plan', 'ag_daily'],
  fn: (plan, daily) => {
    const months = [...new Set(plan.map((r) => r.month))].sort();
    const end = daily.reduce((m, r) => (r.date > m ? r.date : m), '');
    if (!months.length) return [];
    const want = dash.params().pmonth;
    const month = months.includes(want) ? want : months.includes(end.slice(0, 7)) ? end.slice(0, 7) : months.filter((m) => m <= end.slice(0, 7)).pop() || months[0];
    const [y, mo] = month.split('-').map(Number); const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const last = month + '-' + String(dim).padStart(2, '0');
    const upto = end < month + '-01' ? null : end > last ? last : end;
    const elapsed = upto ? Number(upto.slice(8, 10)) : 0;
    return [{ month, months: months.join(','), days_in_month: dim, elapsed, upto, data_end: end, label: new Date(Date.UTC(y, mo - 1, 1)).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) }];
  },
});

// plan rows with their share of actual ad-group numbers for the month (internal; used by the next three calcs)
dash.calc('plan_rows', {
  title: 'Plan rows with actuals',
  description: 'Each plan row (SKU × ad group) for the month with the actual month-to-date numbers allocated to it: the whole ad group if it is the only SKU planned there, otherwise the style ID’s share from the Consolidated Product Report; SKUs without a known style split what is left by planned spend. Ad-group spend not covered by any plan row is returned as “not in plan” rows. Filtered by campaign, ad group and style ID.',
  inputs: ['plan', 'plan_month', 'ag_daily', 'product_mix', 'adgroups'],
  fn: (plan, pm, daily, mix, adgroups) => {
    if (!pm.length) return [];
    const { month } = pm[0]; const p = dash.params();
    const M = ['impressions', 'clicks', 'spend', 'units', 'revenue'];
    const act = {}; const z = () => ({ impressions: 0, clicks: 0, spend: 0, units: 0, revenue: 0 });
    for (const r of daily) { if (r.date.slice(0, 7) !== month) continue; const o = act[r.adgroup_id] || (act[r.adgroup_id] = z()); for (const k of M) o[k] += +r[k]; }
    const ag = {}; for (const a of adgroups) ag[a.adgroup_id] = a;
    const share = {}; for (const m of mix) share[m.adgroup_id + '|' + m.product_id] = m;
    const rows = plan.filter((r) => r.month === month).map((r) => ({ ...r, act: z(), est: false }));
    const byAg = {}; for (const r of rows) if (r.adgroup_id) (byAg[r.adgroup_id] || (byAg[r.adgroup_id] = [])).push(r);
    const out = [];
    for (const id of new Set([...Object.keys(byAg), ...Object.keys(act)])) {
      const a = act[id] || z(); const rs = byAg[id] || []; const used = z();
      if (rs.length === 1 && !(rs[0].style_id && share[id + '|' + rs[0].style_id] && share[id + '|' + rs[0].style_id].products_in_adgroup > 1)) {
        for (const k of M) { rs[0].act[k] = a[k]; used[k] = a[k]; }
      } else if (rs.length) {
        const unk = [];
        for (const r of rs) {
          const m = r.style_id && share[id + '|' + r.style_id];
          if (m) for (const k of M) { r.act[k] = a[k] * m['share_' + k]; used[k] += r.act[k]; } else unk.push(r);
        }
        const tp = unk.reduce((s, r) => s + r.plan_spend, 0);
        for (const r of unk) { r.est = true; const w = tp > 0 ? r.plan_spend / tp : 1 / unk.length; for (const k of M) r.act[k] = (a[k] - used[k]) * w; }
        if (unk.length) for (const k of M) used[k] = a[k];
      }
      const left = {}; let any = false; for (const k of M) { left[k] = a[k] - used[k]; if (Math.abs(left[k]) > 0.5) any = true; }
      if (any && left.spend > 0.5) {
        const meta = ag[id] || {};
        out.push({ month, nh_sku: '', sub_category: '', campaign: meta.campaign || '', adgroup: meta.adgroup || id, adgroup_id: id, campaign_id: meta.campaign_id || '', style_id: '',
          plan_spend: 0, plan_clicks: 0, plan_units: 0, plan_revenue: 0, plan_impressions: 0, act: left, est: false, unplanned: true });
      }
    }
    return rows.concat(out).filter((r) => (!p.camp || r.campaign_id === p.camp) && (!p.ag || r.adgroup_id === p.ag) && (!p.sku || r.style_id === p.sku));
  },
});

const planCall = (o, pace, roas, proas, elapsed) => {
  if (o.unplanned) return 'Not in plan';
  if (o.plan_spend <= 0) return o.act_spend > 0 ? 'Spending without a plan' : 'No spend planned';
  if (pace === null) return 'Month not started';
  if (o.act_spend < 1) return 'Not spending: check status / budget';
  if (elapsed < 7) return pace > 115 ? 'Spending ahead of plan (ROAS too early to judge)' : pace < 85 ? 'Spending behind plan (ROAS too early to judge)' : 'Spend on pace (ROAS too early to judge)';
  const roasOk = roas !== null && proas !== null && roas >= 0.9 * proas;
  if (pace > 115) return roasOk ? 'Ahead of plan, ROAS holding' : 'Overspending, ROAS below plan: cut bids';
  if (pace < 85) return roasOk ? 'Behind plan, ROAS good: push limit / bids' : 'Behind plan, ROAS weak: fix before pushing';
  return roasOk ? 'On track' : 'On pace, ROAS below plan';
};

dash.calc('plan_vs', {
  title: 'Plan vs actual',
  description: 'Plan for the month vs month-to-date actuals, grouped by campaign, ad group or SKU. Expected to date = plan × days with data ÷ days in month; pace = actual ÷ expected; projected = actual ÷ days with data × days in month.',
  inputs: ['plan_rows', 'plan_month'],
  fn: (rows, pm) => {
    if (!pm.length) return [];
    const { days_in_month: dim, elapsed } = pm[0]; const g = dash.params().pgroup || 'campaign';
    const by = {};
    for (const r of rows) {
      let key, label, sub = '';
      if (g === 'sku') { key = r.unplanned ? '~unplanned' : r.nh_sku; label = r.unplanned ? 'Not in plan (other ad groups / styles)' : r.nh_sku; sub = r.unplanned ? '' : [r.sub_category, r.style_id ? 'style ' + r.style_id : 'style not mapped'].filter(Boolean).join(' · '); }
      else if (g === 'adgroup') { key = r.adgroup_id || 'x' + r.campaign + '|' + r.adgroup; label = r.adgroup; sub = r.campaign + (r.adgroup_id ? '' : ' · not found in Myntra'); }
      else { key = r.campaign_id || 'x' + r.campaign; label = r.campaign; }
      const o = by[key] || (by[key] = { key, label, sub, campaign_id: r.campaign_id, adgroup_id: g === 'adgroup' ? r.adgroup_id : '', style_id: g === 'sku' ? r.style_id : '', skus: new Set(), est: false, unplanned: true,
        plan_spend: 0, plan_revenue: 0, plan_units: 0, plan_clicks: 0, act_spend: 0, act_revenue: 0, act_units: 0, act_clicks: 0 });
      if (!r.unplanned) { o.unplanned = false; o.skus.add(r.nh_sku); }
      o.est = o.est || r.est;
      o.plan_spend += r.plan_spend; o.plan_revenue += r.plan_revenue; o.plan_units += r.plan_units; o.plan_clicks += r.plan_clicks;
      o.act_spend += r.act.spend; o.act_revenue += r.act.revenue; o.act_units += r.act.units; o.act_clicks += r.act.clicks;
    }
    const f = elapsed / dim; const r2 = (x) => Math.round(x * 100) / 100;
    const pace = (a, p) => (elapsed > 0 && p > 0 ? Math.round((a / (p * f)) * 100) : null);
    return Object.values(by).map((o) => {
      const roas = o.act_spend > 0 ? r2(o.act_revenue / o.act_spend) : null, proas = o.plan_spend > 0 && o.plan_revenue > 0 ? r2(o.plan_revenue / o.plan_spend) : null;
      const sp = pace(o.act_spend, o.plan_spend);
      const row = { key: o.key, label: o.label, sub: o.sub, campaign_id: o.campaign_id, adgroup_id: o.adgroup_id, style_id: o.style_id, skus: o.skus.size, est: o.est, unplanned: o.unplanned,
        plan_spend: Math.round(o.plan_spend), act_spend: Math.round(o.act_spend), exp_spend: Math.round(o.plan_spend * f), spend_pace: sp, proj_spend: elapsed > 0 ? Math.round((o.act_spend / elapsed) * dim) : null,
        plan_revenue: Math.round(o.plan_revenue), act_revenue: Math.round(o.act_revenue), rev_pace: pace(o.act_revenue, o.plan_revenue),
        plan_units: Math.round(o.plan_units), act_units: Math.round(o.act_units), units_pace: pace(o.act_units, o.plan_units),
        plan_cpc: o.plan_clicks > 0 ? r2(o.plan_spend / o.plan_clicks) : null, act_cpc: o.act_clicks > 0 ? r2(o.act_spend / o.act_clicks) : null,
        plan_cvr: o.plan_clicks > 0 ? r2((o.plan_units / o.plan_clicks) * 100) : null, act_cvr: o.act_clicks > 0 ? r2((o.act_units / o.act_clicks) * 100) : null,
        plan_roas: proas, act_roas: roas };
      row.call = planCall(row, sp, roas, proas, elapsed);
      return row;
    }).sort((a, b) => (a.unplanned - b.unplanned) || (b.plan_spend - a.plan_spend) || (b.act_spend - a.act_spend));
  },
});

dash.calc('plan_kpi', {
  title: 'Plan vs actual totals',
  description: 'Month totals for the selection: plan, expected to date, actual to date and projected month end, for spend, revenue and units; plan and actual ROAS. “Not in plan” spend is ad-group spend no plan row covers.',
  inputs: ['plan_rows', 'plan_month'],
  fn: (rows, pm) => {
    if (!pm.length) return [];
    const { days_in_month: dim, elapsed } = pm[0]; const f = elapsed / dim;
    const t = { ps: 0, pr: 0, pu: 0, as: 0, ar: 0, au: 0, un: 0 };
    for (const r of rows) { t.ps += r.plan_spend; t.pr += r.plan_revenue; t.pu += r.plan_units; t.as += r.act.spend; t.ar += r.act.revenue; t.au += r.act.units; if (r.unplanned) t.un += r.act.spend; }
    const proj = (a) => (elapsed > 0 ? Math.round((a / elapsed) * dim) : null);
    const pace = (a, p) => (elapsed > 0 && p > 0 ? Math.round((a / (p * f)) * 100) : null);
    return [{ plan_spend: Math.round(t.ps), exp_spend: Math.round(t.ps * f), act_spend: Math.round(t.as), spend_pace: pace(t.as, t.ps), proj_spend: proj(t.as),
      plan_revenue: Math.round(t.pr), exp_revenue: Math.round(t.pr * f), act_revenue: Math.round(t.ar), rev_pace: pace(t.ar, t.pr), proj_revenue: proj(t.ar),
      plan_units: Math.round(t.pu), exp_units: Math.round(t.pu * f), act_units: Math.round(t.au), units_pace: pace(t.au, t.pu), proj_units: proj(t.au),
      plan_roas: t.ps > 0 ? Math.round((t.pr / t.ps) * 100) / 100 : null, act_roas: t.as > 0 ? Math.round((t.ar / t.as) * 100) / 100 : null, unplanned_spend: Math.round(t.un) }];
  },
});

dash.calc('plan_cum', {
  title: 'Cumulative spend and revenue vs plan',
  description: 'Running total of actual spend and revenue through the month for the selection, with the plan spread evenly across the days of the month.',
  inputs: ['ag_daily', 'plan_rows', 'plan_month'],
  fn: (daily, rows, pm) => {
    if (!pm.length) return [];
    const { month, days_in_month: dim, elapsed } = pm[0]; const p = dash.params();
    const ps = rows.reduce((s, r) => s + r.plan_spend, 0), pr = rows.reduce((s, r) => s + r.plan_revenue, 0);
    // share of each ad group's actuals that belongs to the selection (1 unless filtered to a style ID)
    const w = {}; for (const r of rows) { if (!r.adgroup_id) continue; const o = w[r.adgroup_id] || (w[r.adgroup_id] = { s: 0, r: 0 }); o.s += r.act.spend; o.r += r.act.revenue; }
    const tot = {}; for (const d of daily) { if (d.date.slice(0, 7) !== month || !w[d.adgroup_id]) continue; const o = tot[d.adgroup_id] || (tot[d.adgroup_id] = { s: 0, r: 0 }); o.s += +d.spend; o.r += +d.revenue; }
    const day = {}; for (const d of daily) {
      if (d.date.slice(0, 7) !== month || !w[d.adgroup_id]) continue;
      const fs = tot[d.adgroup_id].s > 0 ? w[d.adgroup_id].s / tot[d.adgroup_id].s : 0, fr = tot[d.adgroup_id].r > 0 ? w[d.adgroup_id].r / tot[d.adgroup_id].r : fs;
      const o = day[d.date] || (day[d.date] = { s: 0, r: 0 }); o.s += +d.spend * fs; o.r += +d.revenue * fr;
    }
    const out = []; let cs = 0, cr = 0;
    for (let i = 1; i <= dim; i++) {
      const date = month + '-' + String(i).padStart(2, '0'); const has = i <= elapsed;
      if (has && day[date]) { cs += day[date].s; cr += day[date].r; }
      out.push({ date, plan_spend: Math.round((ps * i) / dim), plan_revenue: Math.round((pr * i) / dim), spend: has ? Math.round(cs) : null, revenue: has ? Math.round(cr) : null });
    }
    return out;
  },
});

// ---------- helpers for drawings ----------
window.NH = {
  inr: (v) => (v === null || v === undefined || isNaN(v) ? '—' : '₹' + Math.round(v).toLocaleString('en-IN')),
  num: (v) => (v === null || v === undefined || isNaN(v) ? '—' : Math.round(v).toLocaleString('en-IN')),
  x: (v) => (v === null || v === undefined || isNaN(v) ? '—' : (+v).toFixed(2) + '×'),
  x1: (v) => (v === null || v === undefined || isNaN(v) ? '—' : (+v).toFixed(1) + '×'),
  pc: (v) => (v === null || v === undefined || isNaN(v) ? '—' : (+v).toFixed(2) + '%'),
  pc0: (v) => (v === null || v === undefined || isNaN(v) ? '—' : Math.round(v) + '%'),
  rs2: (v) => (v === null || v === undefined || isNaN(v) ? '—' : '₹' + (+v).toFixed(2)),
  day: (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? d3.utcFormat('%-d %b')(new Date(s + 'T00:00:00Z')) : s || '—'),
  dayw: (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? d3.utcFormat('%a %-d %b')(new Date(s + 'T00:00:00Z')) : s || '—'),
  pct: (a, b) => (b > 0 && a !== null ? Math.round(((a - b) / b) * 100) : null),
  td: (tr, text, cls) => { const td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; tr.appendChild(td); return td; },
  pill: (td, text, cls) => { const s = document.createElement('span'); s.textContent = text; s.className = cls; td.appendChild(s); },
  msg: (tb, text, cols) => { tb.replaceChildren(); const tr = tb.insertRow(); const td = NH.td(tr, text, 'empty'); td.colSpan = cols; },
  state: (st) => (st === 'error' ? 'Couldn’t load.' : st === 'ok' ? '' : 'Loading…'),
  add: (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); },
  limits: { show: 60 },
};
