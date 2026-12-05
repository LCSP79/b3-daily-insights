import { isAuthorizedJobRequest } from "@/lib/job-auth";
import { getDb } from "@/lib/db";
import { runDaily } from "@/server/jobs";
import { ownerEmail } from "@/server/email";

export const maxDuration = 300;

/**
 * Daily job, called by the scheduler with the job secret. Safe to call
 * repeatedly: it waits while B3 hasn't published, sends at most one email per
 * session, and then does nothing until the next session.
 */
export async function POST(request: Request) {
  if (!isAuthorizedJobRequest(request.headers.get("authorization"), process.env.JOB_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const to = ownerEmail();
  if (!to) return Response.json({ error: "ALLOWED_EMAILS not set" }, { status: 500 });

  const result = await runDaily(await getDb(), new Date(), to);
  const status = result.status === "error" ? 500 : 200;
  return Response.json(result, { status });
}
