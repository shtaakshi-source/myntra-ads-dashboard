"""Turn the raw Myntra files (raw/<date>/) into the dashboard's data files (docs/data/*.json).

For each input it uses the newest raw folder that has it, so one failed report doesn't blank the dashboard.
Also reads changes.csv (the team's budget-change log).
"""
import csv, json, re, subprocess, sys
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


PLAN_COLS = {'spend': 'plan_spend', 'clicks': 'plan_clicks', 'units': 'plan_units', 'rev': 'plan_revenue', 'imp': 'plan_impressions'}
PREV_COLS = {'Ad Spend': 'prev_spend', 'Ad Clicks': 'prev_clicks', 'Ad Units': 'prev_units', 'Ad Sales': 'prev_revenue', 'Ad Impressions': 'prev_impressions'}


def read_plan(f):
    """One plan file -> rows (nh_sku, campaign, adgroup, plan_*). Uses the sheet that has nh_sku/campaign_name/adgroup_name
    and columns named like 'Dec Spend', 'Dec clicks', 'Dec Units', 'Dec Rev', 'Dec Imp' (any month name)."""
    if f.suffix.lower() == '.csv':
        sheets = {'csv': pd.read_csv(f)}
    else:
        try:
            import openpyxl  # noqa: F401
        except ImportError:
            subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'openpyxl'], check=False)
        sheets = pd.read_excel(f, sheet_name=None)
    for name, df in sheets.items():
        cols = {str(c).strip(): c for c in df.columns}
        if not {'nh_sku', 'campaign_name', 'adgroup_name'} <= set(cols):
            continue
        ren = {cols['nh_sku']: 'nh_sku', cols['campaign_name']: 'campaign', cols['adgroup_name']: 'adgroup'}
        if 'infytrix_sub_category' in cols: ren[cols['infytrix_sub_category']] = 'sub_category'
        for c, orig in cols.items():
            m = re.fullmatch(r'[A-Za-z]{3}\s+(spend|clicks|units|rev|imp)', c, re.I)
            if m: ren[orig] = PLAN_COLS[m.group(1).lower()]
            elif c in PREV_COLS: ren[orig] = PREV_COLS[c]
        df = df.rename(columns=ren)
        if 'plan_spend' not in df:
            continue
        df = df[df['nh_sku'].notna() & df['adgroup'].notna()].copy()
        for c in list(PLAN_COLS.values()) + list(PREV_COLS.values()):
            if c not in df: df[c] = 0
            bad = pd.to_numeric(df[c], errors='coerce').isna() & df[c].notna()
            for _, r in df[bad].iterrows():
                print(f'  ! {f.name}: {r.nh_sku} / {r.adgroup}: "{r[c]}" in {c} is not a number, read as 0')
            df[c] = pd.to_numeric(df[c], errors='coerce').fillna(0)
        if 'sub_category' not in df: df['sub_category'] = ''
        return df
    print(f'  ! {f.name}: no sheet with nh_sku, campaign_name, adgroup_name and a "<Mon> Spend" column')
    return None


