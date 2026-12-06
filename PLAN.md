# PLAN.md — B3 Daily Insights

Reuses the "projectx" stack and working rules. Do not re-plan the stack; deviations are listed explicitly under "Stack".

---

## 1. Product

A private web app that keeps a database of B3 equities and FIIs, updates it automatically every trading day, and sends the owner a short daily digest of insights.

- **Users:** the owner only for the pilot (single allowlisted email). Not a public product.
- **Why private:** B3 states that its market data is for informational consultation under its terms of use. Redistributing it on a public site needs a licence, so the app stays behind login.
- **Core jobs:**
  1. Keep ~10 years of daily prices for stocks, units, FIIs and ETFs (no BDRs for now).
  2. Keep dividends/distributions (proventos) and quarterly/annual financials (CVM).
  3. Keep the owner's transactions (buys, sells, corporate events) and derive current positions from them; plus a watchlist. Entered manually or by CSV import (see §4.8).
  4. Every trading day: ingest the new session, recompute signals, send a digest, show it on a dashboard.
- **Daily email for the pilot (decided) — three sections, in this order:**
  1. **Posição do dia:** every XP holding with quantity, average price, last close, day change, market value, P&L (R$ and %), weight; subtotals by class (stocks, FIIs, ETFs, fixed income) and total.
  2. **Insights da carteira:** insights about current positions only (see "Positions" and "Position vs market" below).
  3. **Boas oportunidades de compra:** a short list of B3 stocks/FIIs that pass the owner's screening rules. **Rules are TBD — the owner will define them later.** Build the section with a pluggable rule engine and a placeholder rule set, clearly labelled "regras provisórias" in the email until the owner approves real rules.
- Universe for screening: B3 stocks, units, FIIs and ETFs. **No BDRs for now.**
- Send time: ~10:00 Sydney, Tuesday–Saturday (covers the Monday–Friday B3 sessions, after B3 publishes the daily file). Configurable.
- **Example insights (rule-based for the pilot; the "Positions" and "Position vs market" groups are in scope now, the rest feed section 3 once rules are agreed):**
  - Positions: daily and month-to-date move, price vs your average price, unrealized P&L with and without dividends received, yield on cost, weight in portfolio and concentration warnings (e.g. one FII > 50% of FII holdings).
  - Position vs market: each holding vs its benchmark (IBOV for stocks, IFIX for FIIs, CDI) since purchase; vs peers in the same segment (DY, P/VP, drop); "you could add at below your average price" alerts.
  - Watchlist / universe: biggest drops over 1/5/20 days; near 52-week low; dividend yield (12m) above a threshold with ≥ N years of consistent payments; FIIs with P/VP below threshold.
  - Events: new dividend announced or ex-date tomorrow for a held/watched ticker; new DFP/ITR filed.
  - Data health: "ingest ran / failed / B3 file late".
- UI is in Brazilian Portuguese, plain and warm. Code, comments, commits and docs in English.

## 2. What counts as a finished pilot

- Backfill loaded for the agreed scope and years; 20 random closes spot-checked against an independent source (Mais Retorno or B3) with zero mismatches beyond rounding.
- 10 consecutive B3 trading days where, with no manual action: ingest succeeded (or a failure alert was sent), the digest arrived, and the dashboard showed the same numbers.
- Holidays handled (no false "failure" on a B3 holiday).
- Adjusted-return calculation verified on at least 3 tickers with known splits/grupamentos and dividends.
- Derived positions match the owner's current XP statement (quantities exact, average price within R$0.01).
- Total running cost R$ 0 / A$ 0.

## 3. Stack

