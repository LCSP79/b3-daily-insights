# Decisions

Short records of choices that shape the build. Newest first.

---

## 2026-12-06 — Scheduler moved to GitHub Actions (supersedes the Cloudflare choice below)

The daily job runs from a scheduled GitHub Actions workflow (`.github/workflows/daily.yml`) that calls `POST /api/jobs/daily` with the job secret, several times each Sydney morning (UTC 22:47–03:47, Mon–Sat). Reasons: one secret and one variable in GitHub instead of a Cloudflare account, a Worker and its secrets; Cloudflare's free plan allows only 5 cron triggers per account, shared with projectx; the job is idempotent, so GitHub's occasional scheduling delays only delay the email. The last attempt passes `final=1`; if B3 still hasn't published, the endpoint answers 503, the run fails and GitHub emails the owner. Scheduled workflows run only from the default branch, so the schedule starts after Phase 2 is merged. Cloudflare remains an option if timing precision ever matters.

## 2026-12-06 — Crypto valued at the B3 close

BTC and ETH (Binance) are priced from Binance's public market-data mirror `data-api.binance.vision` (BRL pairs), close of the 20:00–21:00 UTC candle = 18:00 São Paulo, so every holding is valued at the same moment. `api.binance.com` refuses some server regions (HTTP 451 from GitHub's US runners). Cost basis is an opening balance from the Binance app on 06/12/2026 because the purchases predate what Binance shows on screen.

## 2026-12-06 — Proventos and share events from B3 listed-company pages

