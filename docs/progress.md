# Progress

## Phase 0 — Foundations (branch `phase-0`, 2026-12-05)

**What works**

- Next.js 16 app (App Router, strict TypeScript) with ESLint, Prettier and Vitest.
- Magic-link sign-in page in Portuguese at `/entrar`, using Auth.js with Resend and MongoDB. Only emails in `ALLOWED_EMAILS` can sign in; everyone else sees "Esse e-mail não tem acesso".
- Signed-out visitors to `/` are sent to `/entrar`. The dashboard is a placeholder.
- `/api/health` reports whether the app and the database are up, without exposing data.
- `/api/jobs/ping` only answers when called with the job secret. It proves the scheduler can reach a protected endpoint.
- CI on every pull request: lint, typecheck, format check, tests, build.
- PLAN.md, decisions log, `.env.example`, and the seed files with your XP trades.

**How it was verified**

- 16 unit tests pass: the allowlist (case, spaces, empty list), the job-secret check (wrong, missing, short secret), environment validation, and the seed file (GOLD11 1,000 at R$ 23,54; BBAS3 400 at R$ 15,85; TRXF11 40; XPML11 20 — matching XP's 26/11 report).
- Production build succeeds with no secrets set.
- The built app was started locally and checked: `/` redirects to `/entrar`; the sign-in page and the access-denied message render; the job endpoint returns 401 without the secret and 200 with it; the health check reports a database error when MongoDB is unreachable; no server errors in the log.

**Verified on the Vercel preview (2026-12-05)**

- GitHub repo `LCSP79/b3-daily-insights` created; CI passes on the PR.
- Vercel project imported; MongoDB Atlas cluster (network access 0.0.0.0/0) and Resend (test sender) set up; Resend approved as the email provider.
- `/api/health` on the preview: config ok, database ok.
- Owner signed in end to end with a real magic link and reached the dashboard.
- Added during setup: `/api/health` now lists the names (never values) of missing or invalid variables. It showed the variables had not been applied to the Preview environment at first.

**Still open**

- Cloudflare allows 5 cron triggers per free account; confirm projectx leaves one free (needed in Phase 2).
- Emails come from Resend's test sender and can only reach the owner's address until a domain is verified (fine for the pilot).

## Phase 1 — Core logic against sample data (branch `phase-1`, 2026-12-05)

**What works** (all in `src/core/`, no database or network involved)

- **B3 price files:** reads B3's COTAHIST files in the official fixed-width layout. Keeps stocks, units, FIIs and ETFs on the regular market; drops fractional lots, options and forwards; converts prices quoted per 1,000 units; checks the file is complete using its own record count.
- **Trading calendar:** knows which days B3 trades, including Carnival, Good Friday, Corpus Christi, 24 and 31 December, the change in 2022 (São Paulo city holidays no longer close B3) and 20 November becoming national in 2024. It also works out which session a 10:00 Sydney email should cover.
- **Positions:** turns trades into quantity, average price and realized profit using the Brazilian rule (sells don't change the average). Handles splits, reverse splits (grupamentos), bonus shares and an opening balance when history is missing.
- **Price adjustment:** builds price series adjusted for dividends and splits, for returns and 52-week ranges.
- **Daily email content:**
  1. _Posição do dia:_ each holding with quantity, average price, close, day change, value, result and weight; subtotals per class; total.
  2. _Insights da carteira:_ big daily moves, price far below or above your average, concentration in one asset or within a class, holdings near the 52-week low, upcoming ex-dividend dates, and missing prices.
  3. _Boas oportunidades de compra:_ a rule engine with placeholder rules, always labelled "regras provisórias" until we agree the real ones.

**How it was verified**

- 116 automated tests pass, plus lint, typecheck, format check and production build.
- The parser is tested on records built in B3's exact layout, field by field, including bad and incomplete files.
- The calendar matches B3's official holiday lists for 2026 and 2027 exactly.
- Your seed trades reproduce all 16 XP holdings exactly (quantity and average price from the 26/11 report) and the R$ 1.098,00 gross profit of the BBAS3 trade closed in September.
- An end-to-end test runs two days of B3-format prices through positions, insights and the email text.

**Still open**

- Not yet tried on real B3 files: downloads start in Phase 2, then the parser is checked against a real file (especially how ETFs and Fiagros are coded).
- Benchmarks (IBOV, IFIX, CDI) and dividend data feed the insights in Phase 2, once their sources are chosen.
- The buy-screen rules are placeholders until you define them.
- The six FIIs and the fixed-income amounts still need your fresh XP export.

## Phase 2 — Real data, database and first email (branch `phase-2`, 2026-12-06)

**What works**

- **B3 prices:** daily and yearly COTAHIST files are streamed (download, unzip and parse at the same time), so a 780 MB yearly file uses about 290 MB of memory. 2016–2026 is loaded: about 1,7 million prices, ~13 MB per year in Atlas.
- **Proventos and share events** from B3's own company and fund pages: dividends, JCP, FII income, splits, reverse splits and bonus shares for 649 of 650 active issuers. Holdings refresh daily; the rest rotate in batches.
- **Positions:** the seed now holds every XP trade up to 02/12/2026 (read from the brokerage notes) and all 23 XP positions match XP's screen exactly. Binance BTC and ETH are included as opening balances and priced at the B3 close.
- **Daily email** built from the database: real closes, day change, income received, upcoming data-com, 52-week lows on adjusted prices, and the buy screen (still "regras provisórias", now using DY 12m and split-adjusted 3-month falls).
- **Admin page** (`/admin`, pt-BR): import trades, load a session or a year, refresh proventos, preview and send the email, storage use and recent runs.
- **Automatic schedule:** a GitHub Actions workflow calls the daily job each Sydney morning; it waits for B3, sends once, and alerts if B3 hasn't published by the last attempt.

**How it was verified**

- 165 unit tests plus 12 integration tests against a real MongoDB in CI.
- The B3 probe downloads a real daily file and a real yearly file on GitHub and checks the parser, streaming and memory.
- On the Vercel preview the owner loaded 2016–2026, the 04/12/2026 session and proventos, previewed the digest and received the email.
- Seed reconciliation: quantities and average prices of all 23 XP holdings equal XP's position screen of 06/12/2026.

**Found and fixed along the way**

- B3's trailer count differs between files (2023 counts header and trailer, 2025/2026 don't); both are accepted.
- B3 zips put sizes after the data; a generic streaming unzipper cut the 2025 file short. The app now reads the zip header itself.
- Day change shows "sem cotação do pregão anterior" instead of 0% when there is nothing to compare.

**Still open**

- Owner: add `JOB_SECRET` (secret) and `APP_URL` (variable) in GitHub so the schedule can run after merge.
- Fixed income and cash are not in the email totals yet (Phase 3, §4.10).
- Buy-screen rules are placeholders until the owner defines them.

## Phase 3 — Website: dashboard, CDI comparison, projection and opportunities

What you can see now:

- **Painel**: total wealth (matches XP's screen to the cent, proventos receivable included), result on what you put in, the same money at 100% of the CDI, yearly return (TIR) against the CDI's, and months of A$ 6.000 covered. A filter by broker (XP, Binance or both) applies to the whole page. Month-by-month chart, allocation, a box per broker, today's insights, upcoming data-com, positions (filter by type, sortable, total of what is selected, result with proventos) and fixed income (gain of the day and of the last closed month, gross and net of income tax).
- **Projeção**: to 2040 under the Focus survey and a fixed 13,65%, with R$ 10.000 a month and R$ 60.000 each May from 2027.
- **Each asset**: price chart with your average price and purchases, and the proventos table.
- **Oportunidades** (rules approved on 06/12/2026): stocks above, FIIs below. Stocks must have fallen 20% from the 12-month high, stopped falling, paid in 4 of the last 5 years, yield 5%+ and trade below the Bazin ceiling; the CVM health rules (profit, ROE, debt, margin, P/L vs its own history) apply once the statements are loaded. Columns for P/L, P/VP, EV/EBITDA, DY of each of the last 5 years, 3/6/12-month and year returns; choose, hide and move columns. Holdings that do not qualify are listed with the reason.
- Every table sorts by clicking a column; tables keep the asset column fixed on phones.

New data sources: Banco Central (CDI, Australian dollar, Focus), B3's long proventos list (since 2004) and CVM financial statements (DFP/ITR). The daily job keeps them up to date.

Still open: email improvements (next), FII P/VP from the CVM monthly fund report, and whether May's R$ 60.000 replaces or adds to that month's R$ 10.000 (it replaces, for now). Fixed income uses XP's last figure accrued by the CDI, because accruing from the principal came out ~0,6% above XP.

### Painel for the phone (06/12/2026)

The Painel now opens with the patrimônio and how it moved today, in the month and in the year. Below it, a small table shows the same for each kind of asset (ações, FIIs, ETFs, cripto and renda fixa), in reais and in %, without counting new money put in as gain. The day's insights come right after, with the biggest rises and falls of the day.

### Second round on the Painel and Oportunidades (06/12/2026)

The Painel's class table now adds up to the patrimônio, and the patrimônio box compares each period with the CDI in percentage points. Each position on the phone is a card that shows what it is worth, how it did against the average price (with and without proventos), the Bazin and Graham prices for stocks, and how the asset moved this day, month and year. Renda fixa shows the days to maturity. In Oportunidades, each multiple now shows the sector's and the market's median with a green, amber or red dot, so it is clear whether a number is good.

### Analysts' target prices (06/12/2026)

Stock cards now show the analysts' target prices found in recent news: the median of the houses, the range and, with a tap, each house with its date, recommendation and a link to the article. The app looks for new ones every few days by itself. Each card also links to the stock's pages on Investing and Preço Justo AI.

### Same card on both pages (06/12/2026)

The cards for stocks and FIIs now look the same on the Painel and on Oportunidades. The Painel's version adds the position, and both show the buy signal, the reference prices (Bazin, Graham, the houses), the alerts, six returns and the full analysis. Oportunidades also gained a filter to see only the buy list or only what you hold, and the Painel no longer gets wider than the phone screen.

### Bazin over 60 months, and a rule filter (06/12/2026)

The Bazin ceiling now uses the average yearly proventos of the last 60 months up to today, instead of the last five closed years, so this year's payments count straight away (owner's choice). In Oportunidades, a new "Regras" menu lets you switch rules off and see which stocks or FIIs would join the list without them; it only changes that screen, in that browser. Liquidity stays on because only liquid assets are analysed.

Checking the dividend yields against Status Invest found one real bug: for companies with two share classes, the app read only the first class from B3's list (B3 lists all ON rows before the PN ones), so BBDC4 used the ON amounts, about 10% lower. The app now reads the whole list. The other gaps were not errors: Grendene and PetroRecôncavo declared one dividend in several parcels that Status Invest shows only in part, and Cyrela's 2025 dividend is divided by the 18.96% bonus of January 2026.

Oportunidades also lets you hide a company from the buy list: the ✕ next to the ticker (or "Ocultar … da lista" under a phone card). The rest of the list moves up, a line above the table lists what is hidden with a "mostrar" link, and a hidden stock you hold still shows in the holdings part. The choice is kept in that browser.

### Column tips that say what is good (06/12/2026)

Hovering a column title in Oportunidades now shows, under the formula, what the number means: which side is good, the list's threshold when there is one, and how to read the sector and market medians with the green, amber and red dots.

### Where the result comes from (06/12/2026)

The Painel's "Resultado sobre o que você aportou" box now opens a breakdown: the gain of today's positions over the average price, the renda fixa yield, every provento received or receivable (also of assets already sold), the result of past sales, the fees, and a last line with what the records do not explain (taxes, IR on JCP, money that reached an asset outside the imported aportes). The parts add up to the result, and a note explains why the "Vs. preço médio" column of the class table is smaller.

### Market value, beta, RSI and a CSV export (06/12/2026)

Oportunidades gained three columns: the company's market value, its beta against the Ibovespa over two years (how much it swings with the market) and the 14-day relative strength index (whether it rose or fell too fast). The day's whole analysis can also be exported as CSV through the "Screen export" workflow, run by hand on GitHub. It holds public market figures only, nothing about the owner's holdings, because the repository and its logs are public. The export feeds a statistical study of other strategies' picks (first: Investing's "Ações Baratas do Brasil").

### One box per asset class, and the "Qualidade na queda" flag (06/12/2026)

The Painel now shows each asset class in its own box (Ações, FIIs, ETFs, Cripto), each with its value and share of the patrimônio. The Ações box uses the same table as Oportunidades, with the position first (quantity, average price, value, weight, day, result, proventos) and every analysis column after it; the columns can be chosen and reordered as on Oportunidades, and on the phone each stock is the usual card.

A new column, "Qualidade na queda", marks the profile that did best after Ibovespa panics in the 2010–2026 backtest: a large company (R$ 10 bi or more), paying dividends in 4 of the last 5 years, with a beta of 1 or less, that fell at least 10% from its 52-week high together with the market (no more than 10 p.p. worse than the Ibovespa). When a stock misses, the column says which criterion; the card shows a green flag when it meets all of them.

### A more flexible Oportunidades (06/12/2026)

The tables are now called "Oportunidades" and can show every stock (or FII) analysed that day. The "Filtro de oportunidades" menu decides which rules apply: by default "Comprar na queda" (the approved rules, the same as the email and the Painel), with shortcuts for "Qualidade na queda" (large company, dividends in 4 of 5 years, beta up to 1, fell together with the market — listed first) and "Sem regras" (everything). Any rule can be ticked or unticked. A new switch shows all stocks, only those held, or only those not held. Column choice and hiding companies work as before.

Oportunidades also gained two quick filters: "Margem p/ teto > 0" (price under the Bazin ceiling) and "Regularidade" (years with proventos, from 1/5 to 5/5). The "Qualidade na queda" column left the table (the card flag and the filter rules stay), and the columns now start with the ticker and company, then liquidity, market value and beta.

In Oportunidades, the stocks and FIIs you hold now also show your position in columns at the end of the table (quantity, average price, value, weight, the day's change, result, proventos and result with proventos), the same figures as the Painel; on the phone their cards show the position too.