def build_plans(ags, mix):
    pdir = ROOT / 'plans'
    files = {}
    for f in sorted(pdir.glob('*')) if pdir.exists() else []:
        m = re.match(r'(\d{4}-\d{2})', f.name)
        if m and f.suffix.lower() in ('.xlsx', '.xls', '.csv') and not f.name.startswith('~$'):
            files[m.group(1)] = f  # one file per month; the last one alphabetically wins
    if not files:
        return []
    key = lambda c, a: (str(c).strip().lower(), str(a).strip().lower())
    agk = {key(a['campaign'], a['adgroup']): a for a in ags}
    styles_of = {a['adgroup_id']: [s for s in a['style_ids'].split(', ') if s] for a in ags}
    # SKU -> style ID: optional overrides in plans/sku_map.csv (nh_sku,style_id), then learned from ad groups with one SKU and one style
    sku_style = {}
    sm = pdir / 'sku_map.csv'
    if sm.exists():
        for r in csv.DictReader(sm.open(encoding='utf-8-sig')):
            if (r.get('nh_sku') or '').strip() and (r.get('style_id') or '').strip():
                sku_style[r['nh_sku'].strip()] = r['style_id'].strip()
    out = []
    frames = {}
    for month, f in files.items():
        df = read_plan(f)
        if df is None: continue
        df['adgroup_id'] = [agk.get(key(c, a), {}).get('adgroup_id', '') for c, a in zip(df.campaign, df.adgroup)]
        frames[month] = df
    learned = {}
    for df in frames.values():
        for agid, g in df[df.adgroup_id != ''].groupby('adgroup_id'):
            skus, sts = set(g.nh_sku), styles_of.get(agid, [])
            if len(skus) == 1 and len(sts) == 1:
                learned.setdefault(next(iter(skus)), set()).add(sts[0])
    for k, v in learned.items():
        if k not in sku_style and len(v) == 1: sku_style[k] = next(iter(v))
    # eliminate: in an ad group, if all but one SKU and all but one style are known, the last ones pair up
    changed = True
    while changed:
        changed = False
        for df in frames.values():
            for agid, g in df[df.adgroup_id != ''].groupby('adgroup_id'):
                left_s = [s for s in set(g.nh_sku) if s not in sku_style]
                used = {sku_style[s] for s in set(g.nh_sku) if s in sku_style}
                left_t = [t for t in styles_of.get(agid, []) if t not in used]
                if len(left_s) == 1 and len(left_t) == 1:
                    sku_style[left_s[0]] = left_t[0]; changed = True
    for month, df in frames.items():
        g = df.groupby(['nh_sku', 'campaign', 'adgroup', 'adgroup_id'], as_index=False).agg(
            {'sub_category': 'first', **{c: 'sum' for c in list(PLAN_COLS.values()) + list(PREV_COLS.values())}})
        for r in g.itertuples():
            a = agk.get(key(r.campaign, r.adgroup), {})
            out.append({'month': month, 'nh_sku': r.nh_sku, 'sub_category': str(r.sub_category if pd.notna(r.sub_category) else ''),
                        'campaign': str(r.campaign).strip(), 'adgroup': str(r.adgroup).strip(), 'adgroup_id': r.adgroup_id, 'campaign_id': a.get('campaign_id', ''),
                        'style_id': sku_style.get(r.nh_sku, ''),
                        **{c: r2(getattr(r, c)) for c in list(PLAN_COLS.values()) + list(PREV_COLS.values())}})
        miss = sorted({f"{r['campaign']} > {r['adgroup']}" for r in out if r['month'] == month and not r['adgroup_id']})
        if miss: print(f'  ! plan {month}: not found in Myntra (new or renamed?): ' + '; '.join(miss))
    return out


# ---------- settings history: detect bid / limit / budget / status changes between update runs ----------
HIST = ROOT / 'history' / 'settings'


def settings_snapshot(day_dir):
    """Compact per-ad-group and per-campaign settings from one raw folder (None if the folder has no settings files)."""
    fa, fc = day_dir / 'adgroups.json', day_dir / 'campaigns.json'
    if not fa.exists():
        return None
    snap = {'ag': {}, 'camp': {}}
    for a in json.loads(fa.read_text()):
        bids = {x.get('placement'): x.get('bid_amount') for x in a.get('placementBids') or []}
        b = a.get('ad_group_budget') or {}
        snap['ag'][a['ad_group_id']] = {'name': a.get('ad_group_name', ''), 'campaign_id': a.get('campaign_id', ''),
                                         'max_cpc': a.get('cpc'), 'search_bid': bids.get('SEARCH'), 'top_bid': bids.get('TOP_OF_SEARCH'),
                                         'daily_limit': a.get('daily_limit'), 'budget': b.get('budget'),
                                         'status': str(a.get('ad_group_status', '')).replace('ADGROUP_STATUS_', '')}
    if fc.exists():
        for c in json.loads(fc.read_text()):
            b = c.get('budget_details') or {}
            snap['camp'][c['campaign_id']] = {'name': c.get('campaign_name', ''), 'budget': b.get('budget'), 'status': str(c.get('campaign_status', ''))}
    return snap


