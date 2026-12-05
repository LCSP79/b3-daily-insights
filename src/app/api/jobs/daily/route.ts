import { isAuthorizedJobRequest } from "@/lib/job-auth";
import { getDb } from "@/lib/db";
import { runDaily } from "@/server/jobs";
import { ownerEmail } from "@/server/email";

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
  const result = await runDaily(await getDb(), new Date(), to);

  const status =
    result.status === "error" ? 500 : result.status === "waiting_for_b3" && final ? 503 : 200;
  return Response.json({ ...result, final }, { status });
}
