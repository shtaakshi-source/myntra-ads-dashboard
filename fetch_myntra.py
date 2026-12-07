"""Pull everything the dashboard needs from the Myntra Ads portal.

Uses a saved browser login (Playwright persistent profile in .myntra-profile/), then calls the
same endpoints the portal itself calls:
  - reports:   generateAdditionalReport -> getAdditionalReport (poll) -> getReportDownloadUrl -> download CSV
  - settings:  getCampaignDetails (budgets, balances, status) and getAdgroupDetails (daily limits, bids)

Run once with --login to sign in (a browser window opens), then daily without flags.

Output: raw/<YYYY-MM-DD>/  daily.csv, product.csv, keywords_1.csv..keywords_3.csv,
        search_terms_30d.csv, search_terms_90d.csv, campaigns.json, adgroups.json
"""
import argparse, json, sys, time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
CFG = json.loads((ROOT / 'config.json').read_text())
AA, BA = CFG['ad_account_id'], CFG['business_account_id']
PORTAL = f'https://advertising.myntra.com/ad-user/additional-reports?bAccountId={BA}&aAccountId={AA}'
API = 'https://spectrum-advertising-api.myntra.com/api/mint/'
IST = timezone(timedelta(hours=5, minutes=30))

T_DAILY = 'REPORT_TYPE_CONSOLIDATED_DAILY_DYNAMIC_BIDDING_REPORT'
T_PRODUCT = 'REPORT_TYPE_CONSOLIDATED_PRODUCT_REPORT'
T_KEYWORD = 'REPORT_TYPE_KEYWORD_TARGETING_KEYWORD_REPORT'
T_TERMS = 'REPORT_TYPE_KEYWORD_TARGETING_SEARCH_TERM_REPORT'

# Runs inside the logged-in portal page, so the portal's own cookies are used.
JS_POST = """async ([url, body, aa, ba]) => {
  const r = await fetch(url, { method: 'POST', credentials: 'include',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest',
               'ad-account-id': aa, 'business-account-id': ba, 'x-myntra-app-name': 'mintadvantage' },
    body: JSON.stringify(body) });
  return { status: r.status, text: await r.text() };
}"""


def log(*a):
    print(datetime.now().strftime('%H:%M:%S'), *a, flush=True)


def ms_range(start, end):
    """IST calendar days -> the portal's millisecond date_filter (start 00:00:00, end 23:59:59)."""
    s = datetime(start.year, start.month, start.day, tzinfo=IST)
    e = datetime(end.year, end.month, end.day, 23, 59, 59, tzinfo=IST)
    return int(s.timestamp() * 1000), int(e.timestamp() * 1000)


