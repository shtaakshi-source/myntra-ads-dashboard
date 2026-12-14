"""Floor guard: keep every ad-group bid at or above Myntra's minimum CPC (base CPC).

During sales Myntra raises the minimum CPC ("floor") of products. An ad group whose bid falls below
the floor stops showing. This script checks every running ad group and raises any placement bid that
is below the floor to the floor rounded UP to the next whole rupee (e.g. floor 4.86 -> Rs 5).
It never lowers a bid.

Run:   python floor_guard.py            (check and fix)
       python floor_guard.py --dry-run  (check only, change nothing)

Scheduled every 2 hours by schedule_floor_guard.bat. Results:
  logs/floor_guard.log   one block per run
  logs/floor_guard.csv   one row per bid it raised
"""
import argparse, csv, json, math, sys
from datetime import datetime
from pathlib import Path

from playwright.sync_api import sync_playwright

from fetch_myntra import ROOT, CFG, AA, BA, API, PORTAL, JS_POST, open_browser, safe_goto, signed_in

CAT = API + 'campaign-catalog/'
SKIP_CAMPAIGN = ('EXPIRED', 'COMPLETED', 'ABORT')
SKIP_ADGROUP = ('EXPIRED', 'COMPLETED', 'ABORT', 'DRAFT')
# The portal sends the signed-in user's id with every edit; override in config.json ("updated_by") if needed.
UPDATED_BY = CFG.get('updated_by', '75292bbd.fc12.4f46.b514.07ed80056793y3daeXAWyo')

LOGDIR = ROOT / 'logs'
LOGDIR.mkdir(exist_ok=True)
LOGFILE = LOGDIR / 'floor_guard.log'
CSVFILE = LOGDIR / 'floor_guard.csv'


def log(*a):
    line = datetime.now().strftime('%Y-%m-%d %H:%M:%S ') + ' '.join(str(x) for x in a)
    print(line, flush=True)
    with open(LOGFILE, 'a', encoding='utf-8') as f:
        f.write(line + '\n')


def call(page, endpoint, body, tries=3):
    """POST to a campaign-catalog endpoint from inside the signed-in page. Returns the 'data' part."""
    last = ''
    for i in range(tries):
        try:
            r = page.evaluate(JS_POST, [CAT + endpoint, body, AA, BA])
        except Exception as e:
            last = str(e); page.wait_for_timeout(5000 * (i + 1)); continue
        if r['status'] in (401, 403):
            raise SystemExit('Myntra session has expired. Run:  python fetch_myntra.py --login')
        try:
            j = json.loads(r['text'])
        except ValueError:
            j = {}
        ok = str((j.get('status') or {}).get('statusCode')) == '200' and (j.get('status') or {}).get('statusType') != 'FAILURE'
        ok = ok or j.get('statusType') == 'SUCCESS'
        if ok:
            return j.get('data') if j.get('data') is not None else {}
        last = r['text'][:300]
        page.wait_for_timeout(5000 * (i + 1))
    raise RuntimeError(f'{endpoint}: {last}')


def campaigns(page):
    out, pg = [], 1
    while True:
        d = call(page, 'getCampaignDetails', {'payload': {
            'entity_filter': [{'field': 'CAMPAIGN_TYPE', 'operator': 'FILTER_OPERATOR_IN', 'values': ['PLA']},
                              {'field': 'AD_ACCOUNT_ID', 'operator': 'FILTER_OPERATOR_EQUALS', 'values': [AA]}],
            'pagination_context': {'page_number': pg, 'page_size': 100},
            'sort_by': [{'field': 'CREATED_ON', 'direction': 'SORT_DIRECTION_DESC'}],
            'search_spec': [{'searchable_fields': ['CAMPAIGN_ID', 'CAMPAIGN_NAME'], 'search_term': '', 'exact_match': False}]},
            'metadata': {'ad_account_id': AA, 'business_account_id': BA, 'network_account_id': ''}})
        rows = d.get('campaign_entries', [])
        out += rows
        if len(rows) < 100:
            return out
        pg += 1


def adgroups(page, campaign_ids):
    d = call(page, 'getAdGroups', {'entity_filter': [{'field': 'CAMPAIGN_ID', 'operator': 'FILTER_OPERATOR_IN', 'values': campaign_ids}],
                                   'pagination_context': {'page_number': 1, 'page_size': 500}})
    return d if isinstance(d, list) else []


def floor_of(page, adgroup_id):
    st = call(page, 'getAllAdGroupStyles', {'ad_group_id': adgroup_id, 'page_number': 1, 'page_size': 10000})
    styles = (st or {}).get('styles') or []
    if not styles:
        return 0.0
    f = call(page, 'getMaxFloorPrice', {'style_ids': styles})
    return float((f or {}).get('max_floor_price') or 0)


