# Myntra Ads – Performance & Budget Tracker

A dashboard for NatHabit's Myntra Ads account (AA215598), published with GitHub Pages and refreshed every morning by a Python script on your PC.

**Tabs**
- **Daily funnel:** impressions → clicks → units → revenue, with CTR, CPC, CVR and ROAS, by campaign and ad group, for any date range. It also shows daily-limit use per ad group.
- **Products:** the same funnel by style ID, plus a day-by-day view per style.
- **Keywords:** keyword × ad group performance (30 or 90 days) with a call on each, plus the search terms shoppers actually typed.
- **Budget & changes:** ad-group daily limits and balances, campaign runway, and a before/after verdict for every budget change you log.

## How it works

```
fetch_myntra.py  ── signs in with your saved browser login, asks Myntra Ads for the reports,
                    waits for them, downloads them to raw/<date>/, and reads campaign + ad-group settings
build_data.py    ── turns raw/ into docs/data/*.json (+ reads changes.csv)
docs/            ── the website (index.html + JS) that GitHub Pages serves
run_daily.bat    ── git pull → fetch → build → git commit + push   (scheduled daily)
```

Reports pulled each day (data up to yesterday):

| File | Myntra report | Window |
|---|---|---|
| daily.csv | Consolidated Daily Report | last 90 days |
| product.csv | Consolidated Product Report | last 90 days |
| keywords_1..3.csv | Keyword Targeting Keyword Report | three 30-day windows (Myntra fails a single 90-day one) |
| search_terms_30d / 90d.csv | Keyword Targeting Search Term Report | 30 and 90 days |

## One-time setup (Windows)

1. **Install** Python 3.10+, Git and Google Chrome. Then in this folder:
   ```
   pip install -r requirements.txt
   python -m playwright install chromium
   ```
2. **Create the GitHub repo.** Make a new repository (e.g. `myntra-ads-dashboard`), push this folder to it, and put `your-username/myntra-ads-dashboard` in `config.json` → `github_repo`.
   ```
   git init && git add . && git commit -m "Myntra Ads dashboard"
   git branch -M main
   git remote add origin https://github.com/<you>/myntra-ads-dashboard.git
   git push -u origin main
   ```
3. **Turn on Pages.** In the repo, go to Settings → Pages → Deploy from a branch → `main` / `/docs`. The site appears at `https://<you>.github.io/myntra-ads-dashboard/`.
4. **Sign in to Myntra once:**
   ```
   python fetch_myntra.py --login
   ```
   A Chrome window opens. Sign in to Myntra Ads (Google or email + password). When you see Additional Reports, press Enter in the terminal. The login is saved in `.myntra-profile/`, which is never committed.
5. **Test a full run:** double-click `run_daily.bat`, then check `logs\run.log`. The first run takes 10–25 minutes while Myntra builds the reports.
6. **Schedule it:** double-click `schedule_daily.bat`. It creates a Windows task that runs every day at 09:40 while you're logged in.

If the log says **"session has expired"**, run `python fetch_myntra.py --login` again.

## Logging budget changes

Changes live in `changes.csv` in the repo:

```
date,campaign_id,adgroup_id,change_type,old_value,new_value,by,note
2026-12-05,CMP1034605,ADG1034607,Raise daily limit,2000,3000,Daksh,hits limit by 3pm; ROAS 4+
```

On the dashboard, **Budget & changes → Log a budget change** builds this line for you and opens `changes.csv` on GitHub. Paste it as a new last line and commit. The next daily run picks it up, and the result appears under **Did the change work?** after 7 days. `adgroup_id` is optional. Leave it empty for a whole-campaign change.

## Minimum CPC guard (every 2 hours)

During sales Myntra raises each product's minimum CPC. An ad group bidding below it stops showing.
`floor_guard.py` checks every running ad group and raises any placement bid that is below the minimum
to the minimum rounded **up** to the next rupee (e.g. 4.86 -> 5). It never lowers a bid.

- Set up once: double-click **schedule_floor_guard.bat** (runs at 00:50, 02:50 ... 22:50, and once straight away).
- Check only, change nothing: `python floor_guard.py --dry-run`
- What it did: `logs\floor_guard.log` (every run) and `logs\floor_guard.csv` (every bid raised).
- Stop it: `schtasks /Delete /TN "Myntra Ads minimum CPC guard" /F`

## Settings

`config.json` holds the account IDs, history length, the default target and break-even ROAS, and the team names for the "Changed by" list. Target and break-even can also be changed on the page; that is saved per browser.

## ⚠️ Who can see it

**A GitHub Pages site is public to anyone with the link**, even if the repository is private, unless your organisation is on GitHub Enterprise Cloud with private Pages. This dashboard shows ad spend, revenue and ROAS by product. The page tells search engines not to index it, but that doesn't stop anyone who has the link. If that's a problem, use one of these:
- **GitHub Enterprise Cloud:** set Pages visibility to Private (Settings → Pages).
- **Cloudflare Pages + Cloudflare Access (free for small teams):** deploy the `docs/` folder and allow only `@nathabit.in` emails.
- **Keep it local:** open `docs/index.html` through a local server (`python -m http.server -d docs`) and skip publishing.

## Monthly plan (Plan vs actual tab)

Put each month's plan in `plans/`, named `YYYY-MM.xlsx` (e.g. `plans/2027-01.xlsx`). The sheet needs `nh_sku`, `campaign_name`, `adgroup_name` and the month columns (`Jan Spend`, `Jan clicks`, `Jan Units`, `Jan Rev`, `Jan Imp`). The next daily run publishes it.
SKU → style ID is learned from single-SKU ad groups; for shared ad groups add `nh_sku,style_id` lines to `plans/sku_map.csv`.
