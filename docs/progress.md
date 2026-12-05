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