| Part                 | Choice                                                                        | Notes for this project                                                                                                                                                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web app + API        | Next.js (App Router, TypeScript) on Vercel                                    | Dashboard, login, positions, job endpoints. Preview deployment per PR.                                                                                                                                                                                                                                                                   |
| Database             | MongoDB Atlas free tier                                                       | Region: São Paulo if offered on free tier. Prices in a **time-series collection**. Free tier storage is small (check current limit, ~512 MB) — see §4.5 sizing rule.                                                                                                                                                                     |
| DNS + scheduled jobs | Cloudflare                                                                    | Worker cron calls secured Vercel job endpoints. Check current limits of Vercel cron vs Cloudflare cron and document the choice in docs/decisions.md.                                                                                                                                                                                     |
| Heavy one-off jobs   | **GitHub Actions (deviation)**                                                | The 10-year backfill and CVM yearly zips are too big for a serverless function's time/memory limits. Run them as a manual (`workflow_dispatch`) GitHub Action with a script in `scripts/`. Daily ingest stays on Cloudflare cron → Vercel endpoint if it fits the limits; otherwise move it to a scheduled GitHub Action and record why. |
| Messaging            | **Email digest first**; WhatsApp optional                                     | Owner lives in Sydney; email is simplest. WhatsApp Cloud API only if owner asks (verify rules/pricing first).                                                                                                                                                                                                                            |
| Email                | Transactional provider with free tier — **proposal: Resend** (owner approves) | Verify current free-tier limits; one email/day is well within any of them.                                                                                                                                                                                                                                                               |
| Login                | Email magic link                                                              | Allowlist = owner's email only.                                                                                                                                                                                                                                                                                                          |
| Payments             | None                                                                          | Not in scope.                                                                                                                                                                                                                                                                                                                            |
| LLM summaries        | **Not in pilot**                                                              | Optional later: a paid LLM API call to write the digest in prose. Needs owner approval (costs money).                                                                                                                                                                                                                                    |

## 4. Core logic

### 4.1 Data sources

| Data                                  | Source                                                                                                                              | First load                                                           | Update                        |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------- |
| Daily prices (OHLC, volume, trades)   | B3 COTAHIST — yearly `COTAHIST_AYYYY.ZIP`, daily `COTAHIST_DDDMMYYYY.ZIP`                                                           | Yearly files for the agreed years + daily files for the current year | Daily file after each session |
| Company register (CNPJ, name, status) | CVM Dados Abertos — cia_aberta cadastral                                                                                            | Full file                                                            | Weekly                        |
| Financial statements                  | CVM Dados Abertos — DFP (annual), ITR (quarterly) yearly zips                                                                       | All agreed years                                                     | Re-pull current year weekly   |
| Dividends / corporate actions         | **Open question** — candidates: B3 listed-company corporate-actions pages, brapi (free tier is limited), or derive from CVM filings | Phase 2 spike decides                                                | Daily                         |
| Owner transactions / positions        | Manual entry or CSV upload (XP "negociações" export or B3 Área do Investidor export — format to confirm with a real file)           | Import full history of trades                                        | On change                     |
| Benchmarks                            | IBOV / IFIX from COTAHIST index rows or B3 index files; CDI from BCB SGS (series 12)                                                | Same years as prices                                                 | Daily                         |

### 4.2 COTAHIST parsing

- Fixed-width TXT (layout PDF from B3). Implement a typed parser with fixtures from real files.
- Keep: BDI `02` (standard lot), `12` (FIIs); market type `010` (spot). Optionally `14` and ETFs per scope decision.
- Prices are stored as published: **unadjusted**, divided by the quote factor field. Never store adjusted prices as raw.

### 4.3 Adjusted prices and returns

- Computed from raw prices + corporate actions (splits, grupamentos, bonificações, dividends/JCP).
- Unit-tested against hand-computed cases.

### 4.4 Calendar and time

- B3 trading calendar (holidays) in code with a test per year.
- Store all timestamps in UTC; market dates as `YYYY-MM-DD` in `America/Sao_Paulo`. Owner's zone `Australia/Sydney` for digest send time.
- Daily job target: after B3 publishes the daily file (measure actual publish time in Phase 2), e.g. ~10:00 Sydney; retry hourly until a cutoff, then send a "file late/failed" alert.

### 4.5 Storage and sizing rule

- Measure: load 1 year of scope into Atlas, record storage size, extrapolate to 10 years.
- If projected > 70 % of the free-tier limit: keep daily rows for the last N years in Atlas and month-end rows for older years; keep full daily history as compressed Parquet in a GitHub release or object storage (decide with owner).

### 4.6 Insight engine

