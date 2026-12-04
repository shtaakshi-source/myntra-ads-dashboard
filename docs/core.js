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
      else if (days !== null && days <= 7) action = 'Top up this week';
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
