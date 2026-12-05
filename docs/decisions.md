# Decisions

Short records of choices that shape the build. Newest first.

---

## 2026-12-05 — Scheduler: Cloudflare cron → Vercel endpoint; GitHub Actions for heavy jobs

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