- Pure functions: `(prices, actions, financials, positions, config) → Insight[]`, each insight with type, ticker, numbers, Portuguese text, severity.
- Thresholds in a config the owner can edit on the dashboard.
- Idempotent: rerunning the same date produces the same insights and doesn't send a duplicate email.

### 4.7 Ingest idempotency

- Upsert on `(date, ticker)`. A run records status in a `job_runs` collection (date, source, rows, duration, error).

### 4.8 Positions data model

Transactions are the source of truth; positions are derived, never typed in directly (except an optional "opening balance" transaction when full history isn't available).

**`assets`** — one per instrument
`_id, ticker, assetClass (stock | unit | fii | etf | bdr | tesouro | fixed_income | crypto | cash), name, cnpj, segment, currency, priceSource (b3 | manual | other), active`
Pilot prices B3 assets automatically; other classes use manual prices and are optional (§7 Q8).

**`accounts`** — where it's held
`_id, name (e.g. "XP"), institution, currency`

**`transactions`**
`_id, accountId, assetId, tradeDate, settleDate, type (buy | sell | opening_balance | split | reverse_split | bonus | subscription | amortization | transfer_in | transfer_out), quantity, unitPrice, fees, total, note, source (manual | csv:<file> ), importBatchId, createdAt`

**`income`** — cash received
`_id, accountId, assetId, type (dividend | jcp | fii_distribution | amortization | interest), exDate, payDate, grossPerUnit, quantityEligible, grossAmount, taxWithheld, netAmount, source`
Auto-generated from corporate-actions data × quantity held at the ex-date, with manual override.

**`positions`** (materialized, recomputed after any transaction/income change and after each daily ingest)
`accountId, assetId, quantity, avgCost, costBasis, lastPrice, lastPriceDate, marketValue, unrealizedPnl, unrealizedPnlPct, incomeReceived12m, incomeReceivedTotal, totalReturnPct (price + income), yieldOnCost12m, weightInPortfolio, weightInClass, firstBuyDate, benchmarkReturnSinceFirstBuy`

**`position_snapshots`** — one row per asset per trading day (or month-end for older history) so the dashboard can chart portfolio value and P&L over time.

**`watchlist`**
`assetId, reason, targetPrice, addedAt`

**Rules (unit-tested in Phase 1)**

- Average cost follows the Brazilian convention: buys update `avgCost = (qty×avg + buyQty×buyPrice + fees) / newQty`; sells do not change `avgCost`, they realize P&L.
- Splits/grupamentos change quantity and average cost, not cost basis. Bonificações add quantity at the cost declared by the company (recorded on the event).
- Realized P&L tracked per sell (input to an optional future tax report — not in pilot).
- Positions reconcile: for any date, `sum(transactions up to date)` = snapshot quantity. A check job flags mismatches.

**Scope of positions (decided)**

- One account: XP. Crypto (Binance) is out of scope for now.
- B3-listed holdings (stocks, FIIs, ETFs such as GOLD11) are priced automatically from COTAHIST.
- XP fixed income (CDB/LCA/LCI, later Tesouro Direto) is in scope as `fixed_income` assets valued by accruing % of CDI from BCB SGS series 12 (exempt vs taxable flag kept for net comparisons). Phase 3, after B3 holdings work.

**Seed data (decided: start from what we already have)**

- `data/seed/transactions_seed.csv` — B3 trades from XP brokerage notes Aug–Nov 2026 (GOLD11, 13 stocks, TRXF11, XPML11, plus the closed BBAS3 trade of Aug/Sep). Fees are 0 because XP's average price excludes them (verified on BBAS3: 15.85 = plain average of the four buys). Rows with `status=missing_qty_price` (GGRC11, GARE11, PVBI11, TGAR11, MCCI11, MXRF11) must be completed from the Nov note or a fresh XP position export before import.
- `data/seed/fixed_income_seed.csv` — XP fixed income lots with application date, rate and maturity; principal amounts are missing and must come from a fresh XP position export.
- Seed reflects the portfolio as of 26/11/2026. Anything traded after that, and the reinvestment of the LCA BNDES lots maturing 15/12/2026, must be added before go-live.
- Known gap: provisioned income from CMIG4 and VIVT3 (sold before Nov) — record as `income` rows only; their trades are not needed.

**Import**

- CSV importer with a preview screen (rows parsed, duplicates detected by date+ticker+qty+price), then confirm. Each import is a batch that can be undone as a whole.
- First import validated by comparing the derived positions to the owner's current XP position statement (quantities exact; average price within R$0.01).

### 4.10 Evolução, CDI e projeção (Phase 3) — decided 06/12/2026

Source: the owner's workbook `Simulacao_CDI_100_porcento_v8.xlsx` (analysed 06/12/2026). Its logic moves into the app; the spreadsheet stops being the record.

- **Cash-flow ledger** (`cash_flows`): dated aportes and retiradas per account (XP, Binance), imported once from the workbook's "Transações" sheet (98 rows, net R$ 249.981,75 up to 04/12/2026), then maintained in the admin. Fixes the workbook's fixed `$E$2:$E$98` ranges that silently ignore rows added later.
- _Update 2026-12-06:_ fixed income is valued from XP's last figure accrued by % CDI afterwards, not from the principal (see docs/decisions.md, Phase 3).
- **Daily total portfolio**, computed, not typed: B3 holdings + crypto (already in the app) + **fixed income accrued daily** (principal × Π(1 + CDI_d × % contracted), from `fixed_income_seed.csv` principals and BCB SGS series 12) + account cash (manual field until a source exists). Stored as a daily snapshot.
- **CDI shadow portfolio**: every net flow invested on its date at 100% of the daily CDI (BCB SGS 12). Label it **bruto** (the workbook calls it "CDI-NET" but applies no tax).
- **Metrics** (dashboard + daily email line): gain = total − net contributions; "% do CDI" = gain ÷ shadow gain (the workbook's metric, kept for continuity); **XIRR of the portfolio vs XIRR of the shadow** (fairer with large recent flows); AUD reserve = total × BRL→AUD (BCB PTAX) ÷ monthly cost, default **A$ 6.000**, alert in the email below **6 months** (both editable).
- **Projections** to **31/12/2030, 2035 and 2040**:
  - Planned contributions: **R$ 10.000 every month**, and **R$ 60.000 every May from 2027** (as in the workbook, the May amount replaces that month's R$ 10.000 — confirm with owner). Editable list in admin.
  - Rate scenarios side by side: **Focus path (base)** — Selic expectations from the BCB Focus survey (Olinda API), last annual value held after the survey horizon — and **fixed 13,65% a.a.** (the workbook's assumption). No projection from the portfolio's own past return (18 months, distorted by crypto and gold).
  - Output: projected total, contributions vs interest, per horizon and scenario.
- **Monthly chart**: contributions, interest and actual portfolio at month-ends (replaces "Gráfico Compounding").
- **Acceptance**: from the same flows and BCB CDI, the shadow portfolio equals the workbook's column F on 04/12/2026 (R$ 279.633,99) within R$ 1; projections are reproducible from the stored assumptions.

## 5. Phases and verification

One branch and one PR per phase. Stop for owner review after each.

| Phase                               | Scope                                                                                                                                                                                                                                                                                                                                                                                                           | Verified by                                                                                                                                               |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 Foundations                       | Next.js scaffold, TS strict, lint, tests, CI on PRs, `.env.example`, Vercel project + Atlas cluster connected, magic-link login with allowlist, docs/decisions.md with the cron-limits comparison                                                                                                                                                                                                               | CI green; preview deploy loads; login works for owner email only                                                                                          |
| 1 Core logic against fakes          | COTAHIST parser, calendar, adjusted-price math, position/avg-cost engine, insight engine, using fixture files and in-memory DB                                                                                                                                                                                                                                                                                  | Unit tests incl. real COTAHIST fixture lines, split/dividend cases, holiday cases, avg-cost cases (buy/sell/split/bonus)                                  |
| 2 Real integrations                 | Import seed CSVs (after gaps are filled) and reconcile with XP export; download from B3/CVM, Atlas writes, 1-year sizing test, dividends-source spike, backfill GitHub Action, daily endpoint + Cloudflare cron on a test schedule, email to owner                                                                                                                                                              | Sizing numbers in docs; 20-close spot check; 3 consecutive real daily runs on preview                                                                     |
| 3 Evolução, CDI e projeção + painel | See §4.10. Cash-flow ledger (import of the owner's "Transações" sheet + admin form), fixed-income accrual by % CDI, daily total portfolio, CDI shadow portfolio, gain / % CDI / XIRR vs CDI, AUD reserve, projections to 2030/2035/2040 under Focus and fixed-13.65% scenarios; dashboard with monthly chart, positions, insights by day, transactions CRUD + CSV import with preview/undo, settings — in pt-BR | Reproduces the owner's spreadsheet (v8) for 20/05/2025–04/12/2026 within R$ 1 on the CDI shadow; derived positions match XP; owner walkthrough on preview |
| 4 Production                        | Domain/DNS (if any), production cron, failure alerts, monitoring, 10-trading-day soak                                                                                                                                                                                                                                                                                                                           | Pilot criteria in §2 met                                                                                                                                  |
| 5 Later                             | Optional LLM-written digest, WhatsApp, BDRs, more insights                                                                                                                                                                                                                                                                                                                                                      | Separate plan                                                                                                                                             |

## 6. Tasks only the owner can do

- Create/confirm GitHub repo and grant Claude access (connect GitHub in claude.ai; Claude GitHub App on the repo).
- Confirm Vercel, MongoDB Atlas and Cloudflare accounts; create the Atlas free cluster (or approve Claude doing it) and put secrets in Vercel/Cloudflare/GitHub settings — never in chat or repo.
- Approve the email provider and verify the sending domain (or use the provider's test sender for the pilot).
- Register a domain only if wanted (a `*.vercel.app` URL is enough for a private app).
- Before go-live, download a fresh XP position export (PosicaoDetalhada .xlsx) to fill the seed gaps (6 FIIs' quantity/price, fixed-income principals) and add any trades after 26/11/2026, including where the LCA BNDES money went after 15/12.

## 7. Questions to ask the owner before starting

1. ~~Repo name?~~ **Answered:** new private repo `b3-daily-insights`.
2. Domain: none (vercel.app) or a domain? If a domain, which?
3. Digest channel: email only, or WhatsApp too?
4. ~~Scope?~~ **Answered:** stocks, units, FIIs, ETFs; no BDRs for now.
5. History depth: 10 years (from 2016) — confirm.
6. ~~Send time?~~ **Proposed default:** ~10:00 Sydney, Tue–Sat. Owner can change it.
7. ~~Which insights?~~ **Answered:** daily position + insights on current positions now; "good buys" screening rules to be discussed with the owner later (do not invent final rules).
8. ~~Crypto / fixed income?~~ **Answered:** all XP holdings including fixed income; no crypto for now.
9. ~~Trade history?~~ **Answered:** start from the seed files built from XP notes and position reports (§4.8).
10. ~~Accounts?~~ **Answered:** XP only.

## 8. Subagent split

- **Lead (planning + review):** architecture, data model, insight rules, reviewing every subagent diff before commit.
- **Subagent A:** scaffold, CI, lint, auth boilerplate (Phase 0).
- **Subagent B:** COTAHIST parser + fixtures + tests; B3 calendar + tests.
- **Subagent C:** CVM loaders (cadastral, DFP, ITR) + tests; CSV importer + preview/undo.
- **Subagent D:** dashboard UI components (Phase 3).
- Lead writes the adjusted-price math, average-cost/position engine and insight engine, or reviews them line by line.

## 9. Working rules

- Never push to main. One branch + PR per phase; stop for review.
- Ask before spending money, registering anything, messaging real numbers, deleting data or changing live DNS.
- No secrets in repo or chat.
- Respect source sites: throttle downloads, cache files, no parallel hammering.
- End each phase with a plain-language note in `docs/progress.md`: what works, how it was verified, what's open.

## 10. Starter prompt for Claude Code

"Read PLAN.md. Before writing code: ask me the questions in §7 and wait; tell me which owner-only tasks in §6 to start now; check which connections (Cloudflare, Vercel, MongoDB Atlas, GitHub) you have. Then do Phase 0 only, on a branch, open a PR, and stop."
