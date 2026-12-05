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

**Still open**

- Not tested yet: sending a real magic link and signing in end to end. Needs your Atlas cluster and Resend key (Phase 0 sign-off on a preview deploy).
- Not done: Vercel project and Atlas cluster connected; GitHub repo created; the branch pushed and the PR opened. These need your accounts (see below).
- Email provider (Resend) waits for your approval.
- Cloudflare allows 5 cron triggers per free account; confirm projectx leaves one free.

**Your next steps**

1. Connect GitHub to Claude (claude.ai → Settings → Connectors) and create the private repo `b3-daily-insights`, or let Claude create it once connected.
2. Create a free MongoDB Atlas cluster (São Paulo if offered) and a database user; add the connection string to Vercel as `MONGODB_URI`.
3. Create a Resend account and API key; add it to Vercel as `AUTH_RESEND_KEY`.
4. Import the repo into Vercel and add the rest of `.env.example` (`AUTH_SECRET`, `ALLOWED_EMAILS`, `JOB_SECRET`, `EMAIL_FROM`).
5. Open the preview URL, sign in with your email, and confirm the dashboard greets you.
