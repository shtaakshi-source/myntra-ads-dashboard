"""Turn the raw Myntra files (raw/<date>/) into the dashboard's data files (docs/data/*.json).

For each input it uses the newest raw folder that has it, so one failed report doesn't blank the dashboard.
Also reads changes.csv (the team's budget-change log).
"""
import csv, json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent
RAW, OUT = ROOT / 'raw', ROOT / 'docs' / 'data'
CFG = json.loads((ROOT / 'config.json').read_text())
IST = timezone(timedelta(hours=5, minutes=30))
OUT.mkdir(parents=True, exist_ok=True)
NUM = ['impressions', 'clicks', 'budget_spend', 'units_sold_total', 'units_sold_direct', 'total_revenue', 'direct_revenue']


def latest(name):
    for d in sorted([p for p in RAW.glob('*') if p.is_dir()], reverse=True):
        if (d / name).exists() and (d / name).stat().st_size > 0:
            return d / name
    return None


def dump(name, rows):
    (OUT / name).write_text(json.dumps(rows, separators=(',', ':'), allow_nan=False), encoding='utf-8')
    print(f'  {name}: {len(rows)} rows')


def r2(x):
    return round(float(x), 2)


def main():
    sources = {}

    # ---------- daily funnel per ad group ----------
    f = latest('daily.csv'); sources['daily'] = f.parent.name
    d = pd.read_csv(f, dtype={'date': str})
    d['date'] = pd.to_datetime(d['date'], format='%Y%m%d').dt.strftime('%Y-%m-%d')
    for c in ['impressions', 'clicks', 'ad_spend', 'units_sold_total', 'units_sold_direct', 'total_revenue', 'direct_revenue']:
        d[c] = pd.to_numeric(d[c], errors='coerce').fillna(0)
    d = d.groupby(['date', 'campaign_id', 'campaign_name', 'adgroup_id', 'adgroup_name'], as_index=False)[
        ['impressions', 'clicks', 'ad_spend', 'units_sold_total', 'units_sold_direct', 'total_revenue', 'direct_revenue']].sum()
    names_c = d.drop_duplicates('campaign_id').set_index('campaign_id')['campaign_name'].to_dict()
    names_ag = d.drop_duplicates('adgroup_id').set_index('adgroup_id')['adgroup_name'].to_dict()
    dump('ag_daily.json', [{'date': r.date, 'campaign_id': r.campaign_id, 'adgroup_id': r.adgroup_id,
                            'impressions': int(r.impressions), 'clicks': int(r.clicks), 'spend': r2(r.ad_spend),
                            'units': int(r.units_sold_total), 'direct_units': int(r.units_sold_direct),
                            'revenue': r2(r.total_revenue), 'direct_revenue': r2(r.direct_revenue)}
                           for r in d.sort_values(['date', 'campaign_id', 'adgroup_id']).itertuples()])

    # ---------- style IDs per ad group ----------
    f = latest('product.csv'); sources['product'] = f.parent.name
    p = pd.read_csv(f, dtype={'product_id': str})
    for c in NUM: p[c] = pd.to_numeric(p[c], errors='coerce').fillna(0)
    p = p.rename(columns={'budget_spend': 'spend', 'units_sold_total': 'units', 'total_revenue': 'revenue'})
    pnames = p.drop_duplicates('product_id').set_index('product_id')['product_name'].astype(str).str.strip().to_dict()
    tot = p.groupby('adgroup_id')[['impressions', 'clicks', 'spend', 'units', 'revenue']].transform('sum')
    n = p.groupby('adgroup_id')['product_id'].transform('count')
    mix = []
    for i, r in p.iterrows():
        def sh(c):
            if n[i] == 1: return 1.0
            return round(r[c] / tot.loc[i, c], 6) if tot.loc[i, c] > 0 else round(1 / n[i], 6)
        mix.append({'adgroup_id': r.adgroup_id, 'campaign_id': r.campaign_id, 'product_id': r.product_id, 'product': pnames.get(r.product_id, r.product_id),
                    'products_in_adgroup': int(n[i]), 'share_impressions': sh('impressions'), 'share_clicks': sh('clicks'),
                    'share_spend': sh('spend'), 'share_units': sh('units'), 'share_revenue': sh('revenue')})
    dump('product_mix.json', mix)
    styles = p.groupby('adgroup_id')['product_id'].apply(lambda s: ', '.join(s)).to_dict()

    # ---------- campaign & ad group settings ----------
    f = latest('campaigns.json'); sources['settings'] = f.parent.name
    cstat = {'LIVE': 'Live', 'CAMPAIGN_BUDGET_EXHAUSTED': 'Budget Met', 'PAUSED': 'Paused', 'ON_HOLD': 'On Hold',
             'CAMPAIGN_EXPIRED': 'Expired', 'DAILY_BUDGET_MET': 'Daily Budget Met'}
    camps = []
    for c in json.loads(f.read_text()):
        b = c.get('budget_details') or {}
        camps.append({'campaign_id': c['campaign_id'], 'campaign': c.get('campaign_name') or names_c.get(c['campaign_id'], c['campaign_id']),
                      'status': cstat.get(c.get('campaign_status'), str(c.get('campaign_status', '')).title()),
                      'total_budget': r2(b.get('budget', 0)), 'spent': r2(b.get('utilised_budget', 0)),
                      'balance': r2(max(float(b.get('remaining_budget', 0)), 0)), 'as_of': f.parent.name})
    cname = {c['campaign_id']: c['campaign'] for c in camps}
    dump('campaigns.json', [c for c in camps if c['status'] != 'Expired' or c['campaign_id'] in names_c])

    agstat = {'ADGROUP_STATUS_LIVE': 'Live', 'ADGROUP_BUDGET_EXHAUSTED': 'Budget Exhausted', 'ADGROUP_STATUS_PAUSED': 'Paused',
              'ADGROUP_STATUS_EXPIRED': 'Expired', 'EXPIRED': 'Expired', 'PAUSED': 'Paused'}
    targ = {'KEYWORD_TARGETING': 'Keyword', 'BRAND_PROTECTION': 'Brand protection', 'NO_TARGETING': 'Auto'}
    ags = []
    for a in json.loads(latest('adgroups.json').read_text()):
        b = a.get('ad_group_budget') or {}
        sb = next((x.get('bid_amount') for x in a.get('placementBids') or [] if x.get('placement') == 'SEARCH'), None)
        st = a.get('ad_group_status', '')
        ags.append({'adgroup_id': a['ad_group_id'], 'campaign_id': a['campaign_id'], 'adgroup': a.get('ad_group_name') or names_ag.get(a['ad_group_id'], a['ad_group_id']),
                    'campaign': cname.get(a['campaign_id'], names_c.get(a['campaign_id'], a['campaign_id'])),
                    'status': agstat.get(st, st.replace('ADGROUP_STATUS_', '').replace('_', ' ').title()),
                    'targeting': targ.get(a.get('targeting'), a.get('targeting', '')), 'daily_limit': r2(a.get('daily_limit') or 0),
                    'adgroup_budget': r2(b.get('budget', 0)), 'adgroup_spent': r2(b.get('utilised_budget', 0)),
                    'adgroup_balance': r2(max(float(b.get('remaining_budget', 0)), 0)), 'max_cpc': a.get('cpc'), 'search_bid': sb,
                    'style_ids': styles.get(a['ad_group_id'], ''), 'as_of': sources['settings']})
    dump('adgroups.json', ags)

    # ---------- keywords (three 30-day windows -> 30d and 90d) ----------
    def agg(frames, term, window):
        k = pd.concat(frames, ignore_index=True)
        for c in NUM: k[c] = pd.to_numeric(k[c], errors='coerce').fillna(0)
        keys = ['adgroup_id', term] + (['matchtype'] if 'matchtype' in k else [])
        g = k.groupby(keys, as_index=False)[NUM].sum()
        g = g[(g.clicks > 0) | (g.budget_spend > 0) | (g.impressions >= 100)]
        return [{'window': window, 'adgroup_id': r.adgroup_id, 'keyword': str(getattr(r, term)), 'match': str(getattr(r, 'matchtype', '') or ''),
                 'impressions': int(r.impressions), 'clicks': int(r.clicks), 'spend': r2(r.budget_spend), 'units': int(r.units_sold_total),
                 'direct_units': int(r.units_sold_direct), 'revenue': r2(r.total_revenue), 'direct_revenue': r2(r.direct_revenue)} for r in g.itertuples()]

    kfiles = [latest(f'keywords_{i}.csv') for i in (1, 2, 3)]
    if kfiles[0]:
        k1 = pd.read_csv(kfiles[0]); sources['keywords'] = kfiles[0].parent.name
        rows = agg([k1], 'keyword', '30d')
        if all(kfiles) and len({f.parent.name for f in kfiles}) == 1:
            rows += agg([pd.read_csv(f) for f in kfiles], 'keyword', '90d')
        dump('keywords.json', rows)
    st = [(latest('search_terms_30d.csv'), '30d'), (latest('search_terms_90d.csv'), '90d')]
    if st[0][0] or st[1][0]:
        rows = []
        for f, w in st:
            if f: rows += agg([pd.read_csv(f)], 'user_search_term', w)
        sources['search_terms'] = (st[0][0] or st[1][0]).parent.name
        dump('search_terms.json', rows)

    # ---------- team change log ----------
    ch = []
    cl = ROOT / 'changes.csv'
    if cl.exists():
        agname = {a['adgroup_id']: a['adgroup'] for a in ags}
        for i, r in enumerate(csv.DictReader(cl.open(encoding='utf-8-sig'))):
            if not (r.get('date') or '').strip() or not (r.get('campaign_id') or '').strip(): continue
            cid, agid = r['campaign_id'].strip(), (r.get('adgroup_id') or '').strip()
            ch.append({'id': f'row{i + 2}', 'date': r['date'].strip(), 'campaign_id': cid, 'campaign': cname.get(cid, names_c.get(cid, cid)),
                       'adgroup_id': agid, 'adgroup': agname.get(agid, ''), 'change_type': (r.get('change_type') or '').strip(),
                       'old_value': (r.get('old_value') or '').strip(), 'new_value': (r.get('new_value') or '').strip(),
                       'by': (r.get('by') or '').strip(), 'note': (r.get('note') or '').strip()})
    dump('budget_changes.json', ch)

    meta = {'updated_at': datetime.now(IST).strftime('%Y-%m-%d %H:%M IST'), 'sources': sources,
            'target_roas': CFG['target_roas'], 'breakeven_roas': CFG['breakeven_roas'], 'team': CFG['team'],
            'github_repo': CFG['github_repo'], 'ad_account_id': CFG['ad_account_id']}
    (OUT / 'meta.json').write_text(json.dumps(meta, indent=1))
    print('Built from raw folders:', sources)


if __name__ == '__main__':
    main()
