import { isAuthorizedJobRequest } from "@/lib/job-auth";
import { getDb } from "@/lib/db";
import { latestQuoteDate } from "@/server/store";
import { loadAnalysis } from "@/server/opportunity-rows";
import { screenCsv } from "@/server/screen-export";

export const maxDuration = 300;

/**
 * The day's Oportunidades analysis as CSV (every stock and FII examined),
 * for studying the rules offline. Called with the job secret by the
 * "Screen export" workflow. No holdings in it: public market figures only.
 */
export async function POST(request: Request) {
  if (!isAuthorizedJobRequest(request.headers.get("authorization"), process.env.JOB_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const db = await getDb();
  const last = await latestQuoteDate(db);
  if (!last) return Response.json({ error: "no quotes yet" }, { status: 503 });
  const { stocks, fiis, others } = await loadAnalysis(db, last);
  const rows = [...stocks.hits, ...stocks.held, ...fiis.hits, ...fiis.held, ...others];
  return new Response(screenCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "x-session-date": last,
    },
  });
}
