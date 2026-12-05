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