class Portal:
    def __init__(self, page):
        self.page = page

    def post(self, path, body, attempts=5):
        last = ''
        for attempt in range(attempts):
            try:
                r = self.page.evaluate(JS_POST, [API + path, body, AA, BA])
            except Exception as e:           # page hiccup / network blip
                last = str(e); time.sleep(10 * (attempt + 1)); continue
            if r['status'] in (401, 403):
                raise SystemExit('Myntra session has expired. Run:  python fetch_myntra.py --login')
            last = f'HTTP {r["status"]} {r["text"][:300]}'
            if r['status'] == 200:
                try:
                    j = json.loads(r['text'])
                except ValueError:
                    j = {}
                if str(j.get('status', {}).get('statusCode')) == '200':
                    return j.get('data') or {}
            # Myntra sometimes answers with a temporary server error: wait and try again
            log(f'  Myntra error on {path.split("/")[-1]} (try {attempt + 1}/{attempts}), retrying...')
            time.sleep(10 * (attempt + 1))
        raise RuntimeError(f'{path}: {last}')

    # ---------- reports ----------
    def list_reports(self, pages=2):
        out = []
        for p in range(1, pages + 1):
            d = self.post('reporting/getAdditionalReport', {'ad_account_id': AA, 'business_account_id': BA,
                          'pagination_context': {'page_number': p, 'page_size': 100},
                          'sort_by': [{'field': 'created_on', 'direction': 'SORT_DIRECTION_DESC'}]})
            out += d.get('report_entities', [])
        return out

    def request_report(self, rtype, start, end):
        s, e = ms_range(start, end)
        # reuse a finished report for the same type and dates if one was made today
        today0 = ms_range(datetime.now(IST).date(), datetime.now(IST).date())[0]
        for r in self.list_reports(1):
            if (r['seller_report_type'] == rtype and int(r['start_date']) == s and int(r['end_date']) == e
                    and int(r['created_on']) >= today0 and r['report_status'] != 'REPORT_STATUS_FAILED'):
                log('  reusing', r['report_id'], rtype.split('TYPE_')[1], start, end)
                return r['report_id']
        t0 = int(time.time() * 1000) - 60_000
        self.post('reporting/generateAdditionalReport', {'ad_account_id': AA, 'business_account_id': BA,
                  'date_filter': {'start_date': s, 'end_date': e}, 'seller_report_type': rtype, 'entity_filter': []})
        for _ in range(10):
            time.sleep(3)
            for r in self.list_reports(1):
                if r['seller_report_type'] == rtype and int(r['start_date']) == s and int(r['end_date']) == e and int(r['created_on']) >= t0:
                    log('  requested', r['report_id'], rtype.split('TYPE_')[1], start, end)
                    return r['report_id']
        raise RuntimeError(f'Report request for {rtype} {start}..{end} did not appear in the list')

    def wait_and_download(self, jobs, outdir, timeout_min=45):
        """jobs: {filename: report_id}. Polls until each is COMPLETED, then downloads it."""
        pending, deadline = dict(jobs), time.time() + timeout_min * 60
        failed = []
        while pending and time.time() < deadline:
            try:
                status = {r['report_id']: r['report_status'] for r in self.list_reports(3)}
            except RuntimeError as e:
                log('  could not read the report list this time, will retry:', str(e)[:120]); time.sleep(30); continue
            for name, rid in list(pending.items()):
                st = status.get(rid)
                if st == 'REPORT_STATUS_COMPLETED':
                    try:
                        url = self.post('reporting/getReportDownloadUrl', {'ad_account_id': AA, 'report_id': rid, 'business_account_id': BA})['url']
                        resp = requests.get(url, timeout=300); resp.raise_for_status()
                    except Exception as e:
                        log(f'  download of {name} failed, will retry:', str(e)[:120]); continue
                    (outdir / name).write_bytes(resp.content)
                    log(f'  downloaded {name} ({len(resp.content) / 1e6:.1f} MB)')
                    pending.pop(name)
                elif st == 'REPORT_STATUS_FAILED':
                    log(f'  FAILED on Myntra side: {name} ({rid})'); failed.append(name); pending.pop(name)
            if pending:
                time.sleep(20)
        if pending:
            log('  timed out waiting for:', ', '.join(pending)); failed += list(pending)
        return failed

    # ---------- campaign & ad group settings ----------
    def campaigns(self):
        out, page = [], 1
        while True:
            d = self.post('campaign-catalog/getCampaignDetails', {'payload': {
                'entity_filter': [{'field': 'CAMPAIGN_TYPE', 'operator': 'FILTER_OPERATOR_IN', 'values': ['PLA']},
                                  {'field': 'AD_ACCOUNT_ID', 'operator': 'FILTER_OPERATOR_EQUALS', 'values': [AA]}],
                'pagination_context': {'page_number': page, 'page_size': 100},
                'sort_by': [{'field': 'CREATED_ON', 'direction': 'SORT_DIRECTION_DESC'}],
                'search_spec': [{'searchable_fields': ['CAMPAIGN_ID', 'CAMPAIGN_NAME'], 'search_term': '', 'exact_match': False}]},
                'metadata': {'ad_account_id': AA, 'business_account_id': BA, 'network_account_id': ''}})
            rows = d.get('campaign_entries', [])
            out += rows
            if len(rows) < 100: break
            page += 1
        return out

    def adgroups(self, campaign_id):
        out, page = [], 1
        while True:
            d = self.post('campaign-catalog/getAdgroupDetails', {'payload': {
                'entity_filter': [{'field': 'CAMPAIGN_ID', 'operator': 'FILTER_OPERATOR_EQUALS', 'values': [campaign_id]}],
                'pagination_context': {'page_number': page, 'page_size': 50},
                'sort_by': [{'field': 'CREATED_ON', 'direction': 'SORT_DIRECTION_DESC'}],
                'search_spec': [{'searchable_fields': ['ADGROUP_ID', 'ADGROUP_NAME'], 'search_term': '', 'exact_match': False}]},
                'metadata': {'ad_account_id': AA, 'business_account_id': BA, 'network_account_id': ''}})
            rows = d.get('ad_group_details', [])
            out += rows
            if len(rows) < 50: break
            page += 1
        return out


def find_chrome():
    import os
    for base in [os.environ.get('PROGRAMFILES', r'C:\Program Files'), os.environ.get('PROGRAMFILES(X86)', r'C:\Program Files (x86)'),
                 os.environ.get('LOCALAPPDATA', '')]:
        p = Path(base) / 'Google' / 'Chrome' / 'Application' / 'chrome.exe'
        if base and p.exists():
            return str(p)
    return None


def manual_login():
    """Open a normal (not automated) Chrome window on the saved profile, so Google/Myntra sign-in isn't blocked."""
    import subprocess
    chrome = find_chrome()
    if not chrome:
        sys.exit('Google Chrome not found. Install Chrome, then run this again.')
    profile = ROOT / '.myntra-profile'; profile.mkdir(exist_ok=True)
    proc = subprocess.Popen([chrome, f'--user-data-dir={profile}', '--no-first-run', '--no-default-browser-check', '--new-window', PORTAL])
    print('\nA Chrome window has opened. In it:')
    print('  1. Sign in to Myntra Ads (Login with Google, or Use Email And Password).')
    print('  2. Wait until you see the Additional Reports page.')
    print('  3. CLOSE that Chrome window completely.')
    input('Then press Enter here... ')
    try:
        proc.wait(timeout=20)
    except Exception:
        proc.terminate()
        time.sleep(3)


