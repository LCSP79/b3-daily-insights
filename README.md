# B3 Daily Insights

Private app that keeps a database of B3 stocks, FIIs and ETFs, tracks the owner's XP positions, and sends a daily email with the day's position, portfolio insights and a short list of possible buys.

- **Plan:** [PLAN.md](PLAN.md) — product, phases, rules.
- **Decisions:** [docs/decisions.md](docs/decisions.md)
- **Progress:** [docs/progress.md](docs/progress.md)

## Stack

Next.js 16 (App Router, TypeScript) on Vercel · MongoDB Atlas · Auth.js email magic link (Resend) · Cloudflare cron for daily jobs · GitHub Actions for CI and heavy one-off jobs.

## Run locally

```bash
cp .env.example .env.local   # fill in values
npm install
npm run dev                  # http://localhost:3000
```

## Checks

```bash
npm run lint
npm run typecheck
npm run format:check
npm test
npm run build                # works without secrets
```

## Endpoints

| Path             | Access                              | Purpose                            |
| ---------------- | ----------------------------------- | ---------------------------------- |
| `/`              | signed in                           | Dashboard (placeholder in Phase 0) |
| `/entrar`        | public                              | Magic-link sign-in (pt-BR)         |
| `/api/health`    | public                              | App + database status, no data     |
| `/api/jobs/ping` | `Authorization: Bearer $JOB_SECRET` | Scheduler connectivity check       |

## Data

- `data/seed/transactions_seed.csv` — XP trades Aug–Nov 2026 (see PLAN.md §4.8 for gaps).
- `data/seed/fixed_income_seed.csv` — XP fixed-income lots (principals missing).

Market data from B3 is for the owner's private use; this app is not public.
