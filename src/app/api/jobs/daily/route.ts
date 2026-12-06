import { isAuthorizedJobRequest } from "@/lib/job-auth";
import { getDb } from "@/lib/db";
import { runDaily } from "@/server/jobs";
import { ownerEmail } from "@/server/email";
import { buildDashboard, refreshBcb, snapshotValuation } from "@/server/portfolio";
import { refreshCashHistory } from "@/server/opportunities";
import { refreshCvm } from "@/server/cvm";
import { refreshTargets } from "@/server/targets";
import { dateInZone } from "@/core/calendar";

export const maxDuration = 300;

/**
 * Daily job, called by the scheduler with the job secret. Safe to call
 * repeatedly: it waits while B3 hasn't published, sends at most one email per
 * session, and then does nothing until the next session.
 *
 * `?final=1` marks the scheduler's last attempt of the day: if B3 still
 * hasn't published, answer 503 so the run fails and the owner is alerted.
 */
export async function POST(request: Request) {
  if (!isAuthorizedJobRequest(request.headers.get("authorization"), process.env.JOB_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const to = ownerEmail();
  if (!to) return Response.json({ error: "ALLOWED_EMAILS not set" }, { status: 500 });

  const final = new URL(request.url).searchParams.get("final") === "1";
  const started = Date.now();
  const db = await getDb();
  const result = await runDaily(db, new Date(), to);

  // Phase 3 extras, never blocking the email: CDI, AUD and Focus from the
  // Banco Central, then the day's total for the evolution chart.
  let extras: { bcbErrors?: string[]; snapshot?: boolean; targets?: unknown } = {};
  if (result.status === "sent" || result.status === "already_sent") {
    try {
      const bcb = await refreshBcb(db, dateInZone(new Date(), "America/Sao_Paulo"));
      const dashboard = await buildDashboard(db, result.session);
      if (dashboard) await snapshotValuation(db, dashboard);
      // Long proventos history for the buy-the-dip rules, a slice per run.
      // Everything below stays within the function's 300 s.
      await refreshCashHistory(db, result.session, {
        deadline: Math.min(Date.now() + 60_000, started + 180_000),
      });
      // Financial statements: this year's quarterly file once a week (one file
      // takes up to about a minute, so only start with time to spare).
      if (Date.now() < started + 150_000)
        await refreshCvm(db, result.session, { deadline: started + 200_000 });
      // Analysts' target prices in the news (a few searches, a few seconds each).
      let targets: Awaited<ReturnType<typeof refreshTargets>> | undefined;
      if (Date.now() < started + 230_000)
        targets = await refreshTargets(db, result.session, { deadline: started + 270_000 });
      extras = { bcbErrors: bcb.errors, snapshot: Boolean(dashboard), targets };
    } catch (err) {
      extras = { bcbErrors: [err instanceof Error ? err.message : String(err)] };
    }
  }

  const status =
    result.status === "error" ? 500 : result.status === "waiting_for_b3" && final ? 503 : 200;
  return Response.json({ ...result, ...extras, final }, { status });
}
