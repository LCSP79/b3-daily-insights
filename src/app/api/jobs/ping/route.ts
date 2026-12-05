import { isAuthorizedJobRequest } from "@/lib/job-auth";

/**
 * Placeholder job endpoint, used in Phase 0 to prove the scheduler can reach
 * a secured endpoint. Real jobs (daily ingest, digest) arrive in Phase 2.
 */
export async function POST(request: Request) {
  if (!isAuthorizedJobRequest(request.headers.get("authorization"), process.env.JOB_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  return Response.json({ ok: true, job: "ping", time: new Date().toISOString() });
}