def needed_bid(floor):
    """Floor rounded up to the next whole rupee; Rs 1 is the portal minimum."""
    return max(1, math.ceil(round(floor, 2) - 1e-9))


DAILY_LOCK = LOGDIR / 'daily.lock'
GUARD_LOCK = LOGDIR / 'guard.lock'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true', help='report only, change nothing')
    ap.add_argument('--show', action='store_true', help='show the browser window')
    args = ap.parse_args()

    log('===== floor guard start', '(dry run)' if args.dry_run else '')
    # The daily dashboard run uses the same browser profile: never run at the same time as it.
    if DAILY_LOCK.exists() and (datetime.now().timestamp() - DAILY_LOCK.stat().st_mtime) < 90 * 60:
        log('Daily dashboard run in progress - skipping this check (next one in 2 hours).')
        return 0
    GUARD_LOCK.write_text(datetime.now().isoformat())
    try:
        return run(args)
    finally:
        try:
            GUARD_LOCK.unlink()
        except OSError:
            pass


def run(args):
    with sync_playwright() as p:
        try:
            ctx = open_browser(p, headless=not args.show)
        except Exception as e:
            # Usually the daily dashboard run is using the same browser profile right now.
            log('Browser profile busy (daily run in progress?) - skipping this run.', str(e)[:150])
            return 0
        try:
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            safe_goto(page, PORTAL)
            if 'advertising.myntra.com' not in page.url or not signed_in(page):
                log('NOT SIGNED IN to Myntra Ads - nothing checked. Run:  python fetch_myntra.py --login')
                return 1

            camps = [c for c in campaigns(page) if not any(s in str(c.get('campaign_status', '')).upper() for s in SKIP_CAMPAIGN)]
            cids = [c['campaign_id'] for c in camps]
            cname = {c['campaign_id']: c.get('campaign_name', c['campaign_id']) for c in camps}
            ags = []
            for i in range(0, len(cids), 40):
                ags += adgroups(page, cids[i:i + 40])
            ags = [a for a in ags if not any(s in str(a.get('ad_group_status', '')).upper() for s in SKIP_ADGROUP)]
            log(f'Checking {len(ags)} ad groups in {len(cids)} campaigns')

            raised, below, checked, errors = [], 0, 0, 0
            now = datetime.now().strftime('%Y-%m-%d %H:%M')
            for a in ags:
                name, agid, cid = a.get('ad_group_name'), a['ad_group_id'], a['campaign_id']
                try:
                    floor = floor_of(page, agid)
                except Exception as e:
                    errors += 1; log('  could not read minimum CPC for', name, str(e)[:120]); continue
                checked += 1
                need = needed_bid(floor)
                bids = [(b['placement'], float(b['bid_amount'])) for b in (a.get('placementBids') or [])]
                low = [(pl, v) for pl, v in bids if round(v, 2) < need]
                if not low:
                    continue
                below += 1
                final = [max(v, need) for _, v in bids]
                desc = ', '.join(f'{pl} {v:.2f}->{need}' for pl, v in low)
                if args.dry_run:
                    log(f'  WOULD RAISE {name} ({cname.get(cid, cid)}): min CPC {floor:.2f} | {desc}')
                    continue
                body = {'ad_group_details': {'cpc': round(sum(final) / len(final), 2), 'features': {'smart_bid': False},
                                             'campaign_id': cid, 'ad_group_id': agid, 'updated_by': UPDATED_BY},
                        'update_metadata': {'placement_edit': {'placement_bids_modified': [{'placement': pl, 'bid_amount': need} for pl, _ in low]}}}
                try:
                    call(page, 'updateAdGroup', body)
                except Exception as e:
                    errors += 1; log(f'  FAILED to raise {name}: {str(e)[:150]}'); continue
                log(f'  RAISED {name} ({cname.get(cid, cid)}): min CPC {floor:.2f} | {desc}')
                for pl, v in low:
                    raised.append([now, cname.get(cid, cid), name, agid, pl, f'{v:.2f}', need, f'{floor:.2f}'])

            if raised:
                new = not CSVFILE.exists()
                with open(CSVFILE, 'a', newline='', encoding='utf-8') as f:
                    w = csv.writer(f)
                    if new:
                        w.writerow(['time', 'campaign', 'ad_group', 'ad_group_id', 'placement', 'old_bid', 'new_bid', 'min_cpc'])
                    w.writerows(raised)
            log(f'Done: {checked} checked, {below} below minimum, {len(raised)} placement bids raised, {errors} errors')
            return 0 if not errors else 2
        finally:
            ctx.close()


if __name__ == '__main__':
    sys.exit(main())