Source: the JSON endpoints behind b3.com.br company and fund pages (`GetListedSupplementCompany`, `GetListedSupplementFunds`), public, no key. Events are keyed by ISIN, which COTAHIST also carries, so units and share classes match. Holdings are refreshed daily and the rest of the market in a rotating batch. Factor rules verified on real cases: DESDOBRAMENTO factor = % of new shares, GRUPAMENTO factor = multiplier, BONIFICACAO = % of new shares. Bonus shares enter positions at zero cost (B3's data has no declared cost). Returns are only computed for issuers whose events are loaded, because an unadjusted split looks like a crash.

---

## 2026-12-05 — Phase 1 core-logic choices

- **Core logic lives in `src/core/`** as pure functions with no Next.js, database or network dependencies, so it is tested without fakes of infrastructure. Phase 2 adds thin adapters (download, MongoDB) around it.
- **Average price excludes fees by default** to match what XP shows (verified: BBAS3 R$ 15,85 is the plain average of four buys although the note had costs). Fees are tracked per position, and `includeFeesInCost` gives the Receita Federal view for a future tax report.
- **Raw prices are stored as traded; adjusted prices are computed.** Backward adjustment: cash distributions use `1 − amount / previous close`; splits use `1 / ratio`. Price-only (splits only) and total-return (splits + cash) series come from the same function.
- **COTAHIST scope:** BDI 02 (standard lot), 12 (FIIs) and 14 (investment certificates, where ETFs appear with a "CI" specification), spot market 010 only. Fractional, options and forwards are dropped. The BDI 14 / ETF mapping and Fiagro codes must be confirmed against a real file in Phase 2.
- **Trading calendar is rule-based** (Easter-derived and fixed national holidays, 24 and 31 Dec, São Paulo holidays only before 2022, 20 Nov national from 2024) and checked against B3's circulars for 2026 (14 weekday closures) and 2027 (12). Unscheduled closures go in `EXTRA_CLOSURES`. Historical gaps don't matter much: the COTAHIST files themselves say which days traded.
- **Data-com is shown as the trading day before the ex-date.**
- **Insights describe facts only** and never tell the owner to buy or sell (a test enforces this). Every email ends with the "não é recomendação de investimento" line.
- **Buy screen:** a pluggable rule engine with a placeholder set named "regras provisórias". Its output is always labelled provisional until the owner approves real rules. Candidates with missing data are skipped, not failed; assets already held are excluded.

---

## 2026-12-05 — Scheduler: Cloudflare cron → Vercel endpoint; GitHub Actions for heavy jobs (superseded 2026-12-06)

**Context.** The daily job must run every trading day after B3 publishes the session file (`COTAHIST_DDDMMAAAA.ZIP`). The exact publish time is not yet measured, so the job needs to retry (e.g. hourly) until the file appears or a cutoff passes. There is also a one-off 10-year backfill and weekly CVM zip downloads that are much heavier.

**Limits checked on 2026-12-05 (free tiers):**

|                  | Vercel Hobby cron                                | Cloudflare Workers Free cron                                                | GitHub Actions (private repo, free)                                        |
| ---------------- | ------------------------------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Frequency        | Once per day per job; deploy fails if more often | Any cron expression                                                         | Any cron expression (≥ 5 min); scheduled runs can be delayed at busy times |
| Timing precision | Fires anywhere within the hour (±59 min)         | Close to the scheduled minute                                               | Often delayed several minutes, sometimes more                              |
| Count            | 100 per project                                  | **5 cron triggers per account** (shared with other projects, e.g. projectx) | Unlimited workflows                                                        |
| Run time / CPU   | Function max duration 300 s, 2 GB, 1 vCPU        | 10 ms CPU per invocation (waiting on network does not count)                | Up to 6 h per job, within the monthly free minutes for private repos       |

Sources: vercel.com/docs/cron-jobs/usage-and-pricing, vercel.com/docs/functions/limitations, developers.cloudflare.com/workers/platform/limits. One older Vercel limits page still lists 10 s / 60 s for Hobby; confirm the real max duration on the first deploy.

**Decision.**

- **Daily ingest + digest:** a Cloudflare Worker with a cron trigger (hourly on weekdays/Saturday in the morning window, Sydney) calls `POST /api/jobs/<name>` on Vercel with `Authorization: Bearer JOB_SECRET`. The Worker only makes the HTTP call, so it stays far inside the 10 ms CPU limit. The Vercel function does the work and must finish within the function limit; the daily COTAHIST file is small, so this fits. Runs are idempotent, so hourly retries are safe.
- **Backfill (10 years) and CVM yearly zips:** GitHub Actions workflows (`workflow_dispatch`, and a weekly schedule for CVM) running scripts in `scripts/`. Too large for a 300 s function.
- **Why not Vercel cron alone:** once per day with ±59 min jitter can't retry when B3 publishes late.
- **Owner check needed:** Cloudflare Free allows only 5 cron triggers per account. If projectx already uses some, this project needs one.

**Revisit if:** the daily job stops fitting in the function limit, or B3's publish time turns out to be stable enough for a single daily run.

---

## 2026-12-05 — Next.js 16 with Cache Components

The scaffold ships with `cacheComponents: true`. Route-segment `dynamic` config is not allowed. Pages that read the session do it inside `<Suspense>` through `getSession()` (`src/lib/session.ts`), which awaits `connection()` first because Auth.js uses crypto during setup. Route handlers that must run per request call `connection()`.

---

## 2026-12-05 — Login: Auth.js v5 (beta) magic link via Resend, MongoDB adapter

Magic-link sessions need a token store, so Auth.js uses the MongoDB adapter (`users`, `accounts`, `sessions`, `verification_tokens` collections). The `signIn` callback rejects any email not in `ALLOWED_EMAILS`, both before sending the link and when it is used. Auth.js v5 is still published as beta; pin the exact version and review on upgrade.

Email provider: **Resend proposed, pending owner approval.** For the pilot, mail can be sent from Resend's test sender to the owner's own address only; a verified sending domain is needed later.

## Phase 3: valuation, CDI and projection (2026-12-06)

- **Fixed income is valued from XP's last figure**, accrued by the contracted % of CDI after that date. Accruing each lot from its principal since the application date came out ~0.6% above XP for every lot (R$ 1.113 in total on 04/12/2026); the cause is not known yet, so that method is not used.
- **CDI shadow** reproduces the owner's workbook: value at the end of business day d = previous value × (1 + CDI_d) + net flow of d. Gross, no income tax. Checked against the workbook to within R$ 1 (R$ 279.633,99 on 04/12/2026). The workbook's CDI sheet had a few weekend rows that its own formulas skipped; the test fixture drops them.
- **"% do CDI"** follows the workbook: portfolio gain ÷ CDI-shadow gain. TIR (XIRR) is shown beside it.
- **Real-value history**: the 26 totals typed in the workbook (from 08/06/2026) are imported as "manual"; from now on the daily job stores the app's computed total. A manual figure is never overwritten.
- **Projection**: monthly compounding at the scenario's annual rate, then the month's contribution. Scenarios: Focus (median Selic per year − 0,10 p.p., last year held) and a fixed 13,65%. May's R$ 60.000 replaces that month's R$ 10.000 until the owner confirms otherwise (`OWNER_PLAN.yearly.mode`).
- **Charts are hand-built SVG** (no chart library): small, server-rendered data, client hover layer. Palette is the dataviz reference instance, validated light and dark.

## Buy-the-dip rules approved (2026-12-06)

The owner approved the proposed rules (src/core/dip.ts). Price, liquidity and proventos rules apply now. The CVM health rules (profit, ROE, net debt/EBITDA, margin, P/L vs history) and FII P/VP are listed as pending and do not filter yet. The page shows every asset that passes, plus the holdings that do not, with the reasons. The email shows the 10 best. Proventos receivable count gross in the total, as XP does; checked on XP's screen on 06/12/2026 (R$ 201,84 + R$ 66,89).

## Long proventos history for "paid in 4 of the last 5 years" (2026-12-06)

B3's company "supplement" keeps only about 12 months of cash distributions (probed: PETR, BBAS, ITSA, TAEE, CMIG, VALE, BBSE, CSMG), so every stock failed the 4-of-5-years rule while FIIs (12-month rule) passed. B3's cash-dividend list (`GetListedCashDividends`, keyed by trading name, found via `GetInitialCompanies`) goes back to 2004–2007. The app stores, per issuer, the years with a cash event (refreshed every 30 days) for liquid stocks and holdings. Until an issuer is loaded, the rule shows "sem dados" instead of failing.

## Dividend figures checked against B3 and other sites (2026-12-06)

- DY 12 months follows the common definition (Status Invest, Investidor10, Mais Retorno): proventos (dividends, JCP, rendimentos, extraordinary included) with ex-date in the last 12 months ÷ today's price.
- Old per-share amounts and prices are brought to today's share basis using the ticker's own splits, reverse splits and bonuses (the B3 supplement keeps those for decades). Without this, BBAS3's 2:1 split in 2024 doubled the 5-year average and the Bazin price.
- Year-end prices are the last session found in December (B3 skips the last business day of the year, so a fixed date missed 2022 and 2023).
- B3's long list sometimes shows two identical rows for one date (CEMIG, Grendene). They are kept, as B3 publishes them.

## Bazin ceiling is a rule and drives the stock ranking (2026-12-06)

Owner's choice: stocks must trade below Décio Bazin's ceiling price (average yearly cash per share ÷ 6%, in today's share basis; since 06/12/2026 the average covers the last 60 months up to today instead of the last 5 closed years, so the current year's payments count). Stock score = margin to the ceiling + fall from the 52-week high; FIIs keep fall + DY 12m.

## Graham, EV/EBIT and the magic formula (informative only)

- **Preço justo (Graham)** = √(22,5 × LPA × VPA), from the TTM net income and the latest equity per share. Shown with the upside to today's price. Left blank when profit or equity is negative.
- **EV/EBIT** = (market cap + net debt) ÷ TTM EBIT. Banks and insurers have no EBIT and stay blank.
- **Fórmula Mágica** (Greenblatt): rank by lowest EV/EBIT plus rank by highest ROE (ROE stands in for ROIC, as Investidor10 and QuantBrasil do), across every stock the screen examined. Shown as "Nº de N".
- None of them changes the approved rules or the score; they are extra columns to help the owner judge.
- The default column order is grouped: Ativo, Preço, Queda, Dividendos, Múltiplos, Saúde, Liquidez, Resultado, with a section row above the titles. A layout the owner saved keeps its order; "Restaurar padrão" applies the new one.

## Painel: result by asset class (day, month, year)

- The top of the Painel shows, for each class (Ações, FIIs, ETFs, Cripto, Renda fixa) and for the total, the result today, in the month so far and in the year so far, in R$ and %.
- Purchases, sales and new applications are not gain: result = value at the end − value at the start − money put in + proventos. The % divides by the start value plus the money put in, weighted by how long it stayed invested (Modified Dietz), so a purchase in the middle of the month does not inflate it.
- Proventos count in the period of their ex-date (the day after the data-com), which is when the price drops.
- Start values: previous session's close, last day of the previous month, last day of the previous year (last close on or before, for holidays and crypto).
- Renda fixa: each lot's value (XP's figure moved by the CDI). "Today" uses the latest published CDI day, as in the Renda fixa table, because the CDI comes out the next morning.
- Cash and proventos receivable are left out of this table; the hero still shows the full patrimônio.
- Insights do dia moved up, next to it, with the three largest rises and falls of the day.
- An opening balance (Binance crypto typed on 04/12/2026 at its old cost) enters at that day's price, so crypto's month and year results count from 04/12/2026, not from the original purchases.
- The class table's third column is now **Vs. preço médio** (owner's request, 06/12/2026) instead of the year: today's value against the position's cost (average price × units; applied amount for renda fixa). Price only, no proventos, so it matches the positions table's result column. The year stays in the hero line.
- **Vs. preço médio** now adds the proventos since the first buy of each open position (paid or receivable, gross), as the positions table's "C/ proventos" column does (owner's request, 06/12/2026).
- Projeção: boxes for every year end up to 2030 (Dec/26 is today's value, since the current month is not projected), then Dec/35 and Dec/40. On the phone each box lists one value per line.
- Por classe now also has **No ano** and **12 meses** (since the same day a year ago). On the phone the class column stays put and the first three results fill the screen; the year and 12 months are a sideways swipe away (owner's request, 06/12/2026).
- The patrimônio box lists the portfolio's result today, in the month, in the year and in 12 months next to the CDI accumulated over the same period (today = latest published CDI day), plus the total against the average cost. Insights do dia show the five largest rises and falls (was three).
- Oportunidades on the phone: a dedicated card instead of the generic table card. Header (rank, ticker, company, price); the three numbers the rules turn on (fall from the 52-week high; room to the Bazin ceiling, or months paid for FIIs; dividend yield with the 5-year average); flags in plain words (health, company-specific fall, new low, held); the full analysis behind "Ver análise completa", one value per line, grouped by subject in the chosen column order, with DY per year as a strip of five.

## Painel and Oportunidades, second round (owner's requests, 06/12/2026)

- **Por classe** now lists Saldo em conta and Proventos a receber (value only, "—" in the results), so its total equals the patrimônio. Cash joins every period's base: it is money held that earns nothing here, so it dilutes the total %. Proventos receivable already count in their class on the ex-date and add to the value only.
- **Patrimônio box:** the third column is "vs CDI", the portfolio's % minus the CDI's % in percentage points; the CDI of each period is listed in a note below (today = latest published CDI day).
- **TIR** is labelled "desde <first month>": annualized return since the first contribution, not the year.
- **Evolução mês a mês:** Máx / 12 / 6 / 3 months; "N months" shows N month ends of change plus the one before as the start.
- **Alocação:** largest first; colors still follow the class.
- **Positions (phone):** one card per position: value and weight; units × price and average price; vs average price, with proventos, proventos (with the last 12 months' proventos over cost, the yield on cost, mostly for FIIs); for stocks the Bazin ceiling and Graham fair price with the gap to today's price; and the asset's day, month, year and 12-month return (adjusted for proventos). Classes without proventos (crypto, most ETFs) show today and cost instead. Desktop table gains Teto Bazin and Preço justo Graham after the average price (stocks only; FII yields make a 6% Bazin ceiling meaningless).
- **Renda fixa:** "Vence em" (days from the session to maturity, amber under 90); sorted by value by default.
- **Oportunidades:** returns 1 day, 1 week, 1 month, 3 and 6 months and year to date as a strip of boxes in the card; 12 and 24 months stay in the list (bars now go two years back). Multiples and health figures show the median of the company's CVM sector (from CVM's register, SETOR_ATIV, refreshed monthly with the filings; at least 4 companies) and of the market (every stock analysed, once per company), with a dot: green better than both, amber between, red worse than both; P/L, P/VP and EV at or below zero count as worse. The card lists each health rule with ✓/✗. The company-specific fall flag now reads "Caiu X p.p. a mais que o Ibovespa: veja o motivo".

## Analysts' target prices from the news (owner's request, 06/12/2026)

- No free feed has them: brapi.dev returns the fields empty for every B3 stock tested (22 of 22), Investing.com forbids storing its data, Genial and XP have no API. The owner chose news search through an API.
- **Tavily** (free plan, 1,000 searches a month, no card) found targets for 16 of 22 stocks in a test; Exa returned nothing with the same queries. A daily Claude scheduled task would read better but costs plan usage and needs more moving parts; kept as a later option.
- The daily job (and an Admin button) searches the owner's stocks every 3 days and the Oportunidades stocks once a week, at most 15 searches per run (about 150–300 a month). Only snippets are read; pages are not opened.
- From each snippet: the house, the target ("de R$ A para R$ B" keeps B), the recommendation, the date and the link. Undated pages and social media are skipped; one target per house per article; targets below 30% or above 4× today's price are dropped as misreads. The article's text is never stored.
- Shown: the latest target of each house in the last 6 months, their median, range and count, with the upside; house by house behind a tap, each with its link. Links to Investing (search by ticker: its pages are named by company, not ticker) and Preço Justo AI on each stock card.

## One card for stocks and FIIs on both pages (owner's request, 06/12/2026)

- `src/components/AssetCard.tsx` is the phone card on Oportunidades and on the Painel. Order: who it is (name, type, CVM sector); on the Painel the position (units × price, average price; vs average, with proventos, proventos and yield on cost); the three numbers the buy rules turn on (fall, room to the Bazin ceiling or months paid for FIIs, DY); Teto Bazin, Graham and the houses' median target with the gap to today's price; flags (on the buy list with its rank, health, fell more than the Ibovespa, new low) and why it is off the list; the same six returns (1 day, 1 week, 1 month, 3 months, year, 12 months; 6 and 24 months in the analysis); the houses one by one; and the full analysis by subject.
- On Oportunidades, a held stock shows "Na carteira: units × average price · % vs average".
- ETFs and crypto have no analysis: their cards show the position, the six returns and the Investing link.
- The screen now runs once per session and is kept in the database (`settings.dip_screen`, versioned); the email, Oportunidades and the Painel read the same copy. Loading the proventos history or CVM filings clears it.
- Oportunidades (desktop): a "Mostrar: Tudo · Lista de compra · Na carteira" filter, and the column titles repeated above "Já na sua carteira, fora da lista".
- Mobile card titles wrap (a long subtitle widened the Painel on the phone).
- Target prices, second search (06/12/2026): for the owner's stocks, a second Tavily search limited to financial news sites (Investing, InfoMoney, Money Times, Valor, E-Investidor, ADVFN, Seu Dinheiro, Exame, Forbes, Suno, Bloomberg Línea, IstoÉ Dinheiro). In a test of 22 stocks the open search found targets for 20; the site search added 6 houses on 5 stocks. About 400 searches a month in all. Investing's pages are never fetched: only the search's snippets are read, and the card links to the article.
- Target prices, companies that are also houses (06/12/2026): for Bradesco, Itaú, Itaúsa, Banco do Brasil, Santander, BTG, XP and Inter, the company's own name is never taken as the author of a target on itself (the house is looked for in the sentence or the one before, with the company's names masked). Their usual names in the news ("Banco do Brasil", "Itaú Unibanco") are added to the search. Also fixed: a target ending a sentence ("…de R$ 20.") was read as a cut-off old value, and "R$ 20." swallowed the full stop; numbers now take a dot only as thousands. Grendene has no house publishing targets in the news (only aggregators' averages), so its card stays without one.

## "Por que não está na lista?" (owner's request, 06/12/2026)

- The daily screen now keeps every asset it examined (liquid stocks and FIIs), not only the list and the holdings (`DipScreen.others`; screen cache version 2).
- Oportunidades has a ticker search: each buy rule for that type with ✓, ✗ (and the number that failed it) or – (no data), then the same card. A ticker not examined failed the liquidity pre-filter, had no price in the last session, or is not a stock, unit or FII.

## Proventos history: trading names with a slash (06/12/2026)

- B3 gives Cury's trading name as "CURY S/A", but its cash-dividend list returns nothing for it; "CURY S.A" or "CURY SA" return the 21 events (probed in GitHub Actions). The app now tries the name, then with "." for "/", then without "/". Empty histories are retried on the next refresh instead of being kept for 30 days.
- "Paid in 4 of the last 5 years" joins the long history with the last 12 months' events, and an empty long history while the company paid recently counts as "no data", never as 0 years. Before this, Cury showed "proventos em 0 de 5 anos" although it paid every year since 2021.
- B3's company detail page also has the three-level industry classification ("Consumo Cíclico / Construção Civil / Incorporações"): a candidate for finer sector medians later.