QUIET_STATUS = {'LIVE', 'DAILY_BUDGET_MET', 'CAMPAIGN_BUDGET_EXHAUSTED', 'BUDGET_EXHAUSTED', 'ADGROUP_BUDGET_EXHAUSTED'}  # budget hits, not decisions


def build_settings_changes(cname, names_c):
    """Save a compact settings snapshot per update day (history/settings/<day>.json, kept in git) and diff consecutive days."""
    HIST.mkdir(parents=True, exist_ok=True)
    for d in sorted(RAW.iterdir()) if RAW.exists() else []:
        if d.is_dir() and re.fullmatch(r'\d{4}-\d{2}-\d{2}', d.name):
            snap = settings_snapshot(d)
            if snap:
                (HIST / f'{d.name}.json').write_text(json.dumps(snap, separators=(',', ':')))
    days = sorted(f.stem for f in HIST.glob('*.json'))
    out = []
    for d1, d2 in zip(days, days[1:]):
        a, b = json.loads((HIST / f'{d1}.json').read_text()), json.loads((HIST / f'{d2}.json').read_text())
        for i, q in b['ag'].items():
            p = a['ag'].get(i)
            if not p:
                continue
            ch = []
            for f, label in (('search_bid', 'Bid'), ('max_cpc', 'Max CPC'), ('daily_limit', 'Daily limit'), ('budget', 'Ad-group budget')):
                if p.get(f) != q.get(f) and p.get(f) is not None and q.get(f) is not None:
                    ch.append({'field': label, 'old': p[f], 'new': q[f]})
            if p['status'] != q['status'] and not (p['status'] in QUIET_STATUS and q['status'] in QUIET_STATUS):
                ch.append({'field': 'Status', 'old': p['status'].replace('_', ' ').title(), 'new': q['status'].replace('_', ' ').title()})
            if ch:
                cid = q.get('campaign_id', '')
                out.append({'id': f'{d2}|{i}', 'level': 'adgroup', 'seen_before': d1, 'seen_after': d2, 'adgroup_id': i, 'adgroup': q['name'],
                            'campaign_id': cid, 'campaign': cname.get(cid, names_c.get(cid, cid)), 'changes': ch})
        for i, q in b['camp'].items():
            p = a['camp'].get(i)
            if not p:
                continue
            ch = []
            if p.get('budget') != q.get('budget') and p.get('budget') is not None and q.get('budget') is not None:
                ch.append({'field': 'Total budget', 'old': p['budget'], 'new': q['budget']})
            if p['status'] != q['status'] and not (p['status'] in QUIET_STATUS and q['status'] in QUIET_STATUS):
                ch.append({'field': 'Status', 'old': p['status'].replace('_', ' ').title(), 'new': q['status'].replace('_', ' ').title()})
            if ch:
                out.append({'id': f'{d2}|{i}', 'level': 'campaign', 'seen_before': d1, 'seen_after': d2, 'adgroup_id': '', 'adgroup': '',
                            'campaign_id': i, 'campaign': cname.get(i, q['name']), 'changes': ch})
    print(f'  settings history: {len(days)} snapshots, {len(out)} changes detected')
    return out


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

    # ---------- changes detected from settings snapshots ----------
    dump('settings_changes.json', build_settings_changes(cname, names_c))

    # ---------- monthly plans (plans/YYYY-MM.xlsx or .csv) ----------
    dump('plan.json', build_plans(ags, mix))

    meta = {'updated_at': datetime.now(IST).strftime('%Y-%m-%d %H:%M IST'), 'sources': sources,
            'target_roas': CFG['target_roas'], 'breakeven_roas': CFG['breakeven_roas'], 'team': CFG['team'],
            'github_repo': CFG['github_repo'], 'ad_account_id': CFG['ad_account_id']}
    (OUT / 'meta.json').write_text(json.dumps(meta, indent=1))
    print('Built from raw folders:', sources)


if __name__ == '__main__':
    main()