def safe_goto(page, url, tries=4):
    for i in range(tries):
        try:
            page.goto(url, wait_until='domcontentloaded', timeout=60000)
        except Exception:
            pass        # a redirect (e.g. to the login page) interrupts the load; we check sign-in below
        page.wait_for_timeout(6000)
        if not page.url.startswith('chrome-error'):
            return
        log(f'  Myntra page did not load (no connection?) - retrying in {30 * (i + 1)} s')
        page.wait_for_timeout(30000 * (i + 1))


def signed_in(page):
    try:
        r = page.evaluate(JS_POST, [API + 'reporting/getAdditionalReport',
                          {'ad_account_id': AA, 'business_account_id': BA, 'pagination_context': {'page_number': 1, 'page_size': 1},
                           'sort_by': [{'field': 'created_on', 'direction': 'SORT_DIRECTION_DESC'}]}, AA, BA])
        return r['status'] == 200 and '"statusCode":"200"' in r['text'].replace(' ', '')
    except Exception:
        return False


def open_browser(p, headless):
    profile = ROOT / '.myntra-profile'
    # Myntra blocks headless browsers, so the daily run uses a real Chrome window placed off-screen
    args = [] if not headless else ['--window-position=-32000,-32000', '--window-size=1366,850']
    kw = dict(user_data_dir=str(profile), headless=False, args=args, viewport={'width': 1366, 'height': 850}, accept_downloads=True)
    try:
        return p.chromium.launch_persistent_context(channel='chrome', **kw)   # installed Google Chrome: Google sign-in works better
    except Exception:
        return p.chromium.launch_persistent_context(**kw)                   # fall back to Playwright's Chromium


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--login', action='store_true', help='open a browser window to sign in to Myntra Ads once')
    ap.add_argument('--show', action='store_true', help='run with the browser visible')
    ap.add_argument('--skip-reports', action='store_true', help='only refresh campaign/ad-group settings')
    args = ap.parse_args()

    if args.login:
        manual_login()

    with sync_playwright() as p:
        ctx = open_browser(p, headless=not args.show)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        safe_goto(page, PORTAL)
        if page.url.startswith('chrome-error'):
            ctx.close()
            sys.exit('Could not reach advertising.myntra.com from this PC (no internet, VPN or firewall?). Nothing was fetched; try again later.')
        if 'advertising.myntra.com' not in page.url or not signed_in(page):
            ctx.close()
            sys.exit('Not signed in to Myntra Ads (still on: ' + page.url.split('?')[0] + ').\n'
                     'Run:  python fetch_myntra.py --login   and sign in, then close that Chrome window before pressing Enter.')
        portal = Portal(page)

        day = datetime.now(IST).date() - timedelta(days=1)          # data runs to yesterday
        outdir = ROOT / 'raw' / day.isoformat(); outdir.mkdir(parents=True, exist_ok=True)
        log('Signed in. Data up to', day, '->', outdir)

        log('Campaign and ad-group settings...')
        camps = portal.campaigns()
        live_ish = [c for c in camps if c.get('campaign_status') != 'CAMPAIGN_EXPIRED']
        ags = []
        for c in live_ish:
            ags += portal.adgroups(c['campaign_id']); time.sleep(0.3)
        (outdir / 'campaigns.json').write_text(json.dumps(camps))
        (outdir / 'adgroups.json').write_text(json.dumps(ags))
        log(f'  {len(camps)} campaigns, {len(ags)} ad groups')

        failed = []
        if not args.skip_reports:
            H, K = CFG['days_of_history'], CFG['keyword_window_days']
            start = day - timedelta(days=H - 1)
            log('Requesting reports...')
            jobs = {
                'daily.csv': portal.request_report(T_DAILY, start, day),
                'product.csv': portal.request_report(T_PRODUCT, start, day),
                'search_terms_30d.csv': portal.request_report(T_TERMS, day - timedelta(days=K - 1), day),
                'search_terms_90d.csv': portal.request_report(T_TERMS, start, day),
            }
            # Myntra fails one 90-day keyword report, so ask for three 30-day windows.
            for i in range(3):
                e = day - timedelta(days=K * i); s = e - timedelta(days=K - 1)
                jobs[f'keywords_{i + 1}.csv'] = portal.request_report(T_KEYWORD, s, e)
            (outdir / 'report_ids.json').write_text(json.dumps(jobs, indent=1))
            log('Waiting for Myntra to finish the reports (usually 5-20 minutes)...')
            failed = portal.wait_and_download(jobs, outdir)
        ctx.close()
    if failed:
        log('Some reports are missing:', ', '.join(failed), '- the dashboard will use the last good copy.')
    log('Done.')


if __name__ == '__main__':
    main()
